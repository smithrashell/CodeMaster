/**
 * problemHandlers.real.test.js
 *
 * Comprehensive tests for all exported handler functions in problemHandlers.js.
 * Every external service/DB dependency is mocked so we exercise handler logic
 * (parameter parsing, response shaping, error handling) in isolation.
 */

// ---------------------------------------------------------------------------
// 1. Mocks (hoisted before imports)
// ---------------------------------------------------------------------------
jest.mock('../../../shared/services/problem/problemService.js', () => ({
  ProblemService: {
    getProblemByDescription: jest.fn(),
    countProblemsByBoxLevel: jest.fn(),
    countProblemsByBoxLevelWithRetry: jest.fn(),
    addOrUpdateProblemWithRetry: jest.fn(),
    getAllProblems: jest.fn(),
    getLibraryRecall: jest.fn(),
  },
}));

jest.mock('../../../shared/services/attempts/attemptsService.js', () => ({
  AttemptsService: {
    getProblemAttemptStats: jest.fn(),
  },
}));

jest.mock('../../../shared/db/stores/problems.js', () => ({
  getProblemWithOfficialDifficulty: jest.fn(),
}));

jest.mock('../../../shared/db/stores/node_relationships.js', () => ({
  weakenNodeRelationshipsForSkip: jest.fn(),
  weakenNodeRelationshipsForNotRelevant: jest.fn(),
  hasAttemptedChainNodes: jest.fn(),
}));

jest.mock('../../../shared/db/stores/relatedProblemSelection.js', () => ({
  findPrerequisiteProblem: jest.fn(),
}));

jest.mock('../../../shared/services/session/sessionService.js', () => ({
  SessionService: {
    checkAndCompleteSession: jest.fn().mockResolvedValue([{ leetcode_id: 1 }]),
  },
}));

jest.mock('../../../shared/db/stores/sessions.js', () => ({
  getLatestSessionByType: jest.fn(),
  saveSessionToStorage: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../shared/services/problem/problemNormalizer.js', () => ({
  normalizeProblem: jest.fn((p) => ({ ...p, normalized: true })),
}));

// Only getCellProgress is stubbed -- isCellStruggling and DIFFICULTY_ORDER stay
// real so the gate's actual logic is under test, not a mock of it.
jest.mock('../../../shared/db/stores/cell_progress.js', () => ({
  ...jest.requireActual('../../../shared/db/stores/cell_progress.js'),
  getCellProgress: jest.fn().mockResolvedValue(null),
}));

jest.mock('../../../shared/db/stores/excludedProblems.js', () => ({
  excludeProblem: jest.fn().mockResolvedValue({ expires_at: null, skip_count: 1 }),
}));

// ---------------------------------------------------------------------------
// 2. Imports
// ---------------------------------------------------------------------------
import {
  handleGetProblemByDescription,
  handleCountProblemsByBoxLevel,
  handleGetLibraryRecall,
  handleAddProblem,
  handleProblemSubmitted,
  handleSkipProblem,
  handleGetAllProblems,
  handleGetProblemById,
  handleGetProblemAttemptStats,
  problemHandlers,
} from '../problemHandlers.js';

import { ProblemService } from '../../../shared/services/problem/problemService.js';
import { AttemptsService } from '../../../shared/services/attempts/attemptsService.js';
import { getProblemWithOfficialDifficulty } from '../../../shared/db/stores/problems.js';
import {
  weakenNodeRelationshipsForSkip,
  weakenNodeRelationshipsForNotRelevant,
  hasAttemptedChainNodes,
} from '../../../shared/db/stores/node_relationships.js';
import { findPrerequisiteProblem } from '../../../shared/db/stores/relatedProblemSelection.js';
import { getLatestSessionByType, saveSessionToStorage } from '../../../shared/db/stores/sessions.js';
import { excludeProblem } from '../../../shared/db/stores/excludedProblems.js';
import { getCellProgress } from '../../../shared/db/stores/cell_progress.js';

// ---------------------------------------------------------------------------
// 3. Test helpers
// ---------------------------------------------------------------------------
const makeSendResponse = () => jest.fn();
const makeFinishRequest = () => jest.fn();
const noDeps = {};

// Flush microtasks and queued promises
const flush = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------------------
// 4. Tests
// ---------------------------------------------------------------------------
describe('problemHandlers', () => {
  afterEach(() => jest.clearAllMocks());

  // -----------------------------------------------------------------------
  // handleGetProblemByDescription
  // -----------------------------------------------------------------------
  describe('handleGetProblemByDescription', () => {
    it('calls ProblemService.getProblemByDescription and sends result', async () => {
      const problem = { id: 1, title: 'Two Sum' };
      ProblemService.getProblemByDescription.mockResolvedValue(problem);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      const result = handleGetProblemByDescription(
        { description: 'two sum', slug: 'two-sum' },
        noDeps,
        sendResponse,
        finishRequest
      );

      expect(result).toBe(true);
      await flush();

      expect(ProblemService.getProblemByDescription).toHaveBeenCalledWith('two sum', 'two-sum');
      expect(sendResponse).toHaveBeenCalledWith({ success: true, ...problem });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('sends error when service rejects', async () => {
      ProblemService.getProblemByDescription.mockRejectedValue(new Error('not found'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetProblemByDescription(
        { description: 'x', slug: 'x' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ error: 'not found' });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('sends fallback error message when error has no message', async () => {
      ProblemService.getProblemByDescription.mockRejectedValue(new Error());

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetProblemByDescription(
        { description: 'x', slug: 'x' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) })
      );
    });
  });

  // -----------------------------------------------------------------------
  // handleCountProblemsByBoxLevel
  // -----------------------------------------------------------------------
  describe('handleCountProblemsByBoxLevel', () => {
    it('uses normal count when forceRefresh is false', async () => {
      const counts = { box1: 5, box2: 3 };
      ProblemService.countProblemsByBoxLevel.mockResolvedValue(counts);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleCountProblemsByBoxLevel({}, noDeps, sendResponse, finishRequest);
      await flush();

      expect(ProblemService.countProblemsByBoxLevel).toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith({ success: true, data: counts });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('uses retry variant when forceRefresh is true', async () => {
      const counts = { box1: 10 };
      ProblemService.countProblemsByBoxLevelWithRetry.mockResolvedValue(counts);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleCountProblemsByBoxLevel(
        { forceRefresh: true },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(ProblemService.countProblemsByBoxLevelWithRetry).toHaveBeenCalledWith({
        priority: 'high',
      });
      expect(sendResponse).toHaveBeenCalledWith({ success: true, data: counts });
    });

    it('sends error on rejection', async () => {
      ProblemService.countProblemsByBoxLevel.mockRejectedValue(new Error('db error'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleCountProblemsByBoxLevel({}, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ error: 'db error' });
      expect(finishRequest).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // handleAddProblem
  // -----------------------------------------------------------------------
  describe('handleAddProblem', () => {
    it('calls addOrUpdateProblemWithRetry and sends response via callback', async () => {
      ProblemService.addOrUpdateProblemWithRetry.mockImplementation((_data, cb) => {
        cb({ status: 'ok' });
        return Promise.resolve();
      });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleAddProblem(
        { contentScriptData: { title: 'Two Sum' } },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(ProblemService.addOrUpdateProblemWithRetry).toHaveBeenCalledWith(
        { title: 'Two Sum' },
        expect.any(Function)
      );
      expect(sendResponse).toHaveBeenCalledWith({ status: 'ok' });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('sends error when service rejects', async () => {
      ProblemService.addOrUpdateProblemWithRetry.mockRejectedValue(new Error('add fail'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleAddProblem(
        { contentScriptData: {} },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.stringContaining('add fail') })
      );
      expect(finishRequest).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // handleProblemSubmitted
  // -----------------------------------------------------------------------
  describe('handleProblemSubmitted', () => {
    it('queries tabs and sends problemSubmitted message to http/https tabs', () => {
      const tabs = [
        { id: 1, url: 'https://leetcode.com/problems/two-sum' },
        { id: 2, url: 'http://localhost:3000' },
        { id: 3, url: 'chrome://extensions' },
      ];
      chrome.tabs.query.mockImplementation((_q, cb) => cb(tabs));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      const result = handleProblemSubmitted({}, noDeps, sendResponse, finishRequest);

      expect(result).toBe(true);
      expect(chrome.tabs.query).toHaveBeenCalledWith({}, expect.any(Function));
      // Should send to tab 1 and 2 (http/https) but not tab 3 (chrome://)
      expect(chrome.tabs.sendMessage).toHaveBeenCalledTimes(2);
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(1, { type: 'problemSubmitted' }, expect.any(Function));
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(2, { type: 'problemSubmitted' }, expect.any(Function));
      expect(sendResponse).toHaveBeenCalledWith({
        success: true,
        message: 'Problem submission notification sent',
      });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('handles tabs with no url property', () => {
      const tabs = [{ id: 1 }, { id: 2, url: null }];
      chrome.tabs.query.mockImplementation((_q, cb) => cb(tabs));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleProblemSubmitted({}, noDeps, sendResponse, finishRequest);

      expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // handleSkipProblem
  // -----------------------------------------------------------------------
  describe('handleSkipProblem', () => {
    it('returns error when no leetcodeId is provided', () => {
      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem({}, noDeps, sendResponse, finishRequest);
      // synchronous path
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Invalid problem ID' })
      );
      expect(finishRequest).toHaveBeenCalled();
    });

    it('extracts leetcodeId from request.leetcodeId', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 1 }, { leetcode_id: 2 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 42, skipReason: 'not_relevant' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(hasAttemptedChainNodes).toHaveBeenCalledWith(42);
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, freeSkip: true, skipReason: 'not_relevant' })
      );
      expect(finishRequest).toHaveBeenCalled();
    });

    it('gave_up permanently excludes the problem with no graph effects', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 923 }, { leetcode_id: 2 }] });

      const sendResponse = makeSendResponse();
      handleSkipProblem({ leetcodeId: 923, skipReason: 'gave_up' }, noDeps, sendResponse, makeFinishRequest());
      await flush();

      expect(excludeProblem).toHaveBeenCalledWith(923, 'gave_up');
      expect(weakenNodeRelationshipsForSkip).not.toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, skipReason: 'gave_up' })
      );
    });

    it('gave_up still excludes when there is no active session', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      getLatestSessionByType.mockResolvedValue(null);

      const sendResponse = makeSendResponse();
      handleSkipProblem({ leetcodeId: 923, skipReason: 'gave_up' }, noDeps, sendResponse, makeFinishRequest());
      await flush();

      expect(excludeProblem).toHaveBeenCalledWith(923, 'gave_up');
      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('defaults to "other" for invalid skip reason', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      getLatestSessionByType.mockResolvedValue({ problems: [{}, {}] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 1, skipReason: 'invalid_reason' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, skipReason: 'other' })
      );
    });

    it('handles too_difficult with relationships - weakens graph and searches prerequisite', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      // Problem 5 is Medium in string::two pointers. A struggling cell at the
      // same tier is what lets the transition penalty through the gate.
      getCellProgress.mockResolvedValue({
        cell: 'string::two pointers',
        current_difficulty: 'medium',
        recent_results: [false, false, false],
        consecutive_fails: 3,
      });
      weakenNodeRelationshipsForSkip.mockResolvedValue({ updated: 3 });
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{}, {}] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'too_difficult' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(weakenNodeRelationshipsForSkip).toHaveBeenCalledWith(5);
      expect(findPrerequisiteProblem).toHaveBeenCalled();
      expect(saveSessionToStorage).toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, graphUpdated: true, freeSkip: false })
      );
    });

    // Problem 5 is Medium in string::two pointers.
    const skipTooDifficult = async () => {
      const sendResponse = makeSendResponse();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'too_difficult' },
        noDeps,
        sendResponse,
        makeFinishRequest()
      );
      await flush();
      return sendResponse;
    };

    it('leaves the transition alone when the cell itself is healthy', async () => {
      // One hard problem inside a cell you are otherwise clearing says nothing
      // about the array-to-two-pointers transition.
      hasAttemptedChainNodes.mockResolvedValue(true);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      getCellProgress.mockResolvedValue({
        cell: 'string::two pointers',
        current_difficulty: 'medium',
        recent_results: [true, true, true, false],
        consecutive_fails: 0,
      });

      await skipTooDifficult();

      expect(weakenNodeRelationshipsForSkip).not.toHaveBeenCalled();
      // The problem-scoped response still happens.
      expect(excludeProblem).toHaveBeenCalledWith(5, 'too_difficult', { backoff: true });
    });

    it('leaves the transition alone when the problem was served above the cell tier', async () => {
      // selectProblemsForCell serves above-tier once a tier's pool runs dry.
      // Skipping that is about the tier, not the cell.
      hasAttemptedChainNodes.mockResolvedValue(true);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      getCellProgress.mockResolvedValue({
        cell: 'string::two pointers',
        current_difficulty: 'easy', // problem 5 is Medium -- above tier
        recent_results: [false, false, false],
        consecutive_fails: 3,
      });

      await skipTooDifficult();

      expect(weakenNodeRelationshipsForSkip).not.toHaveBeenCalled();
    });

    it('weakens the transition when the cell is genuinely struggling at its own tier', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      weakenNodeRelationshipsForSkip.mockResolvedValue({ updated: 4 });
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      getCellProgress.mockResolvedValue({
        cell: 'string::two pointers',
        current_difficulty: 'medium',
        recent_results: [false, false, true, false],
        consecutive_fails: 0, // no streak -- the accuracy rule carries it
      });

      await skipTooDifficult();

      expect(weakenNodeRelationshipsForSkip).toHaveBeenCalledWith(5);
    });

    it('leaves the transition alone when the cell has no history to judge', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      getCellProgress.mockResolvedValue(null);

      await skipTooDifficult();

      expect(weakenNodeRelationshipsForSkip).not.toHaveBeenCalled();
    });

    it('backs the problem off so it cannot reappear in the next session', async () => {
      // The original complaint: a too_difficult skip left nothing persistent,
      // and selection filters only on attempted/excluded, so the problem was
      // eligible again on the very next draw.
      hasAttemptedChainNodes.mockResolvedValue(false);
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      excludeProblem.mockResolvedValue({ expires_at: '2026-09-09T00:00:00.000Z', skip_count: 1 });

      const sendResponse = makeSendResponse();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'too_difficult' },
        noDeps,
        sendResponse,
        makeFinishRequest()
      );
      await flush();

      expect(excludeProblem).toHaveBeenCalledWith(5, 'too_difficult', { backoff: true });
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ backoffUntil: '2026-09-09T00:00:00.000Z', skipCount: 1 })
      );
    });

    it('reports a permanent exclusion once the backoff ladder runs out', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      excludeProblem.mockResolvedValue({ expires_at: null, skip_count: 3 });

      const sendResponse = makeSendResponse();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'too_difficult' },
        noDeps,
        sendResponse,
        makeFinishRequest()
      );
      await flush();

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ backoffUntil: null, skipCount: 3 })
      );
    });

    it('does not back off a dont_understand skip -- that reason is not about difficulty', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, {}] });
      excludeProblem.mockClear();

      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'dont_understand' },
        noDeps,
        makeSendResponse(),
        makeFinishRequest()
      );
      await flush();

      expect(excludeProblem).not.toHaveBeenCalled();
    });

    it('handles too_difficult - always removes even last problem', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'too_difficult' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(saveSessionToStorage).toHaveBeenCalled();
    });

    it('handles too_difficult with prerequisite found', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      getCellProgress.mockResolvedValue({
        cell: 'string::two pointers',
        current_difficulty: 'medium',
        recent_results: [false, false, false],
        consecutive_fails: 3,
      });
      weakenNodeRelationshipsForSkip.mockResolvedValue({ updated: 2 });
      const prereq = { title: 'Easier Problem', leetcode_id: 50 };
      findPrerequisiteProblem.mockResolvedValue(prereq);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, { leetcode_id: 6 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'too_difficult' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(weakenNodeRelationshipsForSkip).toHaveBeenCalledWith(5);
      // "too difficult" wants a smaller problem, so it asks for a scaffold.
      expect(findPrerequisiteProblem).toHaveBeenCalledWith(5, [5, 6], { mode: 'scaffold' });
      expect(saveSessionToStorage).toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, graphUpdated: true, prerequisite: prereq, replaced: true })
      );
    });

    it('handles dont_understand with prerequisite found', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      const prereq = { title: 'Prerequisite Problem', leetcode_id: 100 };
      findPrerequisiteProblem.mockResolvedValue(prereq);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, { leetcode_id: 6 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'dont_understand' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      // "don't understand" wants the same concept posed differently, not a
      // smaller problem -- the opposite ranking from too_difficult.
      expect(findPrerequisiteProblem).toHaveBeenCalledWith(5, [5, 6], { mode: 'restate' });
      expect(saveSessionToStorage).toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, prerequisite: prereq, replaced: true })
      );
    });

    it('handles dont_understand - no prerequisite, always removes even last problem', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'dont_understand' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(saveSessionToStorage).toHaveBeenCalled();
    });

    it('handles dont_understand - no prerequisite, not last problem', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      findPrerequisiteProblem.mockResolvedValue(null);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 5 }, { leetcode_id: 6 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 5, skipReason: 'dont_understand' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(saveSessionToStorage).toHaveBeenCalled();
    });

    it('handles not_relevant - always removes and weakens graph', async () => {
      hasAttemptedChainNodes.mockResolvedValue(true);
      weakenNodeRelationshipsForNotRelevant.mockResolvedValue({ updated: 5 });
      getLatestSessionByType.mockResolvedValue({ problems: [{}, {}] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 10, skipReason: 'not_relevant' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(weakenNodeRelationshipsForNotRelevant).toHaveBeenCalledWith(10);
      expect(saveSessionToStorage).toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, graphUpdated: true })
      );
    });

    it('handles not_relevant - always removes even last problem', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      getLatestSessionByType.mockResolvedValue({ problems: [{ leetcode_id: 10 }] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 10, skipReason: 'not_relevant' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(saveSessionToStorage).toHaveBeenCalled();
    });

    it('handles not_relevant - no graph weakening when no relationships', async () => {
      hasAttemptedChainNodes.mockResolvedValue(false);
      getLatestSessionByType.mockResolvedValue({ problems: [{}, {}] });

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 10, skipReason: 'not_relevant' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(weakenNodeRelationshipsForNotRelevant).not.toHaveBeenCalled();
      expect(saveSessionToStorage).toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, graphUpdated: false })
      );
    });

    it('sends error response when async logic throws', async () => {
      hasAttemptedChainNodes.mockRejectedValue(new Error('db down'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleSkipProblem(
        { leetcodeId: 1, skipReason: 'other' },
        noDeps,
        sendResponse,
        finishRequest
      );
      await flush();

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'db down' })
      );
      expect(finishRequest).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // handleGetAllProblems
  // -----------------------------------------------------------------------
  describe('handleGetAllProblems', () => {
    it('resolves with all problems', async () => {
      const problems = [{ id: 1 }, { id: 2 }];
      ProblemService.getAllProblems.mockResolvedValue(problems);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetAllProblems({}, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ success: true, data: problems });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('sends error on rejection', async () => {
      ProblemService.getAllProblems.mockRejectedValue(new Error('fail'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetAllProblems({}, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ error: 'Failed to retrieve problems' });
    });
  });

  // -----------------------------------------------------------------------
  // handleGetLibraryRecall
  // -----------------------------------------------------------------------
  describe('handleGetLibraryRecall', () => {
    it('resolves with the recall summary', async () => {
      const summary = { attemptedCount: 3, averageRecall: 0.8, slippingCount: 1 };
      ProblemService.getLibraryRecall.mockResolvedValue(summary);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetLibraryRecall({}, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ success: true, data: summary });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('sends the error message on rejection', async () => {
      ProblemService.getLibraryRecall.mockRejectedValue(new Error('db down'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetLibraryRecall({}, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'db down' });
      expect(finishRequest).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // handleGetProblemById
  // -----------------------------------------------------------------------
  describe('handleGetProblemById', () => {
    it('returns problem data on success', async () => {
      const data = { id: 42, title: 'Two Sum' };
      getProblemWithOfficialDifficulty.mockResolvedValue(data);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetProblemById({ problemId: 42 }, noDeps, sendResponse, finishRequest);
      await flush();

      expect(getProblemWithOfficialDifficulty).toHaveBeenCalledWith(42);
      expect(sendResponse).toHaveBeenCalledWith({ success: true, data });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('returns error on failure', async () => {
      getProblemWithOfficialDifficulty.mockRejectedValue(new Error('not found'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetProblemById({ problemId: 999 }, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'not found' });
    });
  });

  // -----------------------------------------------------------------------
  // handleGetProblemAttemptStats
  // -----------------------------------------------------------------------
  describe('handleGetProblemAttemptStats', () => {
    it('returns stats on success', async () => {
      const stats = { attempts: 3, solved: true };
      AttemptsService.getProblemAttemptStats.mockResolvedValue(stats);

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetProblemAttemptStats({ problemId: 42 }, noDeps, sendResponse, finishRequest);
      await flush();

      expect(AttemptsService.getProblemAttemptStats).toHaveBeenCalledWith(42);
      expect(sendResponse).toHaveBeenCalledWith({ success: true, data: stats });
      expect(finishRequest).toHaveBeenCalled();
    });

    it('returns error on failure', async () => {
      AttemptsService.getProblemAttemptStats.mockRejectedValue(new Error('stats fail'));

      const sendResponse = makeSendResponse();
      const finishRequest = makeFinishRequest();
      handleGetProblemAttemptStats({ problemId: 1 }, noDeps, sendResponse, finishRequest);
      await flush();

      expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'stats fail' });
    });
  });

  // -----------------------------------------------------------------------
  // problemHandlers registry
  // -----------------------------------------------------------------------
  describe('problemHandlers registry', () => {
    it('maps all handler names to functions', () => {
      expect(Object.keys(problemHandlers)).toEqual([
        'getProblemByDescription',
        'countProblemsByBoxLevel',
        'getLibraryRecall',
        'addProblem',
        'problemSubmitted',
        'skipProblem',
        'getAllProblems',
        'getProblemById',
        'getProblemAttemptStats',
      ]);

      Object.values(problemHandlers).forEach((fn) => {
        expect(typeof fn).toBe('function');
      });
    });
  });
});
