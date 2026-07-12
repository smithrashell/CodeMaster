import { getAllCellIds, getCellStats, getAdjacentCells } from "../../constants/cellStats.js";
import {
  getNodeConfig,
  getAllNodeIds,
  getDsNodeIds,
  getTechniqueNodeIds,
  getProblemClassification,
  getProblemMetadata,
  isCreditable,
} from "../../constants/masteryNodes.js";
import {
  getActiveCells,
  buildCellDecisionHelpers,
  rankAdjacentCells,
  getNextCellOverrides,
  setNextCellOverride as persistNextCellOverride,
  clearNextCellOverride as clearNextCellOverrideRecord,
} from "../../db/stores/cellSelection.js";
import { getAllCellProgress } from "../../db/stores/cell_progress.js";
import {
  getAllTagMastery,
  calculateMasteryRatio,
  touchedField,
  getMasteryRequirements,
} from "../../db/stores/tag_mastery.js";
import { evaluateMasteryGates } from "../../db/stores/tagMasteryGateHelpers.js";
import { getAllAttempts } from "../../db/stores/attempts.js";

/**
 * cellTraversalService — assembles the UI-ready payload for the DS×Technique
 * cell grid (FocusAreasSelector's replacement content). Pure read/assemble +
 * a thin write-validate layer; all state-transition logic (what "should
 * move" means, how an override resolves) stays in cellSelection.js. See
 * docs/traversal-algorithm-spec.md.
 */

function buildMasteryLookup(masteryRecords) {
  return new Map(masteryRecords.map((m) => [m.tag, m]));
}

/** Only the 3 fields any consumer of this payload actually renders -- never the unbounded attempted_problem_ids. */
function buildCellDisplayProgress(progress) {
  if (!progress) return null;
  return {
    total_attempts: progress.total_attempts ?? 0,
    current_difficulty: progress.current_difficulty ?? "easy",
    recent_results: progress.recent_results ?? [],
  };
}

/**
 * Real 4-gate mastery breakdown for one DS or technique node, via the same
 * evaluateMasteryGates() the live mastery-crediting path uses -- never a
 * reimplementation. A node with no mastery record yet still gets a real,
 * zeroed entry (not omitted) so the UI can render "0/19 attempts" rather
 * than needing a separate not-yet-attempted branch.
 */
function buildNodeGateEntry(nodeId, masteryByNode) {
  const masteryRecord = masteryByNode.get(nodeId) ?? null;
  const nodeConfig = getNodeConfig(nodeId);
  const requirements = getMasteryRequirements(nodeId);

  const totalAttempts = masteryRecord?.total_attempts ?? 0;
  const uniqueProblems = new Set(masteryRecord?.attempted_problem_ids || []).size;
  const masteryRatio = masteryRecord ? calculateMasteryRatio(masteryRecord) : 0;
  const breadthCount = masteryRecord
    ? new Set(masteryRecord[touchedField(nodeConfig.node_type)] || []).size
    : 0;

  const gates = evaluateMasteryGates({
    totalAttempts,
    uniqueProblems,
    masteryRatio,
    requirements,
    wasAlreadyMastered: masteryRecord?.mastered ?? false,
    breadthCount,
  });

  return {
    nodeId,
    nodeType: nodeConfig.node_type,
    mastered: gates.mastered,
    gates: {
      volume: { ok: gates.volumeOK, value: totalAttempts, required: requirements.minAttemptsRequired },
      unique: { ok: gates.uniqueOK, value: uniqueProblems, required: requirements.minUniqueRequired },
      accuracy: { ok: gates.accuracyOK, value: masteryRatio, required: requirements.masteryThreshold },
      breadth: {
        ok: gates.breadthOK,
        value: breadthCount,
        required: requirements.breadthMinRequired,
        applicable: requirements.breadthMinRequired != null,
      },
    },
  };
}

/**
 * Every node's gate breakdown, computed once per unique node (14 DS + 26
 * technique = 40) -- not per cell (164), not per active cell. Both the
 * active-cell card and any arbitrarily-clicked grid cell look up
 * nodeGates[primary_ds]/nodeGates[primary_technique] client-side, so a click
 * never needs a second Chrome-messaging round trip.
 */
function buildAllNodeGates(masteryByNode) {
  return Object.fromEntries(getAllNodeIds().map((id) => [id, buildNodeGateEntry(id, masteryByNode)]));
}

/**
 * Per-active-cell detail: its static stats, live (trimmed) progress, and
 * whether it's mastered/exhausted. Mastery-gate detail itself lives in
 * nodeGates, looked up by the frontend via cellStats.primary_ds/technique --
 * not duplicated here.
 */
function buildActiveCellDetail(activeCell, cellProgressByCell, nodeGates) {
  const stats = getCellStats(activeCell.cell);
  const rawProgress = cellProgressByCell.get(activeCell.cell) ?? null;
  const attemptedCount = new Set(rawProgress?.attempted_problem_ids || []).size;
  const isExhausted = !!stats && stats.totalProblems > 0 && attemptedCount >= stats.totalProblems;

  const dsGate = stats ? nodeGates[stats.primary_ds] : null;
  const techniqueGate = stats ? nodeGates[stats.primary_technique] : null;
  const isMastered = !!dsGate?.mastered && !!techniqueGate?.mastered;

  return {
    cell: activeCell.cell,
    role: activeCell.role,
    activatedAt: activeCell.activated_at,
    cellStats: stats,
    progress: buildCellDisplayProgress(rawProgress),
    isExhausted,
    isMastered,
  };
}

/**
 * The one bounded-choice surface: top 3 ranked candidates per active cell,
 * annotated with whether the user already has a pick in flight for it. Each
 * active cell resolves against its own override only (concurrency allows 2
 * simultaneously active cells, each with an independent pick).
 */
function buildUpNextCandidates(activeCells, isCellMastered, overrideByFromCell) {
  return activeCells.map((activeCell) => {
    const candidates = rankAdjacentCells(activeCell.cell, isCellMastered)
      .slice(0, 3)
      .map((candidate) => ({ ...candidate, isMastered: isCellMastered(candidate.cell) }));

    return {
      fromCell: activeCell.cell,
      role: activeCell.role,
      candidates,
      currentOverride: overrideByFromCell.get(activeCell.cell)?.toCell ?? null,
    };
  });
}

function buildPopulatedGridCells(cellProgressByCell, activeRoleByCell, isCellMastered) {
  return getAllCellIds().map((cellId) => {
    const stats = getCellStats(cellId);
    return {
      cell: cellId,
      isPopulated: true,
      primary_ds: stats.primary_ds,
      primary_technique: stats.primary_technique,
      totalProblems: stats.totalProblems,
      cellStatus: stats.cellStatus,
      isActive: activeRoleByCell.has(cellId),
      activeRole: activeRoleByCell.get(cellId) ?? null,
      isMastered: isCellMastered(cellId),
      hasBeenAttempted: (cellProgressByCell.get(cellId)?.total_attempts ?? 0) > 0,
      progress: buildCellDisplayProgress(cellProgressByCell.get(cellId)),
    };
  });
}

function buildUnpopulatedGridCells(populatedIds) {
  const populatedSet = new Set(populatedIds);
  const unpopulated = [];
  for (const ds of getDsNodeIds()) {
    for (const technique of getTechniqueNodeIds()) {
      const cellId = `${ds}::${technique}`;
      if (!populatedSet.has(cellId)) {
        unpopulated.push({ cell: cellId, isPopulated: false, primary_ds: ds, primary_technique: technique });
      }
    }
  }
  return unpopulated;
}

/**
 * Full DS×Technique grid: 164 populated cells (real pattern_stats.json data,
 * annotated with active/mastered/attempted status and trimmed per-cell
 * progress) plus the remaining unpopulated DS×technique combos, emitted with
 * no stats so the frontend can dim/hide them without computing the set
 * difference itself.
 */
function buildGridCells(cellProgressByCell, activeRoleByCell, isCellMastered) {
  const populatedIds = getAllCellIds();
  return [
    ...buildPopulatedGridCells(cellProgressByCell, activeRoleByCell, isCellMastered),
    ...buildUnpopulatedGridCells(populatedIds),
  ];
}

// ---------------------------------------------------------------------------
// Attempt history: the real route walked (path) and per-cell problem detail
// ---------------------------------------------------------------------------

/**
 * Every credited attempt (real cell, not a fallback classification),
 * chronologically sorted and paired with its classification -- the same
 * attempt -> classification join cell_progress.js's
 * buildCellProgressFromAttempts already performs for the backfill path,
 * reused here read-only for two different views over the same history.
 * @returns {Promise<Array<{attempt:Object, classification:Object}>>}
 */
async function creditedAttemptsChronological() {
  const attempts = await getAllAttempts();
  return attempts
    .filter((a) => a.attempt_date)
    .sort((a, b) => new Date(a.attempt_date) - new Date(b.attempt_date))
    .map((attempt) => ({
      attempt,
      classification: getProblemClassification({ leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id }),
    }))
    .filter((entry) => isCreditable(entry.classification));
}

function toIsoDate(date) {
  return date instanceof Date ? date.toISOString() : date;
}

/**
 * The real sequence of cells the learner has moved through, reconstructed
 * from actual attempt history -- not the same thing as active_cells (which
 * only ever holds the CURRENT pointer, no history). A cell appears once, at
 * its first attempt -- this is the route, not an attempt log.
 * @returns {Promise<Array<{cell:string, firstAttemptDate:string}>>}
 */
export async function buildCellPath() {
  const entries = await creditedAttemptsChronological();
  const firstSeen = new Map();
  for (const { attempt, classification } of entries) {
    if (!firstSeen.has(classification.cell)) {
      firstSeen.set(classification.cell, toIsoDate(attempt.attempt_date));
    }
  }
  return Array.from(firstSeen.entries()).map(([cell, firstAttemptDate]) => ({ cell, firstAttemptDate }));
}

function toAttemptLogEntry({ attempt }) {
  const meta = getProblemMetadata({ leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id });
  return {
    id: meta?.id ?? null,
    title: meta?.title ?? "Unknown problem",
    difficulty: meta?.difficulty ?? null,
    success: !!attempt.success,
    attemptDate: toIsoDate(attempt.attempt_date),
  };
}

/**
 * Every attempt made in one cell, most-recent first -- the raw log, not
 * deduped to unique problems (a problem attempted 3 times shows 3 rows,
 * since "what have I actually done here" includes repeats). Fetched
 * per-cell rather than folded into the bulk getCellTraversalState payload,
 * since a heavily-used cell's history can grow large and this is only ever
 * needed for whichever one cell the user is currently looking at.
 * @param {string} cell
 * @returns {Promise<Array<{id, title, difficulty, success, attemptDate}>>}
 */
export async function getCellAttemptLog(cell) {
  const entries = await creditedAttemptsChronological();

  return entries
    .filter(({ classification }) => classification.cell === cell)
    .map(toAttemptLogEntry)
    .sort((a, b) => new Date(b.attemptDate) - new Date(a.attemptDate));
}

/**
 * Every attempt made under one DS or technique node, across ALL of its
 * cells -- same shape and same "raw, not deduped" convention as
 * getCellAttemptLog, just filtered on the node's own axis
 * (primary_ds/primary_technique) instead of the exact cell. Backs the grid's
 * row/column-header selection: clicking "array" (a DS) or "two pointers" (a
 * technique) shows every attempt classified under that node regardless of
 * which cell it fell into.
 * @param {string} nodeId
 * @param {"ds"|"technique"} nodeType
 * @returns {Promise<Array<{id, title, difficulty, success, attemptDate}>>}
 */
export async function getNodeAttemptLog(nodeId, nodeType) {
  const entries = await creditedAttemptsChronological();
  const field = nodeType === "ds" ? "primary_ds" : "primary_technique";

  return entries
    .filter(({ classification }) => classification[field] === nodeId)
    .map(toAttemptLogEntry)
    .sort((a, b) => new Date(b.attemptDate) - new Date(a.attemptDate));
}

/**
 * The one function the background handler calls: active cell(s) detail,
 * ranked up-next candidates, the full annotated grid, every node's 4-gate
 * mastery breakdown, and the learner's real practice-history route.
 * @returns {Promise<{activeCells:Object[], upNextCandidates:Object[], grid:Object[], nodeGates:Object, path:Object[]}>}
 */
export async function getCellTraversalState() {
  const [activeCells, cellProgressRecords, masteryRecords, overrides, path] = await Promise.all([
    getActiveCells(),
    getAllCellProgress(),
    getAllTagMastery(),
    getNextCellOverrides(),
    buildCellPath(),
  ]);

  const { isCellMastered, cellProgressByCell } = buildCellDecisionHelpers(cellProgressRecords, masteryRecords);
  const masteryByNode = buildMasteryLookup(masteryRecords);
  const activeRoleByCell = new Map(activeCells.map((c) => [c.cell, c.role]));
  const overrideByFromCell = new Map(overrides.map((o) => [o.fromCell, o]));
  const nodeGates = buildAllNodeGates(masteryByNode);

  return {
    activeCells: activeCells.map((activeCell) => buildActiveCellDetail(activeCell, cellProgressByCell, nodeGates)),
    upNextCandidates: buildUpNextCandidates(activeCells, isCellMastered, overrideByFromCell),
    grid: buildGridCells(cellProgressByCell, activeRoleByCell, isCellMastered),
    nodeGates,
    path,
  };
}

/**
 * Writes the user's bounded "up next" pick. Rejects a toCell that isn't a
 * real adjacent neighbor of fromCell -- a cheap boundary check on user input,
 * distinct from (and not a substitute for) resolveMoveDestination's
 * authoritative re-validation at the moment a move actually fires.
 * @param {string} fromCell
 * @param {string} toCell
 * @returns {Promise<{fromCell:string, toCell:string}>}
 */
export async function setNextCellOverride(fromCell, toCell) {
  const isLegalNeighbor = getAdjacentCells(fromCell).some((candidate) => candidate.cell === toCell);
  if (!isLegalNeighbor) {
    throw new Error(`"${toCell}" is not an adjacent cell of "${fromCell}"`);
  }
  return await persistNextCellOverride(fromCell, toCell);
}

export const CellTraversalService = {
  getCellTraversalState,
  setNextCellOverride,
  clearNextCellOverride: clearNextCellOverrideRecord,
  getCellAttemptLog,
  getNodeAttemptLog,
};
