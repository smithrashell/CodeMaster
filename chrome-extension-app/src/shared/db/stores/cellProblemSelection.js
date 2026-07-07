import { getActiveCells } from "./cellSelection.js";
import { getCellProgress, DIFFICULTY_ORDER, availableDifficulties, normalizeMaxDifficulty } from "./cell_progress.js";
import { getCellProblemCounts } from "../../constants/cellStats.js";
import logger from "../../utils/logging/logger.js";

/**
 * cellProblemSelection — translates the cell-selection engine's decisions
 * (cellSelection.js: which cell(s) are active) into real, servable
 * standard_problems records. This is the missing link between "you should
 * be working on array::two pointers at Medium" and an actual LeetCode
 * problem to hand the user.
 *
 * Deliberately returns fewer than requested (even zero) when a cell's real
 * problem pool can't cover it, rather than reaching outside the active
 * cells — callers are expected to fill any remaining gap via the existing
 * tag/ladder pipeline (docs/traversal-algorithm-spec.md; problems.js's
 * fetchAdditionalProblems does exactly this).
 */

// Mirrors the primary/expansion split already used for tag-based selection
// (problemSelectionHelpers.js's selectPrimaryAndExpansionProblems: ceil(0.6)).
const PRIMARY_CELL_SHARE = 0.6;

/**
 * Selects real, unattempted standard_problems from the currently active
 * cell(s).
 * @param {number} count - total new problems wanted this session
 * @param {Object[]} availableProblems - standard_problems already filtered for attempted-exclusion and any session-level difficulty cap (loadProblemSelectionContext's availableProblems)
 * @param {string} [settingsMaxDifficulty] - settings.maxDifficulty, the hard ceiling from the Goals/Progress page
 * @returns {Promise<Object[]>} selected standard_problems records, length <= count
 */
export async function selectProblemsFromActiveCells(count, availableProblems, settingsMaxDifficulty) {
  if (count <= 0) return [];

  const activeCells = await getActiveCells();
  if (!activeCells || activeCells.length === 0) return [];

  const shares = splitCountAcrossCells(count, activeCells.length);
  const selected = [];
  const usedIds = new Set();

  for (let i = 0; i < activeCells.length; i++) {
    const cellPicks = await selectProblemsForCell(
      activeCells[i].cell, shares[i], availableProblems, usedIds, settingsMaxDifficulty
    );
    cellPicks.forEach((p) => usedIds.add(p.id));
    selected.push(...cellPicks);
  }

  logger.info(
    `Cell-based selection: ${selected.length}/${count} from active cells (${activeCells.map((c) => c.cell).join(", ")})`
  );

  return selected;
}

function splitCountAcrossCells(count, numActiveCells) {
  if (numActiveCells <= 1) return [count];
  const primaryCount = Math.ceil(count * PRIMARY_CELL_SHARE);
  return [primaryCount, count - primaryCount];
}

/**
 * Picks up to `count` real problems from a single cell: current_difficulty
 * first, then other difficulties within the SAME cell (staying in-cell
 * beats leaving it — the spec's friction-0 "stay" preference), never above
 * settings.maxDifficulty. Returns [] if the cell's real pool has nothing
 * left at any allowed difficulty.
 */
async function selectProblemsForCell(cellId, count, availableProblems, usedIds, settingsMaxDifficulty) {
  if (count <= 0) return [];

  const cellPool = availableProblems.filter((p) => p.cell === cellId && !usedIds.has(p.id));
  if (cellPool.length === 0) return [];

  const targetDifficulty = await getCellTargetDifficulty(cellId);
  const ceilingIdx = DIFFICULTY_ORDER.indexOf(normalizeMaxDifficulty(settingsMaxDifficulty));

  const orderedDifficulties = [targetDifficulty, ...DIFFICULTY_ORDER.filter((d) => d !== targetDifficulty)]
    .filter((d) => DIFFICULTY_ORDER.indexOf(d) <= ceilingIdx);

  const picks = [];
  for (const difficulty of orderedDifficulties) {
    if (picks.length >= count) break;
    for (const problem of cellPool) {
      if (picks.length >= count) break;
      const problemDifficulty = (problem.difficulty || "Medium").toLowerCase();
      if (problemDifficulty !== difficulty) continue;
      if (picks.some((p) => p.id === problem.id)) continue;
      picks.push(problem);
    }
  }

  return picks;
}

/**
 * A cell's target difficulty is its cell_progress.current_difficulty if
 * it's already been visited; a never-visited cell (no record yet) targets
 * the lowest difficulty it actually has problems for — same rule
 * initializeCellProgress applies on first real credit.
 */
async function getCellTargetDifficulty(cellId) {
  const cellProgress = await getCellProgress(cellId);
  if (cellProgress?.current_difficulty) return cellProgress.current_difficulty;

  const problemCounts = getCellProblemCounts(cellId);
  return availableDifficulties(problemCounts)[0] || "easy";
}
