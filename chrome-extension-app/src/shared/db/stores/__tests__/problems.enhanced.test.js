/**
 * Enhanced tests for problems.js
 *
 * Focus:
 * - checkDatabaseForProblem: input validation (throws before reaching DB)
 */

// Mock logger first, before all other imports
jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

// Mock DB layer so imports don't fail; individual tests override as needed
jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

// Mock heavy transitive deps that problems.js imports
jest.mock('../standard_problems.js', () => ({
  getAllStandardProblems: jest.fn().mockResolvedValue([]),
  fetchProblemById: jest.fn().mockResolvedValue(null),
}));

jest.mock('../../../services/attempts/attemptsService.js', () => ({
  AttemptsService: { addAttempt: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../../../services/session/sessionService.js', () => ({
  SessionService: {
    resumeSession: jest.fn().mockResolvedValue(null),
    getOrCreateSession: jest.fn().mockResolvedValue({ id: 'mock-session' }),
  },
}));

jest.mock('../problemSelectionHelpers.js', () => ({
  filterProblemsByDifficultyCap: jest.fn((p) => p),
  loadAvailableProblemsForSelection: jest.fn().mockResolvedValue({ availableProblems: [] }),
}));

jest.mock('../problemsRetryHelpers.js', () => ({
  getProblemWithRetry: jest.fn(),
  checkDatabaseForProblemWithRetry: jest.fn(),
  addProblemWithRetry: jest.fn(),
  saveUpdatedProblemWithRetry: jest.fn(),
  countProblemsByBoxLevelWithRetry: jest.fn(),
  fetchAllProblemsWithRetry: jest.fn(),
  getProblemWithOfficialDifficultyWithRetry: jest.fn(),
}));

import { checkDatabaseForProblem } from '../problems.js';
import { dbHelper } from '../../index.js';

// ---------------------------------------------------------------------------
// Helper: create a mock request that auto-fires onsuccess
// ---------------------------------------------------------------------------
function createMockRequest(result) {
  const req = { result, onsuccess: null, onerror: null };
  Promise.resolve().then(() => {
    if (req.onsuccess) req.onsuccess({ target: req });
  });
  return req;
}

function createMockDBWithIndex(indexResult) {
  const mockIndex = {
    get: jest.fn(() => createMockRequest(indexResult)),
  };
  const mockStore = {
    index: jest.fn(() => mockIndex),
    indexNames: { contains: jest.fn(() => true) },
  };
  const mockTx = {
    objectStore: jest.fn(() => mockStore),
  };
  const mockDB = {
    transaction: jest.fn(() => mockTx),
  };
  return { mockDB, mockStore, mockIndex };
}

// ---------------------------------------------------------------------------
// checkDatabaseForProblem — input validation
// ---------------------------------------------------------------------------

describe('checkDatabaseForProblem', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('invalid inputs — throws before reaching DB', () => {
    it('throws for null leetcodeId', async () => {
      await expect(checkDatabaseForProblem(null)).rejects.toThrow(
        'Invalid leetcodeId'
      );
    });

    it('throws for undefined leetcodeId', async () => {
      await expect(checkDatabaseForProblem(undefined)).rejects.toThrow(
        'Invalid leetcodeId'
      );
    });

    it('throws for NaN leetcodeId', async () => {
      await expect(checkDatabaseForProblem(NaN)).rejects.toThrow(
        'Invalid leetcodeId'
      );
    });

    it('throws for non-numeric string leetcodeId', async () => {
      await expect(checkDatabaseForProblem('abc')).rejects.toThrow(
        'Invalid leetcodeId'
      );
    });

    it('does NOT call openDB for null input', async () => {
      await expect(checkDatabaseForProblem(null)).rejects.toThrow();
      expect(dbHelper.openDB).not.toHaveBeenCalled();
    });
  });

  describe('valid inputs — reaches DB', () => {
    it('calls openDB for a valid numeric string leetcodeId', async () => {
      const { mockDB, mockIndex } = createMockDBWithIndex({ leetcode_id: 1 });
      dbHelper.openDB.mockResolvedValue(mockDB);

      await checkDatabaseForProblem('1');

      expect(dbHelper.openDB).toHaveBeenCalledTimes(1);
      expect(mockIndex.get).toHaveBeenCalledWith(1); // converted to Number
    });

    it('calls openDB for a numeric leetcodeId', async () => {
      const { mockDB } = createMockDBWithIndex(null);
      dbHelper.openDB.mockResolvedValue(mockDB);

      await checkDatabaseForProblem(42);

      expect(dbHelper.openDB).toHaveBeenCalledTimes(1);
    });

    it('returns the problem object when found', async () => {
      const problem = { leetcode_id: 1, title: 'two sum' };
      const { mockDB } = createMockDBWithIndex(problem);
      dbHelper.openDB.mockResolvedValue(mockDB);

      const result = await checkDatabaseForProblem(1);
      expect(result).toEqual(problem);
    });

    it('returns undefined when problem not found in DB', async () => {
      const { mockDB } = createMockDBWithIndex(undefined);
      dbHelper.openDB.mockResolvedValue(mockDB);

      const result = await checkDatabaseForProblem(999);
      expect(result).toBeUndefined();
    });
  });
});
