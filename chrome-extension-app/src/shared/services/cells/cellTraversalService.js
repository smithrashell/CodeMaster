import { getAllCellIds, getCellStats, getAdjacentCells } from "../../constants/cellStats.js";
import {
  getNodeConfig,
  getAllNodeIds,
  getDsNodeIds,
  getTechniqueNodeIds,
  getProblemClassification,
  getProblemMetadata,
  getProblemChain,
  isCreditable,
} from "../../constants/masteryNodes.js";
import {
  getActiveCells,
  setActiveCells,
  buildCellDecisionHelpers,
  rankAdjacentCells,
  realignActiveCells,
  getNextCellOverrides,
  setNextCellOverride as persistNextCellOverride,
  clearNextCellOverride as clearNextCellOverrideRecord,
  PROMOTE_ACCURACY_THRESHOLD,
  MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK,
} from "../../db/stores/cellSelection.js";
import { getAllCellProgress } from "../../db/stores/cell_progress.js";
import { getAllTagMastery, extractNodeMasteryInputs } from "../../db/stores/tag_mastery.js";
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
 * than needing a separate not-yet-attempted branch. The raw-input
 * extraction (attempts/unique/ratio/breadth from the mastery record) is
 * extractNodeMasteryInputs (tag_mastery.js) -- shared with cellSelection.js's
 * mastery-closeness ranking tiebreak so the two can't drift apart.
 */
function buildNodeGateEntry(nodeId, masteryByNode) {
  const masteryRecord = masteryByNode.get(nodeId) ?? null;
  const nodeConfig = getNodeConfig(nodeId);
  const { requirements, totalAttempts, uniqueProblems, masteryRatio, breadthCount } =
    extractNodeMasteryInputs(nodeId, masteryRecord);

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
function buildUpNextCandidates(activeCells, isCellMastered, overrideByFromCell, getNodeCloseness) {
  return activeCells.map((activeCell) => {
    const candidates = rankAdjacentCells(activeCell.cell, isCellMastered, getNodeCloseness)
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

/**
 * `pairedField` is optional -- when provided (a classification field name,
 * always the OPPOSITE axis from whichever one is being queried), the entry
 * also carries `pairedWith`, e.g. querying DS "array" annotates each entry
 * with its primary_technique ("none" for a direct-use array::none problem).
 * Omitted entirely for cell-mode (getCellAttemptLog), which is already
 * scoped to one exact cell and has no pairing ambiguity to annotate.
 */
function toAttemptLogEntry({ attempt, classification }, pairedField) {
  const meta = getProblemMetadata({ leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id });
  const entry = {
    id: meta?.id ?? null,
    title: meta?.title ?? "Unknown problem",
    difficulty: meta?.difficulty ?? null,
    success: !!attempt.success,
    attemptDate: toIsoDate(attempt.attempt_date),
  };
  if (pairedField) entry.pairedWith = classification?.[pairedField] ?? null;
  return entry;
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
    .map((entry) => toAttemptLogEntry(entry))
    .sort((a, b) => new Date(b.attemptDate) - new Date(a.attemptDate));
}

/**
 * Every attempt made under one DS or technique node, across ALL of its
 * cells -- same shape and same "raw, not deduped" convention as
 * getCellAttemptLog. Matched against the node's full credited chain
 * (getProblemChain's ds[]/techniques[], the same list buildCreditNodes in
 * tag_mastery.js fans mastery credit out to), NOT just the problem's single
 * primary_ds/primary_technique pair -- a compound problem (e.g. Add Two
 * Numbers, linked list::[simulation, math]) credits "math" mastery even
 * though its cell is linked list::simulation, so its log must include that
 * attempt too or the node's gate numbers and its attempt list silently
 * disagree about what was "attempted." Also carries a `pairedWith` field,
 * the OTHER axis of the problem's primary pair ("none" for a direct-use
 * problem, e.g. an array::none attempt when querying DS "array") -- backs
 * the direct-only toggle in CellAttemptLog.jsx. Backs the grid's
 * row/column-header selection: clicking "array" (a DS) or "two pointers" (a
 * technique) shows every attempt credited to that node regardless of which
 * cell it fell into.
 * @param {string} nodeId
 * @param {"ds"|"technique"} nodeType
 * @returns {Promise<Array<{id, title, difficulty, success, attemptDate, pairedWith}>>}
 */
export async function getNodeAttemptLog(nodeId, nodeType) {
  const entries = await creditedAttemptsChronological();
  const chainField = nodeType === "ds" ? "ds" : "techniques";
  const pairedField = nodeType === "ds" ? "primary_technique" : "primary_ds";

  return entries
    .filter(({ attempt }) => {
      const chain = getProblemChain({ leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id });
      return !!chain && chain[chainField].includes(nodeId);
    })
    .map((entry) => toAttemptLogEntry(entry, pairedField))
    .sort((a, b) => new Date(b.attemptDate) - new Date(a.attemptDate));
}

/**
 * Bulk attempted/solved status across EVERY problem the learner has ever
 * attempted, keyed by leetcode id (string) -- `true` if solved at least
 * once, `false` if attempted but never solved. Deliberately not scoped to a
 * single cell/node (unlike getCellAttemptLog/getNodeAttemptLog above): the
 * Compound Problems list needs a cheap presence check across up to 1,250
 * problems at once, not a per-target detail log. Uses raw getAllAttempts()
 * rather than creditedAttemptsChronological()'s classification join --
 * "was this specific problem ever attempted" doesn't need a cell/node
 * lookup, just the leetcode id.
 * @returns {Promise<Object<string, boolean>>}
 */
export async function getAttemptedProblemStatus() {
  const attempts = await getAllAttempts();
  const status = {};
  for (const attempt of attempts) {
    const pid = attempt.leetcode_id ?? attempt.problem_id;
    if (pid === undefined || pid === null) continue;
    const key = String(pid);
    status[key] = !!status[key] || !!attempt.success;
  }
  return status;
}

// ---------------------------------------------------------------------------
// Road Ahead: "close this gap -> here's where you go" (Learning Path page)
// ---------------------------------------------------------------------------

const GATE_DEFS = [
  { key: "volume", unit: "attempts" },
  { key: "unique", unit: "problems" },
  { key: "accuracy", unit: "pts" },
  { key: "breadth", unit: "tags" },
];

/**
 * Every still-unmet gate on one node, each annotated with how close it is
 * (progressFraction, 0-1) and how much is left in real units -- accuracy's
 * "remaining" is expressed in percentage points since "more attempts" isn't
 * a guaranteed fix for it, unlike the 3 count-based gates.
 */
function gateGapEntries(nodeId, nodeGate) {
  if (!nodeGate) return [];
  return GATE_DEFS.filter((def) => {
    const gate = nodeGate.gates[def.key];
    return gate && gate.applicable !== false && !gate.ok;
  }).map((def) => {
    const gate = nodeGate.gates[def.key];
    const remaining = def.key === "accuracy"
      ? Math.max(0, Math.round((gate.required - gate.value) * 100))
      : Math.max(0, gate.required - gate.value);
    return {
      nodeId,
      nodeType: nodeGate.nodeType,
      gateKey: def.key,
      unit: def.unit,
      value: gate.value,
      required: gate.required,
      remaining,
      progressFraction: gate.required > 0 ? Math.min(1, gate.value / gate.required) : 0,
    };
  });
}

/** Combined unmet gates across both nodes backing a cell, closest-to-done first. */
function buildCellGaps(cellStats, nodeGates) {
  if (!cellStats) return [];
  const gaps = [
    ...gateGapEntries(cellStats.primary_ds, nodeGates[cellStats.primary_ds]),
    ...gateGapEntries(cellStats.primary_technique, nodeGates[cellStats.primary_technique]),
  ];
  return gaps.sort((a, b) => b.progressFraction - a.progressFraction);
}

/**
 * "close" once at most 2 gates remain -- named by whichever of those has the
 * largest remaining count, since that's the actual bottleneck to clear both.
 * "far" otherwise; "none" means the cell is already fully mastered but
 * hasn't moved on yet (shouldMove hasn't fired this tick).
 */
function computeImminence(gaps) {
  if (gaps.length === 0) return { level: "none", bottleneck: null };
  if (gaps.length > 2) return { level: "far", bottleneck: null };
  const bottleneck = gaps.reduce((max, g) => (g.remaining > max.remaining ? g : max), gaps[0]);
  return { level: "close", bottleneck };
}

/**
 * One hop deeper than upNextCandidates: ranks the adjacent cells of the
 * top-ranked candidate itself, so the user can see roughly where the path
 * goes after the move that's actually imminent -- never overridable this
 * deep, read-only preview only.
 */
function buildFurtherOut(topCandidateCell, isCellMastered, excludeCells, getNodeCloseness) {
  if (!topCandidateCell) return [];
  return rankAdjacentCells(topCandidateCell, isCellMastered, getNodeCloseness)
    .filter((c) => !excludeCells.has(c.cell))
    .slice(0, 2)
    .map((c) => ({ cell: c.cell }));
}

/**
 * Per active cell: which gates are still open (soonest-to-close first), how
 * imminent the next move is, and both the immediate ranked destination and a
 * read-only preview of what's likely after that. This is the Learning Path
 * page's own view -- distinct from upNextCandidates (which Settings uses for
 * the actual override picker) even though it's built from the same ranking.
 */
function buildRoadAhead(activeCells, nodeGates, isCellMastered, upNextCandidates, getNodeCloseness) {
  return activeCells.map((activeCell) => {
    const stats = getCellStats(activeCell.cell);
    const gaps = buildCellGaps(stats, nodeGates);
    const imminence = computeImminence(gaps);
    const candidateGroup = upNextCandidates.find((g) => g.fromCell === activeCell.cell);
    const top = candidateGroup?.candidates?.[0]?.cell ?? null;
    const alt = candidateGroup?.candidates?.[1]?.cell ?? null;
    const exclude = new Set([activeCell.cell, top, alt].filter(Boolean));

    return {
      fromCell: activeCell.cell,
      role: activeCell.role,
      gaps,
      imminence,
      next: { top, alt },
      furtherOut: buildFurtherOut(top, isCellMastered, exclude, getNodeCloseness),
    };
  });
}

/**
 * When there's only 1 active cell, a real forward projection of the second
 * one: which adjacent cell would actually be picked (the same selection
 * shouldPromoteConcurrency/advanceActiveCells would make -- top-ranked
 * candidate not already active), and exactly how far the primary cell's own
 * recent-window accuracy is from the real promotion trigger in
 * cellSelection.js (>= PROMOTE_ACCURACY_THRESHOLD over >=
 * MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK attempts). Returns null once a second
 * cell is already active (nothing to project -- it's real now) or if there's
 * no active cell at all.
 */
function buildProjectedSecondary(activeCells, cellProgressByCell, isCellMastered, getNodeCloseness) {
  if (activeCells.length !== 1) return null;
  const primary = activeCells[0];

  const recent = cellProgressByCell.get(primary.cell)?.recent_results ?? [];
  const attempts = recent.length;
  const successes = recent.filter(Boolean).length;
  const accuracy = attempts > 0 ? successes / attempts : 0;

  const candidates = rankAdjacentCells(primary.cell, isCellMastered, getNodeCloseness);
  const projectedCell = candidates.find((c) => c.cell !== primary.cell)?.cell ?? null;
  if (!projectedCell) return null;

  const attemptsNeeded = Math.max(0, MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK - attempts);
  const accuracyMet = attempts >= MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK && accuracy >= PROMOTE_ACCURACY_THRESHOLD;

  return {
    fromCell: primary.cell,
    projectedCell,
    attempts,
    attemptsRequired: MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK,
    attemptsNeeded,
    accuracy,
    accuracyThreshold: PROMOTE_ACCURACY_THRESHOLD,
    accuracyMet,
    readyToPromote: attemptsNeeded === 0 && accuracyMet,
  };
}

/**
 * The one function the background handler calls: active cell(s) detail,
 * ranked up-next candidates, the full annotated grid, every node's 4-gate
 * mastery breakdown, the learner's real practice-history route, the Road
 * Ahead gap-to-unlock projection, and (only while there's just 1 active
 * cell) a projection of what the second one would be.
 * @returns {Promise<{activeCells:Object[], upNextCandidates:Object[], grid:Object[], nodeGates:Object, path:Object[], roadAhead:Object[], projectedSecondary:Object|null}>}
 */
export async function getCellTraversalState() {
  const [activeCells, cellProgressRecords, masteryRecords, overrides, path] = await Promise.all([
    getActiveCells(),
    getAllCellProgress(),
    getAllTagMastery(),
    getNextCellOverrides(),
    buildCellPath(),
  ]);

  const { isCellMastered, getNodeCloseness, cellProgressByCell } = buildCellDecisionHelpers(cellProgressRecords, masteryRecords);
  const masteryByNode = buildMasteryLookup(masteryRecords);
  const activeRoleByCell = new Map(activeCells.map((c) => [c.cell, c.role]));
  const overrideByFromCell = new Map(overrides.map((o) => [o.fromCell, o]));
  const nodeGates = buildAllNodeGates(masteryByNode);
  const upNextCandidates = buildUpNextCandidates(activeCells, isCellMastered, overrideByFromCell, getNodeCloseness);

  return {
    activeCells: activeCells.map((activeCell) => buildActiveCellDetail(activeCell, cellProgressByCell, nodeGates)),
    upNextCandidates,
    grid: buildGridCells(cellProgressByCell, activeRoleByCell, isCellMastered),
    nodeGates,
    path,
    roadAhead: buildRoadAhead(activeCells, nodeGates, isCellMastered, upNextCandidates, getNodeCloseness),
    projectedSecondary: buildProjectedSecondary(activeCells, cellProgressByCell, isCellMastered, getNodeCloseness),
  };
}

/**
 * Corrects any active cell that has zero real attempts of its own by
 * re-ranking with CURRENT mastery data (cellSelection.js's
 * realignActiveCells -- see that function's docstring for the full
 * rationale/heuristic). Safe to call any time: never touches an active cell
 * with real progress, and persists only when something actually changed.
 * Wired into the "Recalculate Mastery" action (dashboardHandlers.js) so a
 * mastery recompute and an active-cell correctness check happen together --
 * a ranking change (or a mastery recompute that changes the underlying
 * gate numbers) can leave a just-landed-on, never-practiced cell pointing
 * somewhere the algorithm wouldn't currently pick.
 * @returns {Promise<Array<{cell, role, activated_at}>>} the (possibly corrected) active-cell pointer
 */
export async function realignActiveCellPointer() {
  const [activeCells, cellProgressRecords, masteryRecords, cellPath] = await Promise.all([
    getActiveCells(),
    getAllCellProgress(),
    getAllTagMastery(),
    buildCellPath(),
  ]);

  const { isCellMastered, getNodeCloseness, cellProgressByCell } = buildCellDecisionHelpers(cellProgressRecords, masteryRecords);
  const next = realignActiveCells(activeCells, cellPath, isCellMastered, getNodeCloseness, cellProgressByCell);

  if (JSON.stringify(next) !== JSON.stringify(activeCells)) {
    await setActiveCells(next);
  }

  return next;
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
  realignActiveCellPointer,
  setNextCellOverride,
  clearNextCellOverride: clearNextCellOverrideRecord,
  getCellAttemptLog,
  getNodeAttemptLog,
  getAttemptedProblemStatus,
};
