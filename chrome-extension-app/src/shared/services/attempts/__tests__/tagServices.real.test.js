/**
 * Real fake-indexeddb tests for tagServices.js
 *
 * Uses a real in-memory IndexedDB (via fake-indexeddb) to exercise the
 * TagService functions that read from tag_mastery. Focus-tag selection is
 * ranked by mastery-closeness over the bundled DS/technique node pool
 * (masteryNodes.js) now -- there is no tag_taxonomy store or tier concept
 * anymore. External service dependencies (StorageService, SessionLimits,
 * helpers, masteryNodes.js) are mocked so we isolate the service
 * orchestration logic and DB transaction handling.
 */

// ---------------------------------------------------------------------------
// Mocks (must come before imports)
// ---------------------------------------------------------------------------
jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    group: jest.fn(),
    groupEnd: jest.fn(),
  },
}));

jest.mock('../../../db/index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

jest.mock('../../../db/stores/sessions.js', () => ({
  getSessionPerformance: jest.fn().mockResolvedValue({ accuracy: 0.7 }),
}));

jest.mock('../../storage/storageService.js', () => ({
  StorageService: {
    getSettings: jest.fn().mockResolvedValue({ focusAreas: [] }),
    setSettings: jest.fn().mockResolvedValue(undefined),
    getSessionState: jest.fn().mockResolvedValue(null),
    setSessionState: jest.fn().mockResolvedValue(undefined),
    migrateSessionStateToIndexedDB: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../../../utils/session/sessionLimits.js', () => {
  const SessionLimits = {
    isOnboarding: jest.fn().mockReturnValue(false),
    getMaxFocusTags: jest.fn().mockReturnValue(3),
  };
  return { __esModule: true, default: SessionLimits, SessionLimits };
});

jest.mock('../tagServicesHelpers.js', () => ({
  processAndEnrichTags: jest.fn().mockReturnValue([]),
  getStableSystemPool: jest.fn().mockResolvedValue(['array', 'string', 'hash table']),
  calculateMasteryCloseness: jest.fn().mockReturnValue(0.5),
  checkFocusAreasGraduation: jest.fn().mockResolvedValue({ needsUpdate: false, masteredTags: [], suggestions: [] }),
  graduateFocusAreas: jest.fn().mockResolvedValue({ updated: false }),
}));

jest.mock('../../../constants/masteryNodes.js', () => ({
  getAllNodeIds: jest.fn(),
  getNodeConfig: jest.fn(),
}));

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------
import { dbHelper } from '../../../db/index.js';
import { getSessionPerformance } from '../../../db/stores/sessions.js';
import { StorageService } from '../../storage/storageService.js';
import SessionLimits from '../../../utils/session/sessionLimits.js';
import {
  getStableSystemPool,
  checkFocusAreasGraduation as checkFocusAreasGraduationHelper,
  graduateFocusAreas as graduateFocusAreasHelper,
} from '../tagServicesHelpers.js';
import { getAllNodeIds, getNodeConfig } from '../../../constants/masteryNodes.js';
import { TagService } from '../tagServices.js';
import {
  createTestDb,
  closeTestDb,
  seedStore,
} from '../../../../../test/testDbHelper.js';

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
let testDb;

beforeEach(async () => {
  jest.clearAllMocks();
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
  // Sensible default node pool; individual tests override as needed.
  getAllNodeIds.mockReturnValue(['array', 'string', 'hash table']);
  getNodeConfig.mockImplementation(() => ({
    classification: 'Core Concept',
    masteryThreshold: 0.8,
    problemCounts: { easy: 10, medium: 10, hard: 5 },
  }));
});

afterEach(() => {
  closeTestDb(testDb);
});

// ---------------------------------------------------------------------------
// Helpers: seed data builders
// ---------------------------------------------------------------------------
function buildTagMastery(tag, opts = {}) {
  return {
    tag,
    total_attempts: opts.total_attempts ?? 5,
    successful_attempts: opts.successful_attempts ?? 3,
    mastered: opts.mastered ?? false,
    last_attempt_date: opts.last_attempt_date ?? new Date().toISOString(),
  };
}

function mockNodeConfigs(configById) {
  getNodeConfig.mockImplementation((id) => configById[id] ?? null);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TagService.getCurrentTier', () => {
  it('should return onboarding fallback when no mastery data exists', async () => {
    getAllNodeIds.mockReturnValue(['array', 'string', 'hash table']);
    mockNodeConfigs({
      array: { classification: 'Core Concept', problemCounts: { easy: 50, medium: 30, hard: 10 } },
      string: { classification: 'Core Concept', problemCounts: { easy: 40, medium: 20, hard: 5 } },
      'hash table': { classification: 'Core Concept', problemCounts: { easy: 35, medium: 25, hard: 8 } },
    });

    const result = await TagService.getCurrentTier();

    expect(result.masteredTags).toEqual([]);
    expect(result.focusTags.length).toBeGreaterThan(0);
  });

  it('should sort onboarding fallback tags by total problem count descending', async () => {
    getAllNodeIds.mockReturnValue(['low-count', 'high-count', 'mid-count']);
    mockNodeConfigs({
      'low-count': { classification: 'Core Concept', problemCounts: { easy: 1, medium: 1, hard: 0 } },
      'high-count': { classification: 'Core Concept', problemCounts: { easy: 100, medium: 50, hard: 20 } },
      'mid-count': { classification: 'Core Concept', problemCounts: { easy: 20, medium: 10, hard: 5 } },
    });

    const result = await TagService.getCurrentTier();

    // Focus tags should have the highest-count tag first
    expect(result.focusTags[0]).toBe('high-count');
  });

  it('should fall back to the node pool when no Core Concept nodes exist', async () => {
    getAllNodeIds.mockReturnValue(['trie']);
    mockNodeConfigs({
      trie: { classification: 'Advanced Technique', problemCounts: { easy: 1, medium: 1, hard: 1 } },
    });

    const result = await TagService.getCurrentTier();

    // No Core Concept nodes -> falls back to the node pool itself
    expect(result.focusTags).toEqual(['trie']);
  });

  it('should use hardcoded fallback when no nodes exist at all', async () => {
    getAllNodeIds.mockReturnValue([]);

    const result = await TagService.getCurrentTier();

    expect(result.focusTags).toEqual(['array', 'hash table', 'string']);
  });

  it('should return current state with mastered/unmastered tags for returning user', async () => {
    getAllNodeIds.mockReturnValue(['array', 'string', 'hash table', 'two pointers', 'sorting']);

    // Seed mastery data: array is mastered, string is in-progress
    await seedStore(testDb.db, 'tag_mastery', [
      buildTagMastery('array', { total_attempts: 10, successful_attempts: 9, mastered: true }),
      buildTagMastery('string', { total_attempts: 5, successful_attempts: 2, mastered: false }),
    ]);

    // getStableSystemPool returns the focus tags selected by the helper
    getStableSystemPool.mockResolvedValue(['string', 'hash table', 'two pointers']);

    // StorageService.getSettings returns no user focus areas, so system pool is used
    StorageService.getSettings.mockResolvedValue({ focusAreas: [] });

    const result = await TagService.getCurrentTier();

    expect(result.masteredTags).toContain('array');
  });

  it('should fall back to the node pool when the system pool is empty', async () => {
    getAllNodeIds.mockReturnValue(['array']);
    await seedStore(testDb.db, 'tag_mastery', [
      buildTagMastery('array', { total_attempts: 10, successful_attempts: 9, mastered: false }),
    ]);

    // getIntelligentFocusTags -> getStableSystemPool returns empty
    getStableSystemPool.mockResolvedValue([]);
    // getSettings returns no user focus areas
    StorageService.getSettings.mockResolvedValue({ focusAreas: [] });

    // No throw anymore -- falls back to the node pool instead of erroring
    const result = await TagService.getCurrentTier();
    expect(result.focusTags).toEqual(['array']);
  });
});

describe('TagService.getCurrentLearningState', () => {
  it('should return full learning state with session performance', async () => {
    getAllNodeIds.mockReturnValue(['array', 'string']);

    getSessionPerformance.mockResolvedValue({ accuracy: 0.85, totalAttempts: 20 });

    const result = await TagService.getCurrentLearningState();

    expect(result).toHaveProperty('masteredTags');
    expect(result).toHaveProperty('focusTags');
    expect(result).toHaveProperty('masteryData');
    expect(result).toHaveProperty('sessionPerformance');
    expect(getSessionPerformance).toHaveBeenCalled();
  });
});

describe('TagService.checkFocusAreasGraduation', () => {
  it('should delegate to the helper function', async () => {
    checkFocusAreasGraduationHelper.mockResolvedValue({
      needsUpdate: true,
      masteredTags: ['array'],
      suggestions: ['dp'],
    });

    const result = await TagService.checkFocusAreasGraduation();

    expect(checkFocusAreasGraduationHelper).toHaveBeenCalled();
    expect(result.needsUpdate).toBe(true);
  });
});

describe('TagService.graduateFocusAreas', () => {
  it('should delegate to the helper function', async () => {
    // checkFocusAreasGraduationHelper is called internally by graduateFocusAreasHelper
    graduateFocusAreasHelper.mockResolvedValue({
      updated: true,
      report: { masteredTags: ['array'], newFocusAreas: ['dp'] },
    });

    const result = await TagService.graduateFocusAreas();

    expect(graduateFocusAreasHelper).toHaveBeenCalled();
    expect(result.updated).toBe(true);
  });
});

describe('TagService.getAvailableTagsForFocus', () => {
  beforeEach(() => {
    getAllNodeIds.mockReturnValue(['array', 'string', 'dp']);

    StorageService.getSettings.mockResolvedValue({
      focusAreas: [],
      systemFocusPool: { tags: ['array', 'string'] },
    });
    StorageService.migrateSessionStateToIndexedDB.mockResolvedValue(null);
    StorageService.getSessionState.mockResolvedValue({ num_sessions_completed: 5 });
    SessionLimits.isOnboarding.mockReturnValue(false);
    SessionLimits.getMaxFocusTags.mockReturnValue(3);
  });

  it('should return available tags from the bundled node pool', async () => {
    const result = await TagService.getAvailableTagsForFocus('user1');

    expect(result).toHaveProperty('tags');
    expect(result).toHaveProperty('isOnboarding', false);
    expect(result).toHaveProperty('caps');
    expect(result.tags.length).toBe(3); // array, string, dp
  });

  it('should map tag names to proper display names', async () => {
    const result = await TagService.getAvailableTagsForFocus('user1');

    const arrayTag = result.tags.find(t => t.tagId === 'array');
    expect(arrayTag).toBeDefined();
    expect(arrayTag.name).toBe('Array');
  });

  it('should set onboarding caps when user is onboarding', async () => {
    SessionLimits.isOnboarding.mockReturnValue(true);
    SessionLimits.getMaxFocusTags.mockReturnValue(1);
    StorageService.getSessionState.mockResolvedValue({ num_sessions_completed: 1 });

    const result = await TagService.getAvailableTagsForFocus('user1');

    expect(result.isOnboarding).toBe(true);
    expect(result.caps.core).toBe(1);
  });

  it('should use userOverrideTags when user has focus areas selected', async () => {
    StorageService.getSettings.mockResolvedValue({
      focusAreas: ['array', 'string'],
      systemFocusPool: { tags: ['dp'] },
    });

    const result = await TagService.getAvailableTagsForFocus('user1');

    expect(result.userOverrideTags).toEqual(['array', 'string']);
    expect(result.activeSessionTags).toEqual(expect.arrayContaining(['array', 'string']));
  });

  it('should limit activeSessionTags to maxFocusTags', async () => {
    StorageService.getSettings.mockResolvedValue({
      focusAreas: ['array', 'string', 'dp', 'graph', 'tree'],
      systemFocusPool: { tags: [] },
    });
    SessionLimits.getMaxFocusTags.mockReturnValue(3);

    const result = await TagService.getAvailableTagsForFocus('user1');

    expect(result.activeSessionTags.length).toBeLessThanOrEqual(3);
  });

  it('should return fallback data when main logic throws', async () => {
    // Make getCurrentLearningState fail by breaking the DB mock for the first call only
    let callCount = 0;
    dbHelper.openDB.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        // First call (in getCurrentLearningState within try block) - reject
        return Promise.reject(new Error('DB error'));
      }
      // Subsequent calls (in fallback catch block) - resolve normally
      return Promise.resolve(testDb.db);
    });

    // The catch block calls getCurrentLearningState again which will work on the 2nd call
    const result = await TagService.getAvailableTagsForFocus('user1');

    // Should still return a valid structure from the fallback
    expect(result).toHaveProperty('tags');
    expect(result).toHaveProperty('isOnboarding');
  });
});

describe('TagService - getIntelligentFocusTags (internal, via getCurrentTier)', () => {
  it('should use user focus areas when 3+ are selected', async () => {
    getAllNodeIds.mockReturnValue(['array', 'string', 'tree', 'graph']);
    await seedStore(testDb.db, 'tag_mastery', [
      buildTagMastery('array', { mastered: false }),
    ]);

    StorageService.getSettings.mockResolvedValue({
      focusAreas: ['array', 'string', 'tree'],
    });

    const result = await TagService.getCurrentTier();

    // With 3+ user focus areas, they should be used directly
    expect(result.focusTags).toEqual(['array', 'string', 'tree']);
  });

  it('should blend user selections with system pool when 1-2 areas selected', async () => {
    getAllNodeIds.mockReturnValue(['array', 'string', 'tree']);
    await seedStore(testDb.db, 'tag_mastery', [
      buildTagMastery('array', { mastered: false }),
    ]);

    StorageService.getSettings.mockResolvedValue({
      focusAreas: ['array'],
    });

    getStableSystemPool.mockResolvedValue(['string', 'tree']);

    const result = await TagService.getCurrentTier();

    // With 1 user focus area, should blend: [user] + [system pool]
    expect(result.focusTags).toContain('array');
    expect(result.focusTags.length).toBeGreaterThan(1);
  });
});
