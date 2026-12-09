/**
 * Unit tests for problemSelectionHelpers.js
 *
 * Only 2 functions remain (2026-07-10) -- tag/ladder-based selection was
 * removed entirely, cell-based selection is the sole source of problems.
 * See docs/issues/dead-tag-ladder-selection-code.md.
 */

// Mock logger first to prevent initialization errors
jest.mock("../../../utils/logging/logger.js", () => {
  const mockLogger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn()
  };
  return {
    __esModule: true,
    default: mockLogger,
    ...mockLogger
  };
});

jest.mock("../standard_problems.js", () => ({
  getAllStandardProblems: jest.fn(),
}));

jest.mock("../excludedProblems.js", () => ({
  getExcludedIds: jest.fn(),
}));

import {
  filterProblemsByDifficultyCap,
  loadAvailableProblemsForSelection
} from "../problemSelectionHelpers";
import { getAllStandardProblems } from "../standard_problems.js";
import { getExcludedIds } from "../excludedProblems.js";

describe("problemSelectionHelpers", () => {
  describe("filterProblemsByDifficultyCap", () => {
    const allProblems = [
      { id: 1, difficulty: "Easy" },
      { id: 2, difficulty: "Medium" },
      { id: 3, difficulty: "Hard" },
      { id: 4, difficulty: "Easy" },
      { id: 5, difficulty: "Medium" }
    ];

    it("filters to Easy only when cap is Easy", () => {
      const result = filterProblemsByDifficultyCap(allProblems, "Easy");

      expect(result).toHaveLength(2);
      expect(result.every(p => p.difficulty === "Easy")).toBe(true);
    });

    it("filters to Easy and Medium when cap is Medium", () => {
      const result = filterProblemsByDifficultyCap(allProblems, "Medium");

      expect(result).toHaveLength(4);
      expect(result.every(p => p.difficulty !== "Hard")).toBe(true);
    });

    it("returns all problems when cap is Hard", () => {
      const result = filterProblemsByDifficultyCap(allProblems, "Hard");

      expect(result).toHaveLength(5);
    });

    it("returns all problems when cap is unknown", () => {
      const result = filterProblemsByDifficultyCap(allProblems, "Unknown");

      expect(result).toHaveLength(5);
    });

    it("defaults missing difficulty to Medium", () => {
      const problemsWithMissingDifficulty = [
        { id: 1 }, // No difficulty
        { id: 2, difficulty: "Easy" }
      ];

      const easyResult = filterProblemsByDifficultyCap(problemsWithMissingDifficulty, "Easy");
      // Problem 1 defaults to Medium, should be filtered out
      expect(easyResult).toHaveLength(1);

      const mediumResult = filterProblemsByDifficultyCap(problemsWithMissingDifficulty, "Medium");
      // Problem 1 defaults to Medium, should be included
      expect(mediumResult).toHaveLength(2);
    });

    it("handles empty array", () => {
      const result = filterProblemsByDifficultyCap([], "Medium");

      expect(result).toEqual([]);
    });
  });

  describe("loadAvailableProblemsForSelection", () => {
    const fetchAllProblems = (attempted) => jest.fn().mockResolvedValue(attempted);

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it("excludes attempted and permanently-excluded problems", async () => {
      getAllStandardProblems.mockResolvedValue([
        { id: 1, leetcode_id: 1, difficulty: "Easy" },
        { id: 2, leetcode_id: 2, difficulty: "Medium" },
        { id: 3, leetcode_id: 3, difficulty: "Hard" },
      ]);
      getExcludedIds.mockResolvedValue(new Set([3]));

      const { availableProblems } = await loadAvailableProblemsForSelection(
        null, fetchAllProblems([{ leetcode_id: 1 }])
      );

      const ids = availableProblems.map((p) => p.id);
      expect(ids).toEqual([2]);
    });

    it("applies the difficulty cap when provided", async () => {
      getAllStandardProblems.mockResolvedValue([
        { id: 1, leetcode_id: 1, difficulty: "Easy" },
        { id: 2, leetcode_id: 2, difficulty: "Hard" },
      ]);
      getExcludedIds.mockResolvedValue(new Set());

      const { availableProblems } = await loadAvailableProblemsForSelection("Easy", fetchAllProblems([]));

      expect(availableProblems.map((p) => p.id)).toEqual([1]);
    });

    it("does not filter by difficulty when the cap is null", async () => {
      getAllStandardProblems.mockResolvedValue([
        { id: 1, leetcode_id: 1, difficulty: "Easy" },
        { id: 2, leetcode_id: 2, difficulty: "Hard" },
      ]);
      getExcludedIds.mockResolvedValue(new Set());

      const { availableProblems } = await loadAvailableProblemsForSelection(null, fetchAllProblems([]));

      expect(availableProblems).toHaveLength(2);
    });

    it("returns only availableProblems -- no tier/ladder/focus data", async () => {
      getAllStandardProblems.mockResolvedValue([{ id: 1, leetcode_id: 1, difficulty: "Easy" }]);
      getExcludedIds.mockResolvedValue(new Set());

      const result = await loadAvailableProblemsForSelection(null, fetchAllProblems([]));

      expect(Object.keys(result)).toEqual(["availableProblems"]);
    });
  });
});
