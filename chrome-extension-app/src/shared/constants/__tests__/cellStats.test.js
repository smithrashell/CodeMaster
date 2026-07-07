import {
  getCellStats,
  getCellProblemCounts,
  getAdjacentCells,
  getCellStatus,
  getAllCellIds
} from "../cellStats.js";

describe("cellStats", () => {
  describe("getCellStats", () => {
    it("returns the full record for a known cell", () => {
      const stats = getCellStats("array::backtracking");
      expect(stats).toMatchObject({
        cell: "array::backtracking",
        primary_ds: "array",
        primary_technique: "backtracking",
        totalProblems: 43,
        problemCounts: { easy: 2, medium: 28, hard: 13 },
        cellStatus: "confirmed"
      });
      expect(Array.isArray(stats.adjacentCells)).toBe(true);
    });

    it("returns null for an unknown cell", () => {
      expect(getCellStats("not-a-real-cell::nope")).toBeNull();
    });
  });

  describe("getCellProblemCounts", () => {
    it("returns the problem counts for a known cell", () => {
      expect(getCellProblemCounts("array::backtracking")).toEqual({ easy: 2, medium: 28, hard: 13 });
    });

    it("returns a cell with zero Easy/Medium problems accurately (all-Hard cell)", () => {
      // array::monotonic queue is genuinely Hard-only in the real taxonomy —
      // this is the exact case initializeCellProgress must not default to "easy" for.
      expect(getCellProblemCounts("array::monotonic queue")).toEqual({ easy: 0, medium: 0, hard: 3 });
    });

    it("returns null for an unknown cell", () => {
      expect(getCellProblemCounts("not-a-real-cell::nope")).toBeNull();
    });
  });

  describe("getAdjacentCells", () => {
    it("returns the friction-weighted neighbor list for a known cell", () => {
      const adjacent = getAdjacentCells("array::backtracking");
      expect(adjacent.length).toBeGreaterThan(0);
      const neighbor = adjacent.find(a => a.cell === "array::greedy");
      expect(neighbor).toMatchObject({ cell: "array::greedy", via: "ENABLES", friction: 2 });
    });

    it("returns an empty array for an unknown cell", () => {
      expect(getAdjacentCells("not-a-real-cell::nope")).toEqual([]);
    });
  });

  describe("getCellStatus", () => {
    it("returns confirmed for a known, cleanly-classified cell", () => {
      expect(getCellStatus("array::backtracking")).toBe("confirmed");
    });

    it("returns null for an unknown cell", () => {
      expect(getCellStatus("not-a-real-cell::nope")).toBeNull();
    });
  });

  describe("getAllCellIds", () => {
    it("returns all 164 cells", () => {
      const ids = getAllCellIds();
      expect(ids).toHaveLength(164);
      expect(ids).toContain("array::backtracking");
      expect(ids).toContain("array::monotonic queue");
    });

    it("returns unique ids", () => {
      const ids = getAllCellIds();
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});
