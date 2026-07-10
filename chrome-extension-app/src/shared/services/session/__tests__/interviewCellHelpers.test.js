import { getCellMasteryBuckets, attachInterviewCellClassification } from "../interviewCellHelpers.js";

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

describe("attachInterviewCellClassification", () => {
  it("attaches _cell to a cleanly classified problem", () => {
    const [result] = attachInterviewCellClassification([{ leetcode_id: 1 }]);
    expect(result._cell).toBe("hash table::counting");
    expect(result.leetcode_id).toBe(1);
  });

  it("drops fallback-classified problems", () => {
    const result = attachInterviewCellClassification([{ leetcode_id: 138 }]);
    expect(result).toEqual([]);
  });

  it("drops problems with no classification at all", () => {
    const result = attachInterviewCellClassification([{ leetcode_id: 99999999 }]);
    expect(result).toEqual([]);
  });

  it("preserves order and only excludes the unclassified/fallback entries", () => {
    const result = attachInterviewCellClassification([
      { leetcode_id: 1 },
      { leetcode_id: 138 },
      { leetcode_id: 99999999 },
    ]);
    expect(result.map((p) => p.leetcode_id)).toEqual([1]);
  });

  it("returns an empty array for no input", () => {
    expect(attachInterviewCellClassification()).toEqual([]);
    expect(attachInterviewCellClassification([])).toEqual([]);
  });
});
