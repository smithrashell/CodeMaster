/**
 * Database-boundary tests for evaluateAttempts. Scheduling behavior itself is
 * covered by the FSRS adapter/replay tests and the real-IndexedDB suite in
 * utils/leitner/__tests__/leitnerSystem.real.test.js.
 */

jest.mock("../../db/stores/problems.js", () => ({
  fetchAllProblems: jest.fn(),
}));

jest.mock("../../db/index.js", () => ({
  dbHelper: {
    openDB: jest.fn(),
  },
}));

import { evaluateAttempts } from "../leitner/leitnerSystem.js";
// eslint-disable-next-line no-restricted-imports
import { dbHelper } from "../../db/index.js";

const mockDbWithGetAll = (request) => {
  const objectStore = { index: jest.fn(() => ({ getAll: jest.fn(() => request) })) };
  dbHelper.openDB.mockResolvedValue({ transaction: jest.fn(() => ({ objectStore: jest.fn(() => objectStore) })) });
};

describe("evaluateAttempts", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.IDBKeyRange = { only: jest.fn((value) => value) };
  });

  it("rejects when reading the attempts fails", async () => {
    const request = { error: new Error("DB_ERROR") };
    mockDbWithGetAll(request);

    const pending = evaluateAttempts({ problem_id: "prob-123", title: "Test Problem" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    request.onerror();

    await expect(pending).rejects.toThrow("DB_ERROR");
  });

  it("replays the attempts it reads and returns the rebuilt problem", async () => {
    const request = {};
    mockDbWithGetAll(request);

    const pending = evaluateAttempts({ problem_id: "prob-123", title: "Test Problem", box_level: 4, stability: 3 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    request.result = [
      { success: true, attempt_date: "2026-01-01T12:00:00.000Z", time_spent: 600, difficulty: 2 },
      { success: false, attempt_date: "2026-01-04T12:00:00.000Z", time_spent: 1800, difficulty: 2 },
    ];
    request.onsuccess();

    const result = await pending;
    expect(result.attempt_stats).toEqual({ total_attempts: 2, successful_attempts: 1, unsuccessful_attempts: 1 });
    expect(result.last_attempt_date).toBe("2026-01-04T12:00:00.000Z");
  });
});
