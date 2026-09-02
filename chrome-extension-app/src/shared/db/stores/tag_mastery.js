import { dbHelper } from "../index.js";
import { MASTERY_WINDOW_SIZE } from "../../utils/leitner/Utils.js";
import { evaluateMasteryGates } from "./tagMasteryGateHelpers.js";
import {
  getProblemClassification,
  getProblemChain,
  isCreditable,
  getNodeConfig,
  getAllNodeIds,
  isDsNode
} from "../../constants/masteryNodes.js";
import {
  initializeCellProgress,
  getCellProgressRecord,
  saveCellProgressRecord,
  updateCellProgressForAttempt,
  evaluateDifficultyStep,
  calculateCellProgress
} from "./cell_progress.js";
import { getCellProblemCounts } from "../../constants/cellStats.js";
import { StorageService } from "../../services/storage/storageService.js";

const openDB = () => dbHelper.openDB();

const normalizeTag = (tag) => tag.trim().toLowerCase();



async function writeMasteryToDatabase(tagMasteryStore, record) {
  await new Promise((resolve, reject) => {
    const request = tagMasteryStore.put(record);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}

// Incremental node mastery update for a single attempt.
// Credits exactly the problem's primary_ds node and primary_technique node
// (not every LC tag) — see docs/traversal-algorithm-spec.md.
export async function updateTagMasteryForAttempt(problem, attempt) {
  try {
    const db = await openDB();
    const { nodes, isSuccess, attemptDate, cell, primaryDs, primaryTechnique } = prepareAttemptData(problem, attempt);

    if (nodes.length === 0) {
      console.warn(`⚠️ Problem "${problem.title}" is unclassified or has no DS×Technique cell, skipping mastery credit`);
      return;
    }

    // Fetched before the transaction opens — avoid awaiting async work inside
    // a live IndexedDB transaction. settings.maxDifficulty is a hard ceiling on cell difficulty
    // step-ups (docs/traversal-algorithm-spec.md §5) — never bypassed by the
    // adaptive stepping logic, same relationship the whole-session adaptive
    // cap already has with it (applyUserDifficultyCeiling, sessions.js).
    const settings = await StorageService.getSettings();
    const context = { problem, isSuccess, attemptDate, cell, primaryDs, primaryTechnique, maxDifficulty: settings?.maxDifficulty };
    await updateTagMasteryRecords(db, nodes, context);

    console.log("✅ Node mastery updated for attempt");
  } catch (error) {
    console.error("❌ Error updating node mastery for attempt:", error);
    throw error;
  }
}

// Fans a problem's full solved-approach chain (ds[], techniques[], already
// filtered to real registered nodes -- see getProblemChain) out into one
// credit descriptor per distinct node touched. A chain of N ds + M techniques
// credits N+M nodes, not just the cell's single primary pair -- e.g. Add Two
// Numbers (linked list::[simulation, math]) credits linked list, simulation,
// AND math. `touched` carries the FULL opposite-axis list so breadth counts
// every technique/ds the chain actually exercised, not just one counterpart.
// For the ordinary single-ds/single-technique case (the majority of
// problems) this is behaviorally identical to crediting just the pair.
function buildCreditNodes(chain) {
  const nodes = [];
  for (const id of chain.ds) {
    nodes.push({ id, node_type: "ds", touched: chain.techniques });
  }
  for (const id of chain.techniques) {
    nodes.push({ id, node_type: "technique", touched: chain.ds });
  }
  return nodes;
}

function prepareAttemptData(problem, attempt) {
  const isSuccess = attempt.success;
  const attemptDate = new Date().toISOString();
  const classification = getProblemClassification(problem);

  if (!isCreditable(classification)) {
    return { nodes: [], isSuccess, attemptDate };
  }

  const chain = getProblemChain(problem) || { ds: [], techniques: [] };
  const nodes = buildCreditNodes(chain);

  console.log(`🧠 Updating node mastery for attempt on problem "${problem.title}":`, {
    cell: classification.cell,
    nodes: nodes.map(n => n.id),
    success: isSuccess,
    problemId: problem.leetcode_id || problem.id
  });

  return {
    nodes,
    isSuccess,
    attemptDate,
    cell: classification.cell,
    primaryDs: classification.primary_ds,
    primaryTechnique: classification.primary_technique
  };
}

async function updateTagMasteryRecords(db, nodes, context) {
  // Now start the transaction and do all updates synchronously. cell_progress
  // is included in the SAME transaction as the DS/technique node writes below —
  // one attempt updates its cell record and both parent nodes atomically, per
  // docs/traversal-algorithm-spec.md §1 (a partial failure must not leave the
  // cell's record out of sync with the nodes that aggregate it).
  const transaction = db.transaction(["tag_mastery", "cell_progress"], "readwrite");
  const tagMasteryStore = transaction.objectStore("tag_mastery");
  const cellProgressStore = transaction.objectStore("cell_progress");

  for (const node of nodes) {
    const currentRecord = await getMasteryRecord(tagMasteryStore, node.id);
    const masteryData = initializeMasteryData(currentRecord, node);

    updateMasteryCounters(masteryData, node, context.problem, context.isSuccess, context.attemptDate);
    const masteryRatio = calculateMasteryRatio(masteryData, getMasteryWindowSize(node.id));
    const masteryRequirements = getMasteryRequirements(node.id);
    const breadthCount = new Set(masteryData[touchedField(node.node_type)]).size;
    const gates = updateMasteryStatus(masteryData, masteryRatio, {
      requirements: masteryRequirements,
      attemptDate: context.attemptDate,
      breadthCount
    });
    logMasteryUpdate(node.id, masteryData, masteryRatio, gates);

    await saveMasteryRecord(tagMasteryStore, masteryData);
  }

  await updateCellProgressForContext(cellProgressStore, context);

  // Wait for transaction to complete before returning
  await new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(new Error('Transaction aborted'));
  });
}

async function updateCellProgressForContext(cellProgressStore, context) {
  const existing = await getCellProgressRecord(cellProgressStore, context.cell);
  // A brand-new cell must start at the lowest difficulty it actually has
  // problems for, not a hardcoded "easy" — some cells (e.g. array::monotonic
  // queue) have zero Easy/Medium problems. getCellProblemCounts is a pure
  // in-memory lookup (pattern_stats.json is already fully bundled), so this
  // costs nothing extra per attempt.
  const problemCounts = getCellProblemCounts(context.cell);
  const cellProgress = existing || initializeCellProgress(
    context.cell,
    context.primaryDs,
    context.primaryTechnique,
    problemCounts
  );

  const problemId = context.problem.leetcode_id || context.problem.id || context.problem.problem_id;
  updateCellProgressForAttempt(cellProgress, problemId, context.isSuccess, context.attemptDate);
  evaluateDifficultyStep(cellProgress, context.isSuccess, problemCounts, context.maxDifficulty);

  await saveCellProgressRecord(cellProgressStore, cellProgress);
}

// A DS node's breadth is measured by distinct techniques touched, and vice versa.
export function touchedField(nodeType) {
  return nodeType === "ds" ? "techniques_touched" : "ds_touched";
}

function getMasteryRecord(tagMasteryStore, tag) {
  return new Promise((resolve, reject) => {
    const request = tagMasteryStore.get(tag);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function initializeMasteryData(currentRecord, node) {
  const masteryData = currentRecord || {
    tag: node.id,
    total_attempts: 0,
    successful_attempts: 0,
    attempted_problem_ids: [],
    decay_score: 1,
    mastered: false,
    strength: 0,
    mastery_date: null,
    last_practiced: null
  };

  // Defensive backfill: a record predating the node-mastery migration (or a
  // record touched for the first time) may be missing these fields.
  if (masteryData.node_type === undefined) masteryData.node_type = node.node_type;
  const field = touchedField(node.node_type);
  if (!Array.isArray(masteryData[field])) masteryData[field] = [];

  return masteryData;
}

function updateMasteryCounters(masteryData, node, problem, isSuccess, attemptDate) {
  masteryData.total_attempts += 1;
  if (isSuccess) {
    masteryData.successful_attempts += 1;
  }
  masteryData.last_practiced = attemptDate;

  if (!Array.isArray(masteryData.recent_results)) {
    masteryData.recent_results = [];
  }
  masteryData.recent_results.push(isSuccess);
  // Per-node window, not the flat 20 -- see getMasteryWindowSize. A record
  // written before that change carries up to 20 entries; the first attempt
  // after it trims down to the node's real window in one step.
  const windowSize = getMasteryWindowSize(node.id);
  if (masteryData.recent_results.length > windowSize) {
    masteryData.recent_results = masteryData.recent_results.slice(-windowSize);
  }

  masteryData.attempted_problem_ids = masteryData.attempted_problem_ids || [];
  // Leetcode-id-space first so incremental uniques share the same id space as
  // the attempt-history backfill (which only has leetcode ids to join on).
  const problemId = problem.leetcode_id || problem.id || problem.problem_id;
  if (problemId && !masteryData.attempted_problem_ids.includes(problemId)) {
    masteryData.attempted_problem_ids.push(problemId);
  }

  const field = touchedField(node.node_type);
  if (!Array.isArray(masteryData[field])) masteryData[field] = [];
  for (const touchedId of node.touched) {
    if (!masteryData[field].includes(touchedId)) {
      masteryData[field].push(touchedId);
    }
  }
}

/**
 * Per-attempt-of-age decay used to weight recent_results, derived from the
 * node's own window so the two stay in step: a W-wide window decays at
 * 1 - 1/W, giving an effective sample of roughly 0.63W (the newest attempt
 * weighs 1, the one W-1 attempts ago weighs about 0.37).
 */
function decayForWindow(windowSize) {
  return 1 - 1 / windowSize;
}

/**
 * Recency-weighted success ratio over recent_results, falling back to the
 * cumulative rate only for records with no ring buffer at all (pre-migration,
 * backfilled-but-never-practiced).
 *
 * **Why weighted rather than a flat count** (decided 2026-08-12). A flat
 * successes/length ignores ORDER, and eviction from the buffer is positional,
 * so a success that displaces an older success moves the ratio by exactly
 * zero. Observed on a real record: hash table sat at 12/20 with its four
 * oldest entries all successes, so the next four successes were each going to
 * report an unchanged 60% before the number finally jumped. Weighting fixes
 * that without introducing bias -- every attempt stays in the denominator,
 * they just count by age.
 *
 * Two alternatives were rejected, both unsound rather than merely worse:
 * evicting failures preferentially ratchets (a strict 50/50 performer
 * converges toward 100%, since each success deletes evidence of a past
 * failure), and decaying by elapsed TIME leaves the ratio invariant, because
 * scaling successes and failures by the same factor cancels in S/T -- it
 * shrinks the sample without changing the answer.
 *
 * The property this buys is provable, not incidental: after a success the
 * ratio becomes (1 + dS)/(1 + dT) against the old S/T, which is strictly
 * larger whenever T > S. So a success always raises the number unless it is
 * already 1, and a failure always lowers it unless it is already 0.
 *
 * `windowSize` is optional. It both truncates the buffer (so a record still
 * carrying a longer pre-per-node-window buffer is judged over the node's real
 * window immediately, instead of waiting for its next attempt to trim it) and
 * sets the decay scale. Callers with no node context fall back to the global
 * MASTERY_WINDOW_SIZE, so the weighting never depends on how full the buffer
 * happens to be.
 * @param {Object} masteryData
 * @param {number|null} [windowSize]
 * @returns {number}
 */
export function calculateMasteryRatio(masteryData, windowSize = null) {
  const stored = Array.isArray(masteryData.recent_results) ? masteryData.recent_results : [];
  const results = windowSize ? stored.slice(-windowSize) : stored;

  if (results.length === 0) {
    return masteryData.total_attempts > 0
      ? masteryData.successful_attempts / masteryData.total_attempts
      : 0;
  }

  const decay = decayForWindow(windowSize ?? MASTERY_WINDOW_SIZE);
  let weightedSuccesses = 0;
  let totalWeight = 0;

  for (let i = 0; i < results.length; i++) {
    const attemptsAgo = results.length - 1 - i;
    const weight = Math.pow(decay, attemptsAgo);
    totalWeight += weight;
    if (results[i]) weightedSuccesses += weight;
  }

  return weightedSuccesses / totalWeight;
}

// Node-level volume-floor scaling (decided 2026-07-21, replacing node_mastery.json's
// baked-in sqrt(total/10) numbers -- see calculateNodeMinimumAttempts below).
const NODE_VOLUME_SCALING_MULTIPLIER = 3;
const NODE_VOLUME_FLOOR = 6;
const NODE_VOLUME_CEILING = 50;

/**
 * Shortest accuracy window any node may use (getMasteryWindowSize clamps to
 * [this, MASTERY_WINDOW_SIZE]).
 *
 * A window can't hold fractional attempts, so passing an accuracy threshold
 * really means clearing ceil(threshold x window) / window -- an effective bar
 * that inflates as the window shrinks. At 20 an 0.85 node needs 17/20, exactly
 * 85%. At 10 it needs 9/10, or 90%. At 6 it needs 6/6: a perfect record, 15
 * points above its own stated threshold. Scaling the window to node size was
 * meant to make failures age out proportionally, NOT to quietly raise the bar
 * for small nodes, so the window floors at 10 -- enough that every node
 * tolerates at least one failure for any threshold up to 0.9 (the highest in
 * node_mastery.json is 0.85).
 *
 * Some inflation survives the floor and isn't monotonic in window size: the
 * worst case across the real 42 nodes is width 12 at 0.85, needing 11/12 =
 * 91.7% (+6.7 points), slightly worse than width 10's 9/10. Quantization is
 * inherent to any finite window -- it exists at 20 too -- and the floor bounds
 * the degenerate end rather than eliminating it.
 */
const MASTERY_WINDOW_FLOOR = 10;

/**
 * How many total attempts, aggregated across every cell a DS/technique node
 * spans, count as a genuinely meaningful volume floor for that node's own
 * mastery gate. Same general shape as node_mastery.json's precomputed
 * numbers (2 attempts per populated difficulty tier + sublinear
 * sqrt(total/10) scaling, floor/ceiling clamped) but with the scaling term
 * multiplied up 3x and the ceiling raised from 30 to 50.
 *
 * Why: the original (multiplier=1) formula was checked against real usage
 * and found to go essentially silent almost immediately for big hub nodes --
 * "array" (1392 aggregate problems) computed to 18, which a genuinely
 * active learner clears by roughly their 20th attempt, leaving ~70+ more
 * real attempts (many users end up well past 90) where the volume/unique
 * gates are already satisfied and contribute nothing further; accuracy
 * ends up doing 100% of the real gatekeeping from that point on. The
 * multiplier is a deliberate tuning choice (not a "correction" to some
 * known-right original number -- there isn't one), picked to make volume a
 * more durable, meaningfully-differentiated checkpoint between small and
 * large nodes without pushing toward a flat-percentage-of-pool scheme
 * (e.g. 25% of array's 1392 would be ~348 attempts -- reintroducing the
 * "excessive attempts for a huge topic" problem the sqrt shape exists to
 * avoid in the first place). Still purely sublinear, still floor/ceiling
 * clamped, same philosophy as before, just recalibrated.
 *
 * Computed live from problemCounts rather than reading node_mastery.json's
 * own (now-superseded) minAttemptsRequired/minUniqueRequired fields -- no
 * data regeneration needed, and no dependency on generate_node_mastery.py,
 * which isn't checked into this repo. getNodeConfig(nodeId).minAttemptsRequired
 * itself is left untouched/unread from here on for any REAL node (still the
 * old formula's output, now vestigial) -- except where cellSelection.js's
 * isCellOverdwelled still reads it directly for a DIFFERENT, cell-scoped
 * question that has its own separate, not-yet-implemented redesign pending.
 *
 * getMasteryRequirements below only calls this when problemCounts is
 * actually present. Every real bundled node config has one; synthetic
 * test configs built without it (e.g. tag_mastery.real.test.js's
 * makeNodeConfig helper, which injects tiny explicit thresholds like 1-4 to
 * test gate-crossing logic without simulating dozens of attempts) fall back
 * to their own explicit minAttemptsRequired/minUniqueRequired fields
 * unchanged -- deliberate, not an oversight: this formula's floor (6) can
 * never go low enough to replace what those tests need to inject directly.
 * @param {{easy?:number, medium?:number, hard?:number}} problemCounts
 * @returns {number}
 */
export function calculateNodeMinimumAttempts(problemCounts) {
  const { easy = 0, medium = 0, hard = 0 } = problemCounts || {};
  const total = countPoolProblems(problemCounts);
  const tiers = (easy > 0 ? 1 : 0) + (medium > 0 ? 1 : 0) + (hard > 0 ? 1 : 0);
  const baseCoverage = tiers * 2;
  const scalingFactor = Math.ceil(NODE_VOLUME_SCALING_MULTIPLIER * Math.sqrt(total / 10));
  return Math.min(NODE_VOLUME_CEILING, Math.max(NODE_VOLUME_FLOOR, baseCoverage + scalingFactor));
}

/** Total problems available to a node across every difficulty tier -- the hard ceiling on how many DISTINCT problems it can ever credit. */
function countPoolProblems(problemCounts) {
  const { easy = 0, medium = 0, hard = 0 } = problemCounts || {};
  return easy + medium + hard;
}

/**
 * How many of a node's most recent attempts the accuracy gate is judged over.
 *
 * MASTERY_WINDOW_SIZE (20) is a global constant, but node pools span 2 to 1392
 * problems, and eviction from the window is positional -- a result leaves only
 * after 20 MORE attempts on that node, whatever their outcome. On a hub node
 * like array (volume requirement 42) that's a genuine recent-form measure: the
 * window turns over twice before mastery is even reachable. On a 2-problem node
 * like memoization it means re-solving the same two problems ten times each
 * before a single early failure stops counting -- effectively permanent.
 *
 * Scaling the window to the node's own volume requirement makes a failure age
 * out in proportion to how much practice the node can actually support, bounded
 * below by MASTERY_WINDOW_FLOOR so a short window can't inflate the effective
 * accuracy bar (see that constant). Big nodes are unaffected -- anything with a
 * volume requirement of 20+ still uses the full 20.
 *
 * Nodes with no problemCounts (synthetic test configs, unregistered ids) keep
 * the flat 20 -- same convention getMasteryRequirements uses for the volume and
 * unique gates, and for the same reason: without a real pool there's nothing to
 * scale against.
 * @param {string} nodeId
 * @returns {number}
 */
export function getMasteryWindowSize(nodeId) {
  const config = getNodeConfig(nodeId);
  if (!config?.problemCounts) return MASTERY_WINDOW_SIZE;

  const volumeRequirement = calculateNodeMinimumAttempts(config.problemCounts);
  return Math.min(MASTERY_WINDOW_SIZE, Math.max(MASTERY_WINDOW_FLOOR, volumeRequirement));
}

/**
 * A node's breadth requirement, clamped to the partner nodes that actually
 * exist on its opposite axis.
 *
 * node_mastery.json bakes breadthGate.minRequired at generation time --
 * max(2, ceil(0.25 * availableTechniques)) for ds nodes, min(2, availableDs)
 * for technique nodes (see its generatedFrom.notes). The ds formula's floor of
 * 2 can overshoot the node's own availableTechniques: "doubly-linked list" is
 * generated with availableTechniques 1 but minRequired 2, which is an
 * unsatisfiable gate -- the node can never be mastered no matter how it is
 * practiced, and computeMasteryCloseness pins it at 0.875 forever, skewing the
 * mastery-closeness ranking that drives cell selection. Clamping at read time
 * fixes it without regenerating the bundled data (generate_node_mastery.py
 * isn't checked into this repo, same constraint calculateNodeMinimumAttempts
 * works around).
 *
 * Clamping all the way to 0 for a node with no partners at all is deliberate:
 * evaluateMasteryGates then passes breadth trivially and
 * computeMasteryCloseness's progressFraction returns 1 for a 0 requirement --
 * a gate with nothing left to measure stops counting against the node, rather
 * than holding it at an impossible bar.
 *
 * A gate carrying no available* count (synthetic test configs) is passed
 * through unclamped -- there's nothing to clamp against, and those configs
 * inject their thresholds deliberately.
 * @param {{minRequired?:number, availableTechniques?:number, availableDs?:number}|undefined} breadthGate
 * @returns {number|null} null when the node has no breadth gate at all
 */
function resolveBreadthRequirement(breadthGate) {
  const minRequired = breadthGate?.minRequired;
  if (minRequired == null) return null;

  const available = breadthGate.availableTechniques ?? breadthGate.availableDs;
  return available == null ? minRequired : Math.min(minRequired, available);
}

export function getMasteryRequirements(nodeId) {
  const config = getNodeConfig(nodeId);
  const masteryThreshold = config?.masteryThreshold ?? 0.80;
  const minAttemptsRequired = config?.problemCounts
    ? calculateNodeMinimumAttempts(config.problemCounts)
    : (config?.minAttemptsRequired ?? 6);
  // Clamped to the node's own pool for the same reason breadth is clamped to
  // its available partners: ceil(minAttempts * 0.7) is 5 for every
  // floor-anchored node, but doubly-linked list, memoization and monotonic
  // queue have only 2 problems each -- an unclamped unique gate demands more
  // distinct problems than exist and can never pass, no matter how the node is
  // practiced. Only the real-node branch clamps; synthetic configs keep the
  // explicit minUniqueRequired they injected.
  const minUniqueRequired = config?.problemCounts
    ? Math.min(Math.ceil(minAttemptsRequired * 0.7), countPoolProblems(config.problemCounts))
    : (config?.minUniqueRequired ?? Math.ceil(minAttemptsRequired * 0.7));
  const breadthMinRequired = resolveBreadthRequirement(config?.breadthGate);

  return { masteryThreshold, minAttemptsRequired, minUniqueRequired, breadthMinRequired };
}

/**
 * Pulls the 4 raw mastery-gate inputs (requirements + totalAttempts/
 * uniqueProblems/masteryRatio/breadthCount) for one node out of its
 * tag_mastery record. Shared by every evaluateMasteryGates/
 * computeMasteryCloseness caller (cellTraversalService.js's
 * buildNodeGateEntry for the grid's gate display, cellSelection.js's
 * mastery-closeness ranking tiebreak for cell selection) so the
 * masteryRecord -> raw-gate-input extraction can't drift between them --
 * same reasoning as evaluateMasteryGates itself living in one shared place.
 * @param {string} nodeId
 * @param {Object|null} masteryRecord - tag_mastery record for this node, or null if never attempted
 * @returns {{requirements:Object, totalAttempts:number, uniqueProblems:number, masteryRatio:number, breadthCount:number}}
 */
export function extractNodeMasteryInputs(nodeId, masteryRecord) {
  const nodeConfig = getNodeConfig(nodeId);
  const requirements = getMasteryRequirements(nodeId);
  const totalAttempts = masteryRecord?.total_attempts ?? 0;
  const uniqueProblems = new Set(masteryRecord?.attempted_problem_ids || []).size;
  const masteryRatio = masteryRecord ? calculateMasteryRatio(masteryRecord, getMasteryWindowSize(nodeId)) : 0;
  const breadthCount = masteryRecord && nodeConfig
    ? new Set(masteryRecord[touchedField(nodeConfig.node_type)] || []).size
    : 0;

  return { requirements, totalAttempts, uniqueProblems, masteryRatio, breadthCount };
}

function updateMasteryStatus(masteryData, masteryRatio, { requirements, attemptDate, breadthCount }) {
  const uniqueProblems = new Set(masteryData.attempted_problem_ids).size;
  const wasAlreadyMastered = masteryData.mastered;

  const gates = evaluateMasteryGates({
    totalAttempts: masteryData.total_attempts,
    uniqueProblems,
    masteryRatio,
    requirements,
    wasAlreadyMastered,
    breadthCount
  });

  masteryData.mastered = gates.mastered;
  if (masteryData.mastered && !wasAlreadyMastered) {
    masteryData.mastery_date = attemptDate;
  }
  masteryData.strength = Math.round(masteryRatio * 100);

  return gates;
}

function logMasteryUpdate(tag, masteryData, masteryRatio, gates) {
  const uniqueProblems = new Set(masteryData.attempted_problem_ids).size;
  const cumulativeRate = masteryData.total_attempts > 0
    ? masteryData.successful_attempts / masteryData.total_attempts : 0;
  const touched = masteryData.techniques_touched || masteryData.ds_touched;

  console.log(`🧠 Updated mastery for "${tag}":`, {
    totalAttempts: masteryData.total_attempts,
    successfulAttempts: masteryData.successful_attempts,
    uniqueProblems,
    windowedAccuracy: `${(masteryRatio * 100).toFixed(1)}% (last ${masteryData.recent_results?.length || 0})`,
    cumulativeAccuracy: `${(cumulativeRate * 100).toFixed(1)}%`,
    mastered: masteryData.mastered,
    gates: {
      volume: `${gates.volumeOK ? '✅' : '❌'} ${masteryData.total_attempts}`,
      unique: `${gates.uniqueOK ? '✅' : '❌'} ${uniqueProblems}`,
      accuracy: `${gates.accuracyOK ? '✅' : '❌'} ${(masteryRatio * 100).toFixed(1)}%`,
      breadth: `${gates.breadthOK ? '✅' : '❌'} ${touched ? touched.length : 'n/a'}`
    }
  });
}

function saveMasteryRecord(tagMasteryStore, masteryData) {
  return new Promise((resolve, reject) => {
    const request = tagMasteryStore.put(masteryData);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

// Full recompute of node mastery from attempt history. Rebuilds every one of
// the 40 DS/technique nodes (writing zeros for untouched ones) and prunes any
// record outside that universe -- legacy flat-tag records, pre-migration
// cruft. Attempts remain the source of truth and can always be replayed, so
// nothing is lost by pruning. Used both as a user-triggered "Recalculate
// Mastery" action and as the one-time migration backfill (see onboarding).
export async function calculateTagMastery() {
  try {
    const db = await openDB();
    const nodeStats = await buildNodeStatsFromAttempts(db);
    const context = await prepareRecomputeContext(db);
    await writeRecomputedNodeMastery(db, nodeStats, context);
    console.log("✅ Node mastery calculation complete.");
  } catch (error) {
    console.error("❌ Error calculating node mastery:", error);
  }

  // Cell-level progress (current_difficulty, per-cell recent_results, etc.)
  // is rebuilt in the same pass, from the same attempt history, replayed
  // through the same incremental functions used live — see
  // cell_progress.js's calculateCellProgress and
  // docs/traversal-algorithm-spec.md. Kept as its own try/catch: a failure
  // in one recompute must not prevent the other from completing.
  try {
    const settings = await StorageService.getSettings();
    await calculateCellProgress(settings?.maxDifficulty);
  } catch (error) {
    console.error("❌ Error calculating cell progress:", error);
  }
}

async function prepareRecomputeContext(db) {
  const allNodeIds = getAllNodeIds();

  // Read existing mastery for demotion hysteresis and pruning
  const existingMastery = await new Promise((resolve, reject) => {
    const tx = db.transaction("tag_mastery", "readonly");
    const store = tx.objectStore("tag_mastery");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const existingMasteryMap = new Map(existingMastery.map(m => [m.tag, m]));

  return { allNodeIds, existingMastery, existingMasteryMap };
}

async function writeRecomputedNodeMastery(db, nodeStats, context) {
  const { allNodeIds, existingMastery, existingMasteryMap } = context;
  const nodeIdSet = new Set(allNodeIds);
  const transaction = db.transaction(["tag_mastery"], "readwrite");
  const tagMasteryStore = transaction.objectStore("tag_mastery");

  for (const record of existingMastery) {
    if (!nodeIdSet.has(record.tag)) {
      tagMasteryStore.delete(record.tag);
    }
  }

  for (const nodeId of allNodeIds) {
    const stats = nodeStats.get(nodeId) || emptyNodeStats(nodeId);
    const record = buildRecomputedRecord(nodeId, stats, {
      existingRecord: existingMasteryMap.get(nodeId)
    });
    await writeMasteryToDatabase(tagMasteryStore, record);
  }

  await new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(new Error('Transaction aborted'));
  });
}

function emptyNodeStats(nodeId) {
  return {
    node_type: isDsNode(nodeId) ? "ds" : "technique",
    total_attempts: 0,
    successful_attempts: 0,
    attempted_problem_ids: [],
    recent_results: [],
    last_practiced: null,
    touched: new Set(),
    window_size: getMasteryWindowSize(nodeId)
  };
}

function buildRecomputedRecord(nodeId, stats, { existingRecord }) {
  const daysSinceLast = stats.last_practiced
    ? (Date.now() - new Date(stats.last_practiced)) / (1000 * 60 * 60 * 24)
    : 0;

  const cumulativeRatio = stats.total_attempts > 0
    ? stats.successful_attempts / stats.total_attempts : 0;

  // Same weighting/fallback as the live path -- stats carries the same
  // recent_results/total_attempts/successful_attempts fields calculateMasteryRatio
  // reads, so the recompute can't drift from the incremental calculation (this
  // used to be a hand-inlined flat count, which is exactly how it would have).
  const masteryRatio = calculateMasteryRatio(stats, stats.window_size);

  const decayScore = stats.total_attempts > 0
    ? (1 - cumulativeRatio) * daysSinceLast : 1;

  const requirements = getMasteryRequirements(nodeId);
  const uniqueProblems = stats.attempted_problem_ids.length;
  const breadthCount = stats.touched.size;

  // Only trust a prior mastered flag as demotion-hysteresis grace if it was
  // itself computed under the node-mastery model -- inflated pre-migration
  // flat-tag records must not grant a grace period they never earned.
  const wasAlreadyMastered = existingRecord?.node_type !== undefined && existingRecord?.mastered === true;

  const gates = evaluateMasteryGates({
    totalAttempts: stats.total_attempts,
    uniqueProblems,
    masteryRatio,
    requirements,
    wasAlreadyMastered,
    breadthCount
  });

  const strength = Math.round(masteryRatio * 100);
  const masteryDate = gates.mastered
    ? (wasAlreadyMastered ? existingRecord?.mastery_date : new Date().toISOString())
    : null;

  console.log(`🧠 Writing mastery for "${nodeId}":`, {
    totalAttempts: stats.total_attempts,
    successfulAttempts: stats.successful_attempts,
    uniqueProblems,
    breadthCount,
    mastered: gates.mastered,
    windowedAccuracy: `${(masteryRatio * 100).toFixed(1)}% (last ${stats.recent_results.length})`,
    cumulativeAccuracy: `${(cumulativeRatio * 100).toFixed(1)}%`
  });

  return {
    tag: nodeId,
    node_type: stats.node_type,
    [touchedField(stats.node_type)]: Array.from(stats.touched),
    total_attempts: stats.total_attempts,
    successful_attempts: stats.successful_attempts,
    attempted_problem_ids: stats.attempted_problem_ids,
    decay_score: decayScore,
    mastered: gates.mastered,
    strength,
    mastery_date: masteryDate,
    last_practiced: stats.last_practiced,
    recent_results: stats.recent_results
  };
}

async function buildNodeStatsFromAttempts(db) {
  const allAttempts = await new Promise((resolve, reject) => {
    const tx = db.transaction("attempts", "readonly");
    const store = tx.objectStore("attempts");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const sortedAttempts = allAttempts
    .filter(a => a.attempt_date)
    .sort((a, b) => new Date(a.attempt_date) - new Date(b.attempt_date));

  const nodeStats = new Map();
  for (const attempt of sortedAttempts) {
    const classification = getProblemClassification({
      leetcode_id: attempt.leetcode_id,
      problem_id: attempt.problem_id
    });
    if (!isCreditable(classification)) continue;

    const pid = attempt.leetcode_id || attempt.problem_id;
    const attemptDate = attempt.attempt_date instanceof Date
      ? attempt.attempt_date.toISOString()
      : attempt.attempt_date;

    const chain = getProblemChain({
      leetcode_id: attempt.leetcode_id,
      problem_id: attempt.problem_id
    }) || { ds: [], techniques: [] };
    const nodes = buildCreditNodes(chain);

    for (const node of nodes) {
      accumulateNodeStat(nodeStats, node, attempt, pid, attemptDate);
    }
  }

  return nodeStats;
}

function accumulateNodeStat(nodeStats, node, attempt, pid, attemptDate) {
  if (!nodeStats.has(node.id)) {
    nodeStats.set(node.id, {
      node_type: node.node_type,
      total_attempts: 0,
      successful_attempts: 0,
      attempted_problem_ids: [],
      recent_results: [],
      last_practiced: null,
      touched: new Set(),
      // Resolved once per node rather than per attempt -- a full recompute
      // replays every attempt in the store, and the window can't change
      // mid-replay. Never written to the record; buildRecomputedRecord picks
      // its fields explicitly.
      window_size: getMasteryWindowSize(node.id)
    });
  }
  const entry = nodeStats.get(node.id);
  entry.total_attempts += 1;
  if (attempt.success) entry.successful_attempts += 1;

  if (pid !== undefined && pid !== null && !entry.attempted_problem_ids.includes(pid)) {
    entry.attempted_problem_ids.push(pid);
  }

  entry.recent_results.push(!!attempt.success);
  if (entry.recent_results.length > entry.window_size) {
    entry.recent_results = entry.recent_results.slice(-entry.window_size);
  }

  for (const touchedId of node.touched) {
    entry.touched.add(touchedId);
  }

  if (!entry.last_practiced || attemptDate > entry.last_practiced) {
    entry.last_practiced = attemptDate;
  }
}

export async function getTagMastery() {
  const TIMEOUT_MS = 10000; // 10 second timeout for database operations
  
  const dbOperation = async () => {
    const db = await openDB();
    const tx = db.transaction("tag_mastery", "readonly");
    const store = tx.objectStore("tag_mastery");
    const request = store.getAll();
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  };
  
  // Add timeout protection
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error(`getTagMastery timed out after ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
  });
  
  try {
    return await Promise.race([dbOperation(), timeoutPromise]);
  } catch (error) {
    console.error("❌ getTagMastery failed:", error);
    // Return empty array as fallback to prevent total failure
    return [];
  }
}

export async function getAllTagMastery() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["tag_mastery"], "readonly");
    const store = tx.objectStore("tag_mastery");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function upsertTagMastery(tagMasteryObj) {
  const db = await openDB();
  const tx = db.transaction("tag_mastery", "readwrite");
  const store = tx.objectStore("tag_mastery");
  const normalizedObj = { ...tagMasteryObj, tag: normalizeTag(tagMasteryObj.tag) };
  store.put(normalizedObj);
  return tx.complete;
}
