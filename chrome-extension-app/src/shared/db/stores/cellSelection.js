import { StorageService } from "../../services/storage/storageService.js";
import { getAdjacentCells, getCellStats } from "../../constants/cellStats.js";
import { getNodeConfig } from "../../constants/masteryNodes.js";
import { getAllCellProgress } from "./cell_progress.js";
import { getAllTagMastery } from "./tag_mastery.js";

/**
 * cellSelection — the DS×Technique cell traversal decision engine:
 * which cell(s) are currently active, when to move to an adjacent cell,
 * and when to widen/narrow concurrency (1 vs 2 active cells). See
 * docs/traversal-algorithm-spec.md §1, §3, §4.
 *
 * Persistence uses the existing session_state store (StorageService.get/
 * setSessionState), the same mechanism tagServices.js's checkTierProgression
 * already uses for tier_progress_${tier} — despite the store's name, this is
 * durable across sessions and browser restarts, not per-session scratch
 * state.
 *
 * The decision functions below are pure — callers assemble whatever DB
 * records they need (cell_progress, DS/technique mastery) into the plain
 * booleans/maps these functions take, mirroring how evaluateDifficultyStep
 * in cell_progress.js is structured.
 */

const ACTIVE_CELLS_KEY = "active_cells";

// A user's optional, bounded "up next" pick — see resolveMoveDestination.
// Lives as a sibling session_state record, same mechanism as active_cells.
const NEXT_CELL_OVERRIDE_KEY = "next_cell_override";

// The natural entry point: highest-adjacency, highest-population cell,
// validated separately to reach every other cell within 2 hops
// (docs/traversal-algorithm-spec.md §3).
export const START_CELL = "array::counting";

// Exported so cellTraversalService.js can project "how close to a second
// active cell" on the Learning Path page without duplicating these numbers.
export const PROMOTE_ACCURACY_THRESHOLD = 0.70;
const DEMOTE_ACCURACY_THRESHOLD = 0.50;
export const MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK = 3;
const MAX_CONCURRENT_CELLS = 2;

// ---------------------------------------------------------------------------
// Active-cell pointer persistence
// ---------------------------------------------------------------------------

/**
 * Returns the current active-cell pointer, initializing to the cold-start
 * default if none exists yet (fresh install, or first run after this
 * feature ships for an existing user).
 * @returns {Promise<Array<{cell:string, role:"primary"|"secondary", activated_at:string}>>}
 */
export async function getActiveCells() {
  const stored = await StorageService.getSessionState(ACTIVE_CELLS_KEY);
  if (stored && Array.isArray(stored.cells) && stored.cells.length > 0) {
    return stored.cells;
  }
  return initializeActiveCells();
}

/**
 * Resets the active-cell pointer, choosing a sensible resume point when the
 * user already has cell history instead of blindly defaulting to
 * START_CELL — a user who already completed problems before this pointer
 * existed should not be sent back to array::counting regardless of where
 * their real progress is. Falls back to START_CELL only when there is
 * genuinely no cell_progress history yet (a real fresh user).
 * @returns {Promise<Array<{cell, role, activated_at}>>}
 */
export async function initializeActiveCells() {
  const resumeCell = await pickResumeCellFromHistory();
  const cells = [{ cell: resumeCell || START_CELL, role: "primary", activated_at: new Date().toISOString() }];
  await setActiveCells(cells);
  return cells;
}

/**
 * Fetches real cell_progress + mastery history and picks a resume cell via
 * selectResumeCell. Returns null when there's no history at all (the
 * caller falls back to START_CELL in that case).
 * @returns {Promise<string|null>}
 */
async function pickResumeCellFromHistory() {
  const cellProgressRecords = await getAllCellProgress();
  if (!cellProgressRecords || cellProgressRecords.length === 0) return null;

  const masteryRecords = await getAllTagMastery();
  const { shouldMove, isCellMastered } = buildCellDecisionHelpers(cellProgressRecords, masteryRecords);

  return selectResumeCell(cellProgressRecords, shouldMove, isCellMastered);
}

/**
 * Builds the shouldMove/isCellMastered closures (and a cell-keyed progress
 * map) that advanceActiveCells and selectResumeCell need, from real
 * cell_progress + tag_mastery records. Shared by pickResumeCellFromHistory,
 * advanceActiveCellsAfterAttempt, and cellProblemSelection.js's
 * adjacent-cell fallback ranking, so the DS/technique node lookup logic
 * lives in exactly one place. Exported for that last case.
 * @param {Object[]} cellProgressRecords
 * @param {Object[]} masteryRecords
 * @returns {{shouldMove:(cellId:string)=>boolean, isCellMastered:(cellId:string)=>boolean, cellProgressByCell:Map<string,Object>}}
 */
export function buildCellDecisionHelpers(cellProgressRecords, masteryRecords) {
  const masteryByNode = new Map(masteryRecords.map((m) => [m.tag, m]));
  const cellProgressByCell = new Map(cellProgressRecords.map((r) => [r.cell, r]));

  const shouldMove = (cellId) => {
    const stats = getCellStats(cellId);
    if (!stats) return false;
    return shouldMoveFromCell(
      cellProgressByCell.get(cellId),
      cellId,
      masteryByNode.get(stats.primary_ds),
      masteryByNode.get(stats.primary_technique),
      { dsNodeConfig: getNodeConfig(stats.primary_ds), techniqueNodeConfig: getNodeConfig(stats.primary_technique) }
    );
  };
  const isCellMastered = (cellId) => {
    const stats = getCellStats(cellId);
    if (!stats) return false;
    return isCellToppedOut(masteryByNode.get(stats.primary_ds), masteryByNode.get(stats.primary_technique));
  };

  return { shouldMove, isCellMastered, cellProgressByCell };
}

/**
 * Re-evaluates the active-cell pointer after a live attempt: fetches real
 * cell_progress + mastery state, runs advanceActiveCells, and persists the
 * result only if it actually changed. Safe to call after every attempt
 * regardless of which cell it landed in — advanceActiveCells only acts on
 * cells already in the active set, so an attempt elsewhere is a no-op today
 * (until session generation becomes cell-aware and attempts always land on
 * an active cell).
 * Also resolves and consumes any pending "up next" override(s) (see
 * setNextCellOverride/resolveMoveDestination): for each override whose
 * fromCell actually moves this tick, the override is cleared regardless of
 * whether it was legal and used, or stale and discarded -- either way it
 * must not leak forward onto whatever cell is active next. A concurrent
 * second active cell's own override, if any, is untouched unless IT also
 * moves this tick.
 * @returns {Promise<Array<{cell, role, activated_at}>>}
 */
export async function advanceActiveCellsAfterAttempt() {
  const activeCells = await getActiveCells();
  const cellProgressRecords = await getAllCellProgress();
  const masteryRecords = await getAllTagMastery();
  const { shouldMove, isCellMastered, cellProgressByCell } = buildCellDecisionHelpers(cellProgressRecords, masteryRecords);
  const overrides = await getNextCellOverrides();

  const next = advanceActiveCells(activeCells, shouldMove, isCellMastered, cellProgressByCell, overrides);

  for (const override of overrides) {
    if (shouldMove(override.fromCell)) {
      await clearNextCellOverride(override.fromCell);
    }
  }

  if (JSON.stringify(next) !== JSON.stringify(activeCells)) {
    await setActiveCells(next);
  }

  return next;
}

/**
 * Persists the active-cell pointer.
 * @param {Array<{cell, role, activated_at}>} cells
 * @returns {Promise<Array<{cell, role, activated_at}>>}
 */
export async function setActiveCells(cells) {
  await StorageService.setSessionState(ACTIVE_CELLS_KEY, { cells, updated_at: new Date().toISOString() });
  return cells;
}

/**
 * Returns every pending "up next" pick, one per fromCell -- concurrency (§4)
 * allows 2 simultaneously active cells, and each can independently have its
 * own pending pick, so this is a list keyed by fromCell rather than a single
 * override. See resolveMoveDestination for how (and whether) any one of
 * these actually gets used.
 * @returns {Promise<Array<{fromCell:string, toCell:string}>>}
 */
export async function getNextCellOverrides() {
  const stored = await StorageService.getSessionState(NEXT_CELL_OVERRIDE_KEY);
  return Array.isArray(stored?.overrides) ? stored.overrides : [];
}

/**
 * Persists the user's bounded "up next" pick for one active cell. This is a
 * directive for the NEXT move out of `fromCell` only -- it is never itself a
 * move, and it is consumed/cleared the moment a move actually fires for
 * `fromCell` (used or not, see advanceActiveCellsAfterAttempt). Replaces any
 * existing pick for the same `fromCell`; picks for other active cells (the
 * 2-concurrency case) are untouched. Callers are expected to only ever pass a
 * `toCell` that was already shown to the user as a ranked candidate;
 * resolveMoveDestination re-validates legality at resolution time regardless,
 * so this is not the authoritative safety check.
 * @param {string} fromCell
 * @param {string} toCell
 * @returns {Promise<{fromCell:string, toCell:string}>}
 */
export async function setNextCellOverride(fromCell, toCell) {
  const overrides = await getNextCellOverrides();
  const next = [...overrides.filter((o) => o.fromCell !== fromCell), { fromCell, toCell }];
  await StorageService.setSessionState(NEXT_CELL_OVERRIDE_KEY, { overrides: next });
  return { fromCell, toCell };
}

/**
 * Clears the user's pending "up next" pick for one active cell -- e.g. on
 * explicit user cancellation, or automatically once a move for that cell has
 * consumed/discarded it. Leaves any other active cell's pick untouched.
 * @param {string} fromCell
 * @returns {Promise<void>}
 */
export async function clearNextCellOverride(fromCell) {
  const overrides = await getNextCellOverrides();
  const next = overrides.filter((o) => o.fromCell !== fromCell);
  await StorageService.setSessionState(NEXT_CELL_OVERRIDE_KEY, { overrides: next });
}

// ---------------------------------------------------------------------------
// Candidate ranking (docs/traversal-algorithm-spec.md §3)
// ---------------------------------------------------------------------------

/**
 * Ranks a cell's friction-2 adjacent candidates for the next move: friction
 * ascending (all single-axis moves in this taxonomy are friction 2 — see
 * spec §3, diagonal/friction-4 moves are never required), then preferring
 * `via: "ALTERNATIVE"` neighbors (same problem shape, genuinely different
 * technique — stronger breadth evidence than an arbitrary new-technique
 * move, docs/issues/large-cell-dwell-and-technique-alternatives.md Part 2a),
 * then totalProblems descending (biggest pool wins remaining ties), then
 * deprioritizing candidates whose DS and technique nodes are both already
 * mastered (no new signal left to gain there).
 *
 * The spec's gap-directed ranking tiebreak (breadth-gate-aware, would sit
 * between friction and the ALTERNATIVE step below) is designed but not yet
 * implemented — see the same issue doc.
 * @param {string} currentCell
 * @param {(cellId:string) => boolean} isCellMastered - true if both nodes backing this cell are already mastered
 * @returns {Array<{cell:string, via:string, direction:string|null, friction:number, totalProblems:number}>}
 */
export function rankAdjacentCells(currentCell, isCellMastered) {
  const adjacent = getAdjacentCells(currentCell);
  return [...adjacent].sort((a, b) => {
    if (a.friction !== b.friction) return a.friction - b.friction;
    const aAlternative = a.via === "ALTERNATIVE";
    const bAlternative = b.via === "ALTERNATIVE";
    if (aAlternative !== bAlternative) return aAlternative ? -1 : 1;
    if (a.totalProblems !== b.totalProblems) return b.totalProblems - a.totalProblems;
    const aMastered = isCellMastered(a.cell);
    const bMastered = isCellMastered(b.cell);
    if (aMastered !== bMastered) return aMastered ? 1 : -1; // unmastered candidates first
    return 0;
  });
}

/**
 * Decides the actual destination cell out of a ranked candidate list,
 * honoring a user's "up next" override only when it's still legal: the
 * override must target the SAME cell it was set against (fromCell) and the
 * chosen toCell must still appear in the algorithm's own current ranking --
 * never a cell the algorithm wouldn't already have offered. Falls back to
 * the top-ranked candidate (today's fully-automatic behavior) whenever there
 * is no override, or the override no longer applies (already consumed,
 * targets a stale fromCell, or its toCell fell out of the ranking). This is
 * the one seam bounded user choice plugs into -- everything else about
 * ranking/movement is untouched.
 * @param {Array<{cell:string}>} candidates - rankAdjacentCells output for activeCellId
 * @param {string} activeCellId - the cell that's about to move
 * @param {{fromCell:string, toCell:string}|null} [override]
 * @returns {string|undefined} the destination cell, or undefined if there are no candidates at all
 */
export function resolveMoveDestination(candidates, activeCellId, override) {
  if (override && override.fromCell === activeCellId && candidates.some((c) => c.cell === override.toCell)) {
    return override.toCell;
  }
  return candidates[0]?.cell;
}

/**
 * Picks the best cell to resume at for a user who already has cell_progress
 * history, instead of blindly cold-starting at START_CELL. Prefers the most
 * recently active cell that doesn't need to move yet; if it does need to
 * move (exhausted or topped out), applies the same movement logic used in
 * steady state (rankAdjacentCells) to find where it should move to instead
 * of resuming somewhere stale.
 * @param {Object[]} cellProgressRecords - every cell_progress record (getAllCellProgress())
 * @param {(cellId:string) => boolean} shouldMove
 * @param {(cellId:string) => boolean} isCellMastered
 * @returns {string|null} the resume cell id, or null if there's truly nothing to resume from
 */
export function selectResumeCell(cellProgressRecords, shouldMove, isCellMastered) {
  if (!cellProgressRecords || cellProgressRecords.length === 0) return null;

  const sortedByRecency = [...cellProgressRecords].sort(
    (a, b) => new Date(b.last_active_at || 0) - new Date(a.last_active_at || 0)
  );

  for (const record of sortedByRecency) {
    if (!shouldMove(record.cell)) return record.cell;

    const candidates = rankAdjacentCells(record.cell, isCellMastered);
    if (candidates[0]) return candidates[0].cell;
  }

  return null; // every known cell needs to move and has nowhere to go (defensive, shouldn't happen)
}

// ---------------------------------------------------------------------------
// Move triggers (docs/traversal-algorithm-spec.md §1)
// ---------------------------------------------------------------------------

/**
 * True once every problem in the cell (across all difficulties) has been
 * attempted — nothing left to serve, independent of mastery status.
 * @param {Object} cellProgress - the cell's cell_progress record (may be undefined for a never-visited cell)
 * @param {string} cellId
 * @returns {boolean}
 */
export function isCellExhausted(cellProgress, cellId) {
  const stats = getCellStats(cellId);
  if (!stats || stats.totalProblems <= 0) return false;
  const uniqueAttempted = new Set(cellProgress?.attempted_problem_ids || []).size;
  return uniqueAttempted >= stats.totalProblems;
}

/**
 * True once mastery gates on both the DS and technique node backing this
 * cell are satisfied — forces a move rather than allowing indefinite
 * reinforcement reps in an already-mastered cell (decided in
 * docs/traversal-algorithm-spec.md §1: "force a move once mastery gates are
 * satisfied").
 * @param {Object} dsMasteryRecord - tag_mastery record for the cell's primary_ds
 * @param {Object} techniqueMasteryRecord - tag_mastery record for the cell's primary_technique
 * @returns {boolean}
 */
export function isCellToppedOut(dsMasteryRecord, techniqueMasteryRecord) {
  return !!dsMasteryRecord?.mastered && !!techniqueMasteryRecord?.mastered;
}

/**
 * True once this cell's own attempt count (cell_progress.total_attempts —
 * every attempt, not just unique problems) reaches the larger of its two
 * backing nodes' volume floors (node_mastery.json's minAttemptsRequired).
 * Backstops the largest, single-technique-dominant cells (e.g.
 * array::dynamic programming, 279 problems): isCellExhausted realistically
 * never fires on a pool that size, and isCellToppedOut can't either, since a
 * cell can never move its DS's breadth counter (techniques_touched) past 1
 * on its own. Anchored to minAttemptsRequired rather than a fraction of this
 * cell's own totalProblems because a fraction under 100% would fire before
 * isCellExhausted on every cell size, not just large ones — this anchor is
 * only ever smaller than totalProblems for the large cells that actually
 * need a backstop (docs/issues/large-cell-dwell-and-technique-alternatives.md
 * Part 1).
 * @param {Object} cellProgress - the cell's cell_progress record (may be undefined for a never-visited cell)
 * @param {Object} dsNodeConfig - masteryNodes.js getNodeConfig() result for the cell's primary_ds
 * @param {Object} techniqueNodeConfig - getNodeConfig() result for the cell's primary_technique
 * @returns {boolean}
 */
export function isCellOverdwelled(cellProgress, dsNodeConfig, techniqueNodeConfig) {
  const cap = Math.max(dsNodeConfig?.minAttemptsRequired ?? 0, techniqueNodeConfig?.minAttemptsRequired ?? 0);
  if (cap <= 0) return false;
  return (cellProgress?.total_attempts ?? 0) >= cap;
}

/**
 * Combines all three move triggers.
 * @param {Object} cellProgress
 * @param {string} cellId
 * @param {Object} dsMasteryRecord
 * @param {Object} techniqueMasteryRecord
 * @param {Object} [nodeConfigs] - getNodeConfig() results for isCellOverdwelled, omitted by back-compat callers that only care about the first two triggers
 * @param {Object} [nodeConfigs.dsNodeConfig]
 * @param {Object} [nodeConfigs.techniqueNodeConfig]
 * @returns {boolean}
 */
export function shouldMoveFromCell(
  cellProgress,
  cellId,
  dsMasteryRecord,
  techniqueMasteryRecord,
  { dsNodeConfig, techniqueNodeConfig } = {}
) {
  return (
    isCellExhausted(cellProgress, cellId) ||
    isCellToppedOut(dsMasteryRecord, techniqueMasteryRecord) ||
    isCellOverdwelled(cellProgress, dsNodeConfig, techniqueNodeConfig)
  );
}

// ---------------------------------------------------------------------------
// Concurrency (docs/traversal-algorithm-spec.md §4)
// ---------------------------------------------------------------------------

function windowedAccuracy(recentResults) {
  if (!Array.isArray(recentResults) || recentResults.length === 0) return null;
  return recentResults.filter(Boolean).length / recentResults.length;
}

/**
 * Whether a second concurrent cell can be added, based on the primary
 * active cell's own recent-window accuracy (its cell_progress.recent_results
 * — the same windowed-accuracy computation style already used for mastery
 * gating, applied here to the cell's own window rather than a node's).
 * @param {Array<{cell, role, activated_at}>} activeCells
 * @param {Map<string, Object>} cellProgressByCell - cell id -> cell_progress record
 * @returns {boolean}
 */
export function shouldPromoteConcurrency(activeCells, cellProgressByCell) {
  if (activeCells.length >= MAX_CONCURRENT_CELLS) return false;
  const primary = activeCells.find((c) => c.role === "primary");
  if (!primary) return false;
  const recent = cellProgressByCell.get(primary.cell)?.recent_results;
  if (!Array.isArray(recent) || recent.length < MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK) return false;
  return windowedAccuracy(recent) >= PROMOTE_ACCURACY_THRESHOLD;
}

/**
 * Whether the secondary cell should be dropped — triggered by ANY active
 * cell's recent-window accuracy falling below the demotion threshold. Drops
 * back to 1 (the primary); the secondary is always what gets cut.
 * @param {Array<{cell, role, activated_at}>} activeCells
 * @param {Map<string, Object>} cellProgressByCell
 * @returns {boolean}
 */
export function shouldDemoteConcurrency(activeCells, cellProgressByCell) {
  if (activeCells.length < 2) return false;
  return activeCells.some((active) => {
    const recent = cellProgressByCell.get(active.cell)?.recent_results;
    if (!Array.isArray(recent) || recent.length === 0) return false;
    return windowedAccuracy(recent) < DEMOTE_ACCURACY_THRESHOLD;
  });
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/**
 * Computes the next active-cells state from the current one. Pure — does
 * NOT persist; callers pass the result to setActiveCells. Order of
 * operations: resolve any required per-cell moves first, then evaluate
 * concurrency (promote/demote) against the resulting cell set.
 * @param {Array<{cell, role, activated_at}>} activeCells - current pointer
 * @param {(cellId:string) => boolean} shouldMove - true if this active cell must move now (isCellExhausted/isCellToppedOut, caller-assembled)
 * @param {(cellId:string) => boolean} isCellMastered - both nodes mastered, for ranking tiebreak
 * @param {Map<string, Object>} cellProgressByCell - cell id -> cell_progress record, for concurrency accuracy checks
 * @param {Array<{fromCell:string, toCell:string}>} [overrides] - a user's bounded "up next" picks, one per active cell at most, resolved via resolveMoveDestination; omitted/empty preserves today's fully-automatic behavior exactly
 * @returns {Array<{cell, role, activated_at}>}
 */
export function advanceActiveCells(activeCells, shouldMove, isCellMastered, cellProgressByCell, overrides = []) {
  const now = new Date().toISOString();
  const overrideByFromCell = new Map(overrides.map((o) => [o.fromCell, o]));

  let next = activeCells.map((active) => {
    if (!shouldMove(active.cell)) return active;

    const candidates = rankAdjacentCells(active.cell, isCellMastered);
    const nextCell = resolveMoveDestination(candidates, active.cell, overrideByFromCell.get(active.cell) || null);
    if (!nextCell) return active; // no adjacent cell available -- stay put defensively

    return { cell: nextCell, role: active.role, activated_at: now };
  });

  if (shouldDemoteConcurrency(next, cellProgressByCell)) {
    next = next.filter((c) => c.role === "primary");
  } else if (shouldPromoteConcurrency(next, cellProgressByCell)) {
    const primary = next.find((c) => c.role === "primary");
    const activeIds = new Set(next.map((c) => c.cell));
    const candidates = rankAdjacentCells(primary.cell, isCellMastered);
    const secondaryCandidate = candidates.find((c) => !activeIds.has(c.cell));
    if (secondaryCandidate) {
      next = [...next, { cell: secondaryCandidate.cell, role: "secondary", activated_at: now }];
    }
  }

  return next;
}
