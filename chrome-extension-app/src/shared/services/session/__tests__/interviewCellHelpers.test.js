import {
  getCellMasteryBuckets,
  rankInterviewStretchCells,
  buildCellDifficultyTargets,
  attachInterviewCellClassification,
} from "../interviewCellHelpers.js";
import { getAdjacentCells, getCellProblemCounts } from "../../../constants/cellStats.js";

// A sentinel id, never a real problem: the ground-truth pass classified every
// real problem into a real cell (0 fallback remain), so "fallback" is only
// reachable in tests via a mocked classification. The mock delegates to the
// real lookup for every other id, so every other test in this file still
// exercises real bundled data unchanged.
jest.mock("../../../constants/masteryNodes.js", () => {
  const actual = jest.requireActual("../../../constants/masteryNodes.js");
  return {
    ...actual,
    getProblemClassification: jest.fn((problem) =>
      problem?.leetcode_id === -1
        ? { primary_ds: "array", primary_technique: "simulation", cell: "array::simulation", cell_status: "fallback" }
        : actual.getProblemClassification(problem)
    ),
  };
});

const FALLBACK_SENTINEL_ID = -1;

function record(tag, { mastered = false, total_attempts = 0, successful_attempts = 0 } = {}) {
  return { tag, mastered, total_attempts, successful_attempts };
}

describe("getCellMasteryBuckets", () => {
  it("buckets a cell as mastered when both component nodes are mastered", () => {
    const { masteredCells } = getCellMasteryBuckets([
      record("array", { mastered: true }),
      record("backtracking", { mastered: true }),
    ]);

    expect(masteredCells).toContain("array::backtracking");
  });

  it("buckets a cell as near-mastery when only one component node is mastered, even with no data on the other", () => {
    const { masteredCells, nearMasteryCells } = getCellMasteryBuckets([
      record("array", { mastered: true }),
    ]);

    expect(masteredCells).not.toContain("array::counting");
    expect(nearMasteryCells).toContain("array::counting");
  });

  it("buckets a cell as near-mastery when neither node is mastered but both are engaged", () => {
    const { masteredCells, nearMasteryCells } = getCellMasteryBuckets([
      record("array", { total_attempts: 5, successful_attempts: 2 }),
      record("greedy", { total_attempts: 4, successful_attempts: 1 }),
    ]);

    expect(masteredCells).not.toContain("array::greedy");
    expect(nearMasteryCells).toContain("array::greedy");
  });

  it("excludes a cell when neither node has enough engagement", () => {
    const { masteredCells, nearMasteryCells } = getCellMasteryBuckets([
      record("array", { total_attempts: 1, successful_attempts: 1 }),
    ]);

    expect(masteredCells).not.toContain("binary tree::depth-first search");
    expect(nearMasteryCells).not.toContain("binary tree::depth-first search");
  });

  it("excludes a cell when both nodes are engaged by attempt count but one has zero successes", () => {
    const { masteredCells, nearMasteryCells } = getCellMasteryBuckets([
      record("array", { total_attempts: 5, successful_attempts: 0 }),
      record("greedy", { total_attempts: 4, successful_attempts: 1 }),
    ]);

    expect(masteredCells).not.toContain("array::greedy");
    expect(nearMasteryCells).not.toContain("array::greedy");
  });

  it("returns empty buckets for no mastery data", () => {
    expect(getCellMasteryBuckets([])).toEqual({ masteredCells: [], nearMasteryCells: [] });
    expect(getCellMasteryBuckets()).toEqual({ masteredCells: [], nearMasteryCells: [] });
  });
});

describe("rankInterviewStretchCells", () => {
  const KNOWN = "array::two pointers";

  it("returns real pattern_stats neighbours of the known cells", () => {
    const stretch = rankInterviewStretchCells([KNOWN], []);
    const neighbourIds = getAdjacentCells(KNOWN).map((edge) => edge.cell);

    expect(stretch.length).toBeGreaterThan(0);
    stretch.forEach((cell) => expect(neighbourIds).toContain(cell));
  });

  it("never returns a cell that is already mastered or near-mastery", () => {
    const neighbour = getAdjacentCells(KNOWN)[0].cell;

    expect(rankInterviewStretchCells([KNOWN], [])).toContain(neighbour);
    expect(rankInterviewStretchCells([KNOWN], [neighbour])).not.toContain(neighbour);
    expect(rankInterviewStretchCells([KNOWN, neighbour], [])).not.toContain(neighbour);
  });

  it("ranks by friction ascending, then population descending", () => {
    const stretch = rankInterviewStretchCells([KNOWN], []);
    const edgeByCell = new Map(getAdjacentCells(KNOWN).map((edge) => [edge.cell, edge]));

    for (let i = 1; i < stretch.length; i++) {
      const previous = edgeByCell.get(stretch[i - 1]);
      const current = edgeByCell.get(stretch[i]);
      if (!previous || !current) continue;
      expect(previous.friction).toBeLessThanOrEqual(current.friction);
      if (previous.friction === current.friction) {
        expect(previous.totalProblems).toBeGreaterThanOrEqual(current.totalProblems);
      }
    }
  });

  it("dedups a cell reachable from two known cells, keeping its cheapest route", () => {
    const stretch = rankInterviewStretchCells(["array::two pointers", "array::sorting"], []);
    expect(new Set(stretch).size).toBe(stretch.length);
  });

  it("returns nothing when there is no known ground to stretch from", () => {
    expect(rankInterviewStretchCells([], [])).toEqual([]);
    expect(rankInterviewStretchCells()).toEqual([]);
  });
});

describe("buildCellDifficultyTargets", () => {
  it("uses the cell's own current_difficulty when it has been visited", () => {
    const targets = buildCellDifficultyTargets(
      ["array::two pointers"],
      [{ cell: "array::two pointers", current_difficulty: "hard" }]
    );

    expect(targets.get("array::two pointers")).toBe("hard");
  });

  it("falls back to the lowest tier the cell actually has problems for", () => {
    // Not a hardcoded "easy" — array::memoization is Hard-only, so targeting
    // Easy there would ask for a problem that does not exist.
    const counts = getCellProblemCounts("array::memoization");
    expect(counts.easy).toBe(0);
    expect(counts.medium).toBe(0);

    expect(buildCellDifficultyTargets(["array::memoization"], []).get("array::memoization")).toBe("hard");
  });

  it("floors at medium for a cell with no easy problems but plenty of medium ones", () => {
    expect(getCellProblemCounts("array::backtracking").easy).toBe(0);
    expect(buildCellDifficultyTargets(["array::backtracking"], []).get("array::backtracking")).toBe("medium");
  });

  it("targets easy for an unvisited cell that does have easy problems", () => {
    expect(buildCellDifficultyTargets(["array::two pointers"], []).get("array::two pointers")).toBe("easy");
  });

  it("ignores progress records for cells it was not asked about", () => {
    const targets = buildCellDifficultyTargets(
      ["array::two pointers"],
      [{ cell: "array::sorting", current_difficulty: "hard" }]
    );

    expect(targets.size).toBe(1);
    expect(targets.get("array::two pointers")).toBe("easy");
  });

  it("returns an empty map for no cells", () => {
    expect(buildCellDifficultyTargets().size).toBe(0);
  });
});

describe("attachInterviewCellClassification", () => {
  it("attaches _cell to a cleanly classified problem", () => {
    const [result] = attachInterviewCellClassification([{ leetcode_id: 1 }]);
    expect(result._cell).toBe("hash table::none");
    expect(result.leetcode_id).toBe(1);
  });

  it("attaches a lowercase _difficulty from the bundled classification", () => {
    const [result] = attachInterviewCellClassification([{ leetcode_id: 1 }]);
    expect(result._difficulty).toBe("easy");
  });

  it("prefers the bundled difficulty over whatever the user's record carries", () => {
    // The problems store and pattern_stats must agree, or difficulty targeting
    // is comparing against counts derived from a different source.
    const [result] = attachInterviewCellClassification([{ leetcode_id: 1, difficulty: "Hard" }]);
    expect(result._difficulty).toBe("easy");
  });

  it("drops fallback-classified problems", () => {
    const result = attachInterviewCellClassification([{ leetcode_id: FALLBACK_SENTINEL_ID }]);
    expect(result).toEqual([]);
  });

  it("drops problems with no classification at all", () => {
    const result = attachInterviewCellClassification([{ leetcode_id: 99999999 }]);
    expect(result).toEqual([]);
  });

  it("preserves order and only excludes the unclassified/fallback entries", () => {
    const result = attachInterviewCellClassification([
      { leetcode_id: 1 },
      { leetcode_id: FALLBACK_SENTINEL_ID },
      { leetcode_id: 99999999 },
    ]);
    expect(result.map((p) => p.leetcode_id)).toEqual([1]);
  });

  it("returns an empty array for no input", () => {
    expect(attachInterviewCellClassification()).toEqual([]);
    expect(attachInterviewCellClassification([])).toEqual([]);
  });
});
