import { StorageService } from "../../services/storage/storageService.js";
import { getAdjacentCells, getCellStats, getCellProblemCounts, getTechniquePrerequisites } from "../../constants/cellStats.js";
import { getNodeConfig } from "../../constants/masteryNodes.js";
import { getAllCellProgress, getCellProgress, isCellLocallyMastered, calculateCellOverdwellCap } from "./cell_progress.js";
import { getAllTagMastery, extractNodeMasteryInputs } from "./tag_mastery.js";
import { getAllNodeRelationshipStrengths } from "./node_relationships.js";
import { computeMasteryCloseness } from "./tagMasteryGateHelpers.js";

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

// Personal-friction banding over node_relationships strengths, which run
// 0.5-5.0 around a 2.0 neutral baseline (see node_relationships.js). Coarse
// on purpose — see getEdgeAffinity.
const NEUTRAL_EDGE_STRENGTH = 2.0;
export const EDGE_AFFINITY_STRONG = 2.5;
export const EDGE_AFFINITY_WEAK = 1.5;

// Edge types that assert a real relationship. ENABLES is 90% of the graph and
// means only "shares an axis" — measured, every same-axis cell pair has one and
// no cross-axis pair does, so it restates the grid coordinates and carries no
// information of its own.
//
// SPECIALIZES was excluded here originally on the grounds that it "tested no
// better than ENABLES against real solution chains" (56% vs 50% co-occurrence).
// That was the wrong test: SPECIALIZES states a type hierarchy — binary search
// tree is-a binary tree, matrix is-a 2D array — and a definitional fact needs
// no co-occurrence to hold. All 5 of its pairs are correct, directions
// included, which makes it the most reliable edge type in the file.
const MEANINGFUL_EDGE_TYPES = new Set(["PREREQUISITE", "ALTERNATIVE", "CO_DS", "SPECIALIZES"]);

// How far personal history may move a move's cost. Structural friction is 0
// (stay), 2 (single-axis) or 4 (diagonal, never generated). ±0.5 keeps every
// personalized single-axis move inside [1.5, 2.5] and every diagonal inside
// [3.5, 4.5], so structural friction always dominates: a transition you love
// can never make a two-axis jump cheaper than a one-axis one. ±1.0 would let
// 4−1 collide with 2+1.
const PERSONAL_FRICTION_WEIGHT = 0.5;

// Cost added when a candidate's technique has prerequisites the learner has
// never touched. Same magnitude as the personal-friction band on purpose: an
// unmet prerequisite should read exactly as expensive as a transition that has
// gone badly — discouraged, never forbidden. A separate ranking tier was the
// alternative and is wrong here: most candidates carry no prerequisite at all,
// so a tier would sink the gated ones to the back of a ~23-candidate list and
// be hard in effect while looking soft.
const UNMET_PREREQUISITE_WEIGHT = 0.5;

/**
 * The cost of a move: what the graph says it costs, adjusted by how this
 * transition has actually gone for this learner and by whether they have met
 * what the destination is built on. Friction was always the first thing
 * consulted and has always been dead weight (every generated edge is friction
 * 2) — this is what fills it.
 * @param {number} structuralFriction - the edge's own friction
 * @param {number} affinity - -1/0/+1 from getEdgeAffinity
 * @param {boolean} prerequisitesMet - false if the destination technique has untouched prerequisites
 * @returns {number}
 */
function effectiveFriction(structuralFriction, affinity, prerequisitesMet = true) {
  return (
    structuralFriction -
    PERSONAL_FRICTION_WEIGHT * affinity +
    (prerequisitesMet ? 0 : UNMET_PREREQUISITE_WEIGHT)
  );
}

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
 * @returns {Promise<Array<{cell:string, role:"primary"|"secondary", activated_at:string, attemptsAtActivation:number}>>}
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
 *
 * Snapshots the resume cell's current total_attempts as attemptsAtActivation
 * (see isCellOverdwelled) -- this is a fresh "stint" starting now, not a
 * continuation of however much all-time dwelling happened before.
 * @returns {Promise<Array<{cell, role, activated_at, attemptsAtActivation}>>}
 */
export async function initializeActiveCells() {
  const resumeCell = await pickResumeCellFromHistory();
  const cellId = resumeCell || START_CELL;
  const progress = await getCellProgress(cellId);
  const cells = [{
    cell: cellId,
    role: "primary",
    activated_at: new Date().toISOString(),
    attemptsAtActivation: progress?.total_attempts ?? 0,
  }];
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
  const nodeStrengths = await getAllNodeRelationshipStrengths();
  const { shouldMove, isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet } =
    buildCellDecisionHelpers(cellProgressRecords, masteryRecords, nodeStrengths);

  return selectResumeCell(cellProgressRecords, shouldMove, isCellMastered, {
    getNodeCloseness,
    getEdgeAffinity,
    prerequisitesMet,
  });
}

/**
 * Builds the shouldMove/isCellMastered/getNodeCloseness closures (and a
 * cell-keyed progress map) that advanceActiveCells and selectResumeCell
 * need, from real cell_progress + tag_mastery records. Shared by
 * pickResumeCellFromHistory, advanceActiveCellsAfterAttempt, and
 * cellProblemSelection.js's adjacent-cell fallback ranking, so the
 * DS/technique node lookup logic lives in exactly one place. Exported for
 * that last case.
 * @param {Object[]} cellProgressRecords
 * @param {Object[]} masteryRecords
 * @returns {{shouldMove:(cellId:string, attemptsAtActivation?:number)=>boolean, isCellMastered:(cellId:string)=>boolean, getNodeCloseness:(nodeId:string)=>number, cellProgressByCell:Map<string,Object>}}
 */
export function buildCellDecisionHelpers(cellProgressRecords, masteryRecords, nodeStrengths = new Map()) {
  const masteryByNode = new Map(masteryRecords.map((m) => [m.tag, m]));
  const cellProgressByCell = new Map(cellProgressRecords.map((r) => [r.cell, r]));

  // attemptsAtActivation (see isCellOverdwelled) is optional -- omitted by
  // callers evaluating a cell that isn't a real active-cell record yet (e.g.
  // selectResumeCell, checking a candidate resume cell before committing to
  // it), which naturally makes overdwell unable to fire there: a cell can't
  // already be "overdwelled" the instant you'd resume on it.
  const shouldMove = (cellId, attemptsAtActivation) => {
    const stats = getCellStats(cellId);
    if (!stats) return false;
    return shouldMoveFromCell(
      cellProgressByCell.get(cellId),
      cellId,
      masteryByNode.get(stats.primary_ds),
      masteryByNode.get(stats.primary_technique),
      { attemptsAtActivation }
    );
  };
  const isCellMastered = (cellId) => {
    const stats = getCellStats(cellId);
    if (!stats) return false;
    return isCellToppedOut(masteryByNode.get(stats.primary_ds), masteryByNode.get(stats.primary_technique));
  };
  // How close a DS/technique node is to full mastery (0-1, all 4 gates
  // averaged -- see computeMasteryCloseness), keyed off the node's OWN
  // attempt history across every cell it appears in, not just this cell.
  // Unregistered ids (e.g. "none", a direct-use pairing's placeholder axis)
  // return 0 rather than throwing. Used by rankAdjacentCells's
  // mastery-closeness tiebreak (docs/traversal-algorithm-spec.md §3).
  //
  // Already-mastered nodes are forced to 0 rather than passed through
  // computeMasteryCloseness (found 2026-07-22: a fully-mastered node scores
  // that function's ceiling, 1.0 -- every gate capped at its max -- so
  // uncapped, the ranking preferred routing INTO already-mastered territory
  // over a genuinely in-progress node, backwards from "prefer nodes close to
  // -- not already at -- full mastery," and fed isCellToppedOut cells
  // straight to the front of the queue, sometimes forcing a move before a
  // single problem was served from the landed cell). Scoring 0 instead (same
  // as never-attempted) lets real in-progress candidates always win this
  // tiebreak; rankAdjacentCells's separate isCellMastered dedup (tiebreak #5)
  // still sorts fully-mastered candidates to the back among whatever ties at
  // 0 here.
  const getNodeCloseness = (nodeId) => {
    if (!getNodeConfig(nodeId)) return 0;
    if (masteryByNode.get(nodeId)?.mastered) return 0;
    const inputs = extractNodeMasteryInputs(nodeId, masteryByNode.get(nodeId) ?? null);
    return computeMasteryCloseness(inputs);
  };

  // PERSONAL FRICTION. Structural friction only says a move is legal (every
  // edge in the file is friction 2). This says whether THIS move has gone
  // well for THIS learner: a single-axis move swaps exactly one node
  // (candidateAxisMove), so the move maps onto exactly one node_relationships
  // edge -- the one between the node being left and the node being picked up.
  //
  // Deliberately bucketed to -1/0/+1 rather than passed through raw. Raw
  // strengths would let a 2.31-vs-2.29 difference outrank pool size, which is
  // noise, not signal. And it is a TIEBREAK, never a filter: a weak edge is
  // ranked last among equals, never removed, so a bad run can't wall off a
  // region of the graph.
  //
  // An absent record scores neutral (0), so an empty node_relationships store
  // leaves ranking byte-for-byte identical to before this existed.
  const getEdgeAffinity = (currentCell, candidateCell) => {
    const move = candidateAxisMove(getCellStats(currentCell), getCellStats(candidateCell));
    if (!move) return 0;
    const strength =
      nodeStrengths.get(`${move.from}-${move.to}`) ??
      nodeStrengths.get(`${move.to}-${move.from}`) ??
      NEUTRAL_EDGE_STRENGTH;
    if (strength >= EDGE_AFFINITY_STRONG) return 1;
    if (strength < EDGE_AFFINITY_WEAK) return -1;
    return 0;
  };

  // Whether the learner has met what a candidate cell's technique is built on.
  // Satisfied by a single real attempt, deliberately -- the traversal rule this
  // serves is "don't route someone to sliding window who has never seen two
  // pointers" (spec §"Traversal Rules" Rule 4), not "master two pointers
  // first". A mastery bar would wall a learner out of 13 techniques behind
  // gates taking 8-12 problems each to clear.
  //
  // Reuses the same attempted-node set as chain readiness, so both halves of
  // the prerequisite rule agree on what "met" means.
  const attemptedNodeIds = new Set(
    masteryRecords.filter((m) => (m.total_attempts ?? 0) > 0).map((m) => m.tag)
  );
  const prerequisitesMet = (cellId) => {
    const stats = getCellStats(cellId);
    if (!stats?.primary_technique) return true;
    return getTechniquePrerequisites(stats.primary_technique).every((prereq) =>
      attemptedNodeIds.has(prereq)
    );
  };

  return { shouldMove, isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet, cellProgressByCell };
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
 * @returns {Promise<Array<{cell, role, activated_at, attemptsAtActivation}>>}
 */
export async function advanceActiveCellsAfterAttempt() {
  const activeCells = await getActiveCells();
  const cellProgressRecords = await getAllCellProgress();
  const masteryRecords = await getAllTagMastery();
  const nodeStrengths = await getAllNodeRelationshipStrengths();
  const { shouldMove, isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet, cellProgressByCell } =
    buildCellDecisionHelpers(cellProgressRecords, masteryRecords, nodeStrengths);
  const overrides = await getNextCellOverrides();

  const next = advanceActiveCells(activeCells, shouldMove, isCellMastered, cellProgressByCell, { overrides, getNodeCloseness, getEdgeAffinity, prerequisitesMet });

  for (const override of overrides) {
    const matchingActive = activeCells.find((c) => c.cell === override.fromCell);
    if (shouldMove(override.fromCell, matchingActive?.attemptsAtActivation)) {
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
 * @param {Array<{cell, role, activated_at, attemptsAtActivation}>} cells
 * @returns {Promise<Array<{cell, role, activated_at, attemptsAtActivation}>>}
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
 * Which of a candidate cell's two nodes is the one NOT shared with the
 * current cell -- i.e. the node a move to that candidate would actually be
 * introducing. A same-DS move (technique axis changed) surfaces the new
 * technique; a same-technique move (DS axis changed) surfaces the new DS.
 * Returns null when either cell's stats are unknown or (defensively)
 * neither axis actually differs.
 * @param {{primary_ds:string, primary_technique:string}|null} currentStats
 * @param {{primary_ds:string, primary_technique:string}|null} candidateStats
 * @returns {string|null}
 */
function candidateNewNode(currentStats, candidateStats) {
  return candidateAxisMove(currentStats, candidateStats)?.to ?? null;
}

/**
 * The single node swap a move performs, as {from, to}. Every legal move is
 * single-axis (friction 2 -- diagonal moves are never generated into
 * pattern_stats.json at all, see spec §3), so exactly one of DS/technique
 * changes and that one swap IS the move: leaving `from`, arriving at `to`.
 * This is what makes a per-user friction term possible without any new
 * storage -- a cell move reduces to exactly one node_relationships edge.
 * @param {{primary_ds:string, primary_technique:string}|null} currentStats
 * @param {{primary_ds:string, primary_technique:string}|null} candidateStats
 * @returns {{from:string, to:string}|null}
 */
function candidateAxisMove(currentStats, candidateStats) {
  if (!currentStats || !candidateStats) return null;
  if (candidateStats.primary_ds !== currentStats.primary_ds) {
    return { from: currentStats.primary_ds, to: candidateStats.primary_ds };
  }
  if (candidateStats.primary_technique !== currentStats.primary_technique) {
    return { from: currentStats.primary_technique, to: candidateStats.primary_technique };
  }
  return null;
}

/**
 * Ranks a cell's adjacent candidates for the next move:
 *
 *   1. TYPED EDGES FIRST -- PREREQUISITE / ALTERNATIVE / CO_DS ahead of
 *      ENABLES and SPECIALIZES. 90% of the 4,722 edges in pattern_stats.json
 *      are ENABLES, which claim nothing beyond "shares an axis": every
 *      array::* cell is adjacent to every other array::* cell, giving a
 *      median neighbourhood of ~23. Sorting real relationships to the front
 *      narrows that to a median of 2 before any other signal is consulted.
 *      SPECIALIZES is deliberately NOT promoted -- measured against real
 *      solution chains its DS pairs co-occur 56% of the time versus ENABLES'
 *      50%, which is inside the noise. CO_DS measures 93%.
 *   2. EFFECTIVE FRICTION ascending -- the graph's structural friction
 *      adjusted by this learner's own history on the transition. See
 *      effectiveFriction below.
 *   3. Mastery-closeness descending -- see "Mastery-closeness ranking".
 *   4. totalProblems descending (biggest pool wins remaining ties).
 *   5. Deprioritizing candidates whose DS and technique nodes are both
 *      already mastered (no new signal left to gain there).
 *
 * Mastery-closeness ranking (docs/traversal-algorithm-spec.md §3):
 * supersedes the spec's original breadth-gate-only "gap-directed ranking"
 * idea, which was designed but never implemented. Instead of rewarding
 * moves that touch an *unexplored* DS/technique combo (diversify-first),
 * this rewards moves whose new node -- the one the candidate cell doesn't
 * share with currentCell, via candidateNewNode -- already has the highest
 * computeMasteryCloseness score across ALL 4 gates (not just breadth),
 * using that node's OWN attempt history across every cell it appears in.
 * The effect: a learner tends to finish off nodes that are already close to
 * mastery rather than spreading onto brand-new ones. Unregistered/unknown
 * nodes (e.g. a direct-use "none" pairing) score 0 and simply fall through
 * to the pool-size tiebreak below, same as before this change.
 * @param {string} currentCell
 * @param {(cellId:string) => boolean} isCellMastered - true if both nodes backing this cell are already mastered
 * @param {(nodeId:string) => number} [getNodeCloseness] - 0-1 mastery-closeness score for a node id (buildCellDecisionHelpers); omitted/default scores every candidate 0, preserving the pre-closeness ordering exactly
 * @param {(currentCell:string, candidateCell:string) => number} [getEdgeAffinity] - -1/0/+1 personal friction band (buildCellDecisionHelpers); omitted/default scores every candidate 0, leaving effective friction equal to structural friction
 * @returns {Array<{cell:string, via:string, direction:string|null, friction:number, totalProblems:number}>}
 */
export function rankAdjacentCells(
  currentCell,
  isCellMastered,
  getNodeCloseness = () => 0,
  getEdgeAffinity = () => 0,
  prerequisitesMet = () => true
) {
  const currentStats = getCellStats(currentCell);
  const adjacent = getAdjacentCells(currentCell);
  const closenessByCell = new Map(
    adjacent.map((candidate) => {
      const newNode = candidateNewNode(currentStats, getCellStats(candidate.cell));
      return [candidate.cell, newNode ? getNodeCloseness(newNode) : 0];
    })
  );
  const frictionByCell = new Map(
    adjacent.map((candidate) => [
      candidate.cell,
      effectiveFriction(
        candidate.friction,
        getEdgeAffinity(currentCell, candidate.cell),
        prerequisitesMet(candidate.cell)
      ),
    ])
  );

  return [...adjacent].sort((a, b) => {
    const aTyped = MEANINGFUL_EDGE_TYPES.has(a.via);
    const bTyped = MEANINGFUL_EDGE_TYPES.has(b.via);
    if (aTyped !== bTyped) return aTyped ? -1 : 1;
    const frictionDiff = frictionByCell.get(a.cell) - frictionByCell.get(b.cell);
    if (frictionDiff !== 0) return frictionDiff;
    const closenessDiff = closenessByCell.get(b.cell) - closenessByCell.get(a.cell);
    if (closenessDiff !== 0) return closenessDiff;
    // Retained in its original position (above pool size, below closeness).
    // Widening the typed tier to include PREREQUISITE/CO_DS must not demote
    // ALTERNATIVE against its new peers -- the "same problem shape, genuinely
    // different technique" preference is deliberate breadth evidence, see
    // docs/issues/large-cell-dwell-and-technique-alternatives.md Part 2a.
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
 * A cell's own overall mastery-closeness: the average of its two nodes'
 * closeness scores (getNodeCloseness). Direct-use cells (ds::none /
 * none::technique) always have one axis unregistered -- getNodeCloseness
 * returns 0 for "none" -- so this naturally pulls a direct-use cell's score
 * down relative to a real two-node cell with comparable individual
 * progress, with no need to special-case "none" here. Used by
 * selectResumeCell to prefer resuming where there's genuine, specific
 * progress over wherever happened to be touched most recently.
 * @param {{primary_ds?:string, primary_technique?:string}} record
 * @param {(nodeId:string) => number} getNodeCloseness
 * @returns {number} 0-1
 */
function getCellCloseness(record, getNodeCloseness) {
  return (getNodeCloseness(record.primary_ds) + getNodeCloseness(record.primary_technique)) / 2;
}

/**
 * Picks the best cell to resume at for a user who already has cell_progress
 * history, instead of blindly cold-starting at START_CELL. Ranks candidates
 * by overall investment/closeness-to-mastery rather than pure recency (see
 * "Resume ranking by investment" in docs/traversal-algorithm-spec.md §1):
 * recency alone let large, low-signal direct-use buckets (e.g. array::none,
 * the "no specific technique needed" catch-all -- 170 problems, 10x+ a
 * typical cell) dominate resume purely because their sheer size guarantees
 * frequent recent contact, even for a user with real depth elsewhere.
 *
 * Sort order: (1) cell closeness (getCellCloseness) descending -- direct-use
 * cells are naturally deprioritized since their "none" axis always scores 0;
 * (2) total_attempts descending (real investment breaks closeness ties,
 * e.g. among several early-stage cells all scoring near 0); (3)
 * last_active_at descending (final deterministic tiebreak, no longer the
 * primary driver). Applies the same movement logic used in steady state
 * (rankAdjacentCells) to find where to move if the top-ranked candidate
 * needs to move (exhausted/topped out/overdwelled) instead of resuming
 * somewhere stale.
 * @param {Object[]} cellProgressRecords - every cell_progress record (getAllCellProgress())
 * @param {(cellId:string) => boolean} shouldMove
 * @param {(cellId:string) => boolean} isCellMastered
 * @param {(nodeId:string) => number} [getNodeCloseness] - see rankAdjacentCells
 * @returns {string|null} the resume cell id, or null if there's truly nothing to resume from
 */
export function selectResumeCell(
  cellProgressRecords,
  shouldMove,
  isCellMastered,
  { getNodeCloseness = () => 0, getEdgeAffinity = () => 0, prerequisitesMet = () => true } = {}
) {
  if (!cellProgressRecords || cellProgressRecords.length === 0) return null;

  const sortedByInvestment = [...cellProgressRecords].sort((a, b) => {
    const closenessDiff = getCellCloseness(b, getNodeCloseness) - getCellCloseness(a, getNodeCloseness);
    if (closenessDiff !== 0) return closenessDiff;
    const attemptsDiff = (b.total_attempts ?? 0) - (a.total_attempts ?? 0);
    if (attemptsDiff !== 0) return attemptsDiff;
    return new Date(b.last_active_at || 0) - new Date(a.last_active_at || 0);
  });

  for (const record of sortedByInvestment) {
    if (!shouldMove(record.cell)) return record.cell;

    const candidates = rankAdjacentCells(record.cell, isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet);
    if (candidates[0]) return candidates[0].cell;
  }

  return null; // every known cell needs to move and has nowhere to go (defensive, shouldn't happen)
}

/**
 * Corrects a stale active-cell pick left over from a ranking change (e.g.
 * the mastery-closeness tiebreak, docs/traversal-algorithm-spec.md §3):
 * an active cell with ZERO real attempts of its own was only ever landed on
 * by a past move decision, never actually practiced -- so redirecting it
 * costs nothing. Re-ranks the last genuinely-attempted cell's adjacent
 * candidates with CURRENT data (fresh mastery/closeness) and swaps to
 * whatever ranks #1 now if that differs from the current pick. An active
 * cell with ANY real attempts is always left untouched -- this never
 * discards practice progress, it only redirects a pick nothing has been
 * invested in yet.
 *
 * Heuristic, not a full historical replay: "the last genuinely-attempted
 * cell" is cellPath's last entry (buildCellPath, cellTraversalService.js --
 * chronological, one entry per cell at its first real attempt), used as a
 * proxy for "the cell this pick was ranked from," whether it arrived via a
 * real single-cell move or a concurrency promotion off the primary. Does
 * not re-simulate the whole traversal from scratch.
 * @param {Array<{cell, role, activated_at, attemptsAtActivation}>} activeCells
 * @param {Array<{cell:string, firstAttemptDate:string}>} cellPath - buildCellPath() output, chronological
 * @param {(cellId:string) => boolean} isCellMastered
 * @param {(nodeId:string) => number} getNodeCloseness
 * @param {Map<string, Object>} cellProgressByCell - cell id -> cell_progress record
 * @returns {Array<{cell, role, activated_at, attemptsAtActivation}>}
 */
export function realignActiveCells(activeCells, cellPath, isCellMastered, getNodeCloseness, cellProgressByCell) {
  const lastRealCell = cellPath.length > 0 ? cellPath[cellPath.length - 1].cell : null;
  const now = new Date().toISOString();

  return activeCells.map((active) => {
    const attempts = cellProgressByCell.get(active.cell)?.total_attempts ?? 0;
    if (attempts > 0) return active; // real progress here -- never second-guess it
    if (!lastRealCell || lastRealCell === active.cell) return active; // nothing to re-rank from

    const candidates = rankAdjacentCells(lastRealCell, isCellMastered, getNodeCloseness);
    const top = candidates[0]?.cell;
    if (!top || top === active.cell) return active; // still the algorithm's own top pick

    return { cell: top, role: active.role, activated_at: now, attemptsAtActivation: cellProgressByCell.get(top)?.total_attempts ?? 0 };
  });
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
 *
 * Deliberately a pure node-mastery check — it says nothing about whether
 * THIS cell itself has ever been attempted (that's `cellProgress`, not a
 * parameter here). Callers deciding whether to actually force a move must
 * gate on real local engagement themselves; `shouldMoveFromCell` below does
 * this (`hasRealAttempts`), and `isCellMastered` (cellSelection.js, a
 * ranking tiebreak signal) intentionally does not, since "does this
 * candidate offer any new signal" is correctly independent of past
 * engagement.
 * @param {Object} dsMasteryRecord - tag_mastery record for the cell's primary_ds
 * @param {Object} techniqueMasteryRecord - tag_mastery record for the cell's primary_technique
 * @returns {boolean}
 */
export function isCellToppedOut(dsMasteryRecord, techniqueMasteryRecord) {
  return !!dsMasteryRecord?.mastered && !!techniqueMasteryRecord?.mastered;
}

/**
 * True once this cell's DWELLING attempts -- real attempts since it most
 * recently BECAME active, not all-time total_attempts -- reach
 * calculateCellOverdwellCap (cell_progress.js) for this cell's own pool
 * size. Backstops the case where a cell is neither exhausted, node-mastered,
 * nor locally mastered (isCellLocallyMastered already catches "doing well" --
 * this only ever fires for a struggling/neutral stretch with no other
 * signal), for cells too large to realistically exhaust or move their DS's
 * breadth counter on their own (docs/issues/large-cell-dwell-and-technique-alternatives.md
 * Part 1).
 *
 * Redesigned 2026-07-21 (was: all-time total_attempts vs. a NODE-aggregate
 * cap, i.e. array::dynamic programming's cap came from "array" DS's
 * minAttemptsRequired -- a number about array's ENTIRE aggregate pool
 * across every cell it spans, not this one cell's own 245-problem pool).
 * Two real problems that redesign fixed: (1) the cap had nothing to do with
 * the cell's own size; (2) total_attempts is fed by passive Leitner review
 * resurfacing indefinitely, independent of whether the cell is actively
 * being worked -- meaning a cell could cross a fixed all-time cap through
 * quiet review traffic alone, and once crossed, total_attempts never
 * decreases, so returning to that cell later re-triggered this on the very
 * next attempt, permanently, forever. Scoping to "attempts since this cell
 * became active" (attemptsAtActivation, snapshotted wherever a cell becomes
 * active -- see initializeActiveCells/advanceActiveCells/realignActiveCells)
 * fixes both: review attempts elsewhere don't count, and a fresh return
 * visit gets a genuinely fresh dwelling count, not a permanently-tripped one.
 * @param {Object} cellProgress - the cell's cell_progress record (may be undefined for a never-visited cell)
 * @param {{easy?:number, medium?:number, hard?:number}} problemCounts - this cell's own pool (getCellProblemCounts)
 * @param {number} [attemptsAtActivation] - cellProgress.total_attempts snapshotted when this cell most recently became active; omitted (e.g. a resume-cell candidate that isn't active yet) means "just activated now," so this can never fire
 * @returns {boolean}
 */
export function isCellOverdwelled(cellProgress, problemCounts, attemptsAtActivation) {
  if (!problemCounts) return false;
  const cap = calculateCellOverdwellCap(problemCounts);
  const totalAttempts = cellProgress?.total_attempts ?? 0;
  const baseline = attemptsAtActivation ?? totalAttempts;
  const dwellingAttempts = totalAttempts - baseline;
  return dwellingAttempts >= cap;
}

/**
 * Combines all four move triggers: exhausted (pool empty), topped out
 * (both backing NODES mastered -- an aggregate signal from every cell that
 * shares them), overdwelled (dwelling-scoped, cell-size-adaptive backstop),
 * or locally mastered (isCellLocallyMastered, cell_progress.js -- a
 * genuinely cell-scoped signal, independent of the other three, that fires
 * whether or not the nodes are mastered: real variety either way, per the
 * 2026-07-21 decision in docs/traversal-algorithm-spec.md §1).
 *
 * Topped-out is gated on this cell having at least one real attempt of its
 * own (found 2026-07-22, alongside the getNodeCloseness fix above that was
 * feeding this exact case): isCellToppedOut is a pure node-mastery check, so
 * a cell landed on with ZERO attempts -- its nodes happened to get mastered
 * almost entirely through OTHER cells -- could force an immediate second
 * move before a single problem was ever served from it. Every other trigger
 * here already requires real local evidence (isCellOverdwelled's dwelling
 * count, isCellLocallyMastered's sample floor); topped-out was the one
 * exception. This backstop guarantees a cell always gets sampled at least
 * once before topping out can redirect it -- once it has, the very next
 * evaluation still bounces it immediately if the nodes are indeed already
 * mastered, so this costs exactly one attempt, never indefinite dwelling.
 * @param {Object} cellProgress
 * @param {string} cellId
 * @param {Object} dsMasteryRecord
 * @param {Object} techniqueMasteryRecord
 * @param {Object} [options]
 * @param {number} [options.attemptsAtActivation] - see isCellOverdwelled
 * @returns {boolean}
 */
export function shouldMoveFromCell(
  cellProgress,
  cellId,
  dsMasteryRecord,
  techniqueMasteryRecord,
  { attemptsAtActivation } = {}
) {
  const problemCounts = getCellProblemCounts(cellId);
  const hasRealAttempts = (cellProgress?.total_attempts ?? 0) > 0;
  return (
    isCellExhausted(cellProgress, cellId) ||
    (hasRealAttempts && isCellToppedOut(dsMasteryRecord, techniqueMasteryRecord)) ||
    isCellOverdwelled(cellProgress, problemCounts, attemptsAtActivation) ||
    isCellLocallyMastered(cellProgress, problemCounts)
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
 * @param {Array<{cell, role, activated_at, attemptsAtActivation}>} activeCells - current pointer
 * @param {(cellId:string, attemptsAtActivation?:number) => boolean} shouldMove - true if this active cell must move now (isCellExhausted/isCellToppedOut/isCellOverdwelled/isCellLocallyMastered, caller-assembled)
 * @param {(cellId:string) => boolean} isCellMastered - both nodes mastered, for ranking tiebreak
 * @param {Map<string, Object>} cellProgressByCell - cell id -> cell_progress record, for concurrency accuracy checks and attemptsAtActivation snapshotting
 * @param {Object} [options]
 * @param {Array<{fromCell:string, toCell:string}>} [options.overrides] - a user's bounded "up next" picks, one per active cell at most, resolved via resolveMoveDestination; omitted/empty preserves today's fully-automatic behavior exactly
 * @param {(nodeId:string) => number} [options.getNodeCloseness] - see rankAdjacentCells
 * @returns {Array<{cell, role, activated_at, attemptsAtActivation}>}
 */
export function advanceActiveCells(
  activeCells,
  shouldMove,
  isCellMastered,
  cellProgressByCell,
  { overrides = [], getNodeCloseness = () => 0, getEdgeAffinity = () => 0, prerequisitesMet = () => true } = {}
) {
  const now = new Date().toISOString();
  const overrideByFromCell = new Map(overrides.map((o) => [o.fromCell, o]));

  let next = activeCells.map((active) => {
    if (!shouldMove(active.cell, active.attemptsAtActivation)) return active;

    const candidates = rankAdjacentCells(active.cell, isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet);
    const nextCell = resolveMoveDestination(candidates, active.cell, overrideByFromCell.get(active.cell) || null);
    if (!nextCell) return active; // no adjacent cell available -- stay put defensively

    return { cell: nextCell, role: active.role, activated_at: now, attemptsAtActivation: cellProgressByCell.get(nextCell)?.total_attempts ?? 0 };
  });

  if (shouldDemoteConcurrency(next, cellProgressByCell)) {
    next = next.filter((c) => c.role === "primary");
  } else if (shouldPromoteConcurrency(next, cellProgressByCell)) {
    const primary = next.find((c) => c.role === "primary");
    const activeIds = new Set(next.map((c) => c.cell));
    const candidates = rankAdjacentCells(primary.cell, isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet);
    const secondaryCandidate = candidates.find((c) => !activeIds.has(c.cell));
    if (secondaryCandidate) {
      next = [...next, {
        cell: secondaryCandidate.cell,
        role: "secondary",
        activated_at: now,
        attemptsAtActivation: cellProgressByCell.get(secondaryCandidate.cell)?.total_attempts ?? 0,
      }];
    }
  }

  return next;
}
