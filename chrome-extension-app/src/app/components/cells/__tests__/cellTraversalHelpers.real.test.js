jest.mock('../../../../shared/services/chrome/chromeAPIErrorHandler.js', () => ({
  ChromeAPIErrorHandler: {
    sendMessageWithRetry: jest.fn(),
  },
}));
jest.mock('../../../../shared/utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { renderHook, act, waitFor } from '@testing-library/react';
import { ChromeAPIErrorHandler } from '../../../../shared/services/chrome/chromeAPIErrorHandler.js';
import {
  formatNodeName,
  useCellTraversalState,
  loadCellTraversalState,
  applyNextCellOverride,
  clearNextCellOverride,
  useCellTraversalLifecycle,
} from '../cellTraversalHelpers.js';

function makeSetters(overrides = {}) {
  return {
    setTraversalState: jest.fn(),
    setLoading: jest.fn(),
    setError: jest.fn(),
    setApplyingOverride: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('formatNodeName', () => {
  it('capitalizes each word and replaces dashes/underscores/spaces uniformly', () => {
    expect(formatNodeName('two pointers')).toBe('Two Pointers');
    expect(formatNodeName('doubly-linked list')).toBe('Doubly Linked List');
    expect(formatNodeName('binary_search')).toBe('Binary Search');
  });

  it('returns an empty string for falsy input', () => {
    expect(formatNodeName('')).toBe('');
    expect(formatNodeName(null)).toBe('');
    expect(formatNodeName(undefined)).toBe('');
  });

  it('renders the direct-cell sentinel "none" as "Direct"', () => {
    expect(formatNodeName('none')).toBe('Direct');
  });
});

describe('useCellTraversalState', () => {
  it('initializes with loading true, no traversal state, and no error', () => {
    const { result } = renderHook(() => useCellTraversalState());

    expect(result.current.loading).toBe(true);
    expect(result.current.traversalState).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.applyingOverride).toBe(false);
  });
});

describe('loadCellTraversalState', () => {
  it('sets the traversal state on success and clears loading', async () => {
    const state = { activeCells: [], upNextCandidates: [], grid: [] };
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({ result: state });
    const setters = makeSetters();

    await loadCellTraversalState(setters);

    expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalledWith({ type: 'getCellTraversalState' });
    expect(setters.setTraversalState).toHaveBeenCalledWith(state);
    expect(setters.setLoading).toHaveBeenCalledWith(false);
    expect(setters.setError).toHaveBeenCalledWith(null);
  });

  it('sets an error when the response has no result', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({});
    const setters = makeSetters();

    await loadCellTraversalState(setters);

    expect(setters.setError).toHaveBeenCalledWith(expect.stringMatching(/failed/i));
    expect(setters.setTraversalState).not.toHaveBeenCalled();
  });

  it('sets an error when the Chrome message rejects', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockRejectedValue(new Error('boom'));
    const setters = makeSetters();

    await loadCellTraversalState(setters);

    expect(setters.setError).toHaveBeenCalledWith(expect.stringMatching(/failed/i));
    expect(setters.setLoading).toHaveBeenCalledWith(false);
  });
});

describe('applyNextCellOverride', () => {
  it('sends setNextCellOverride then reloads state on success', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry
      .mockResolvedValueOnce({ result: { fromCell: 'array::counting', toCell: 'array::two pointers' } })
      .mockResolvedValueOnce({ result: { activeCells: [], upNextCandidates: [], grid: [] } });
    const setters = makeSetters();

    await applyNextCellOverride('array::counting', 'array::two pointers', setters);

    expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenNthCalledWith(1, {
      type: 'setNextCellOverride',
      fromCell: 'array::counting',
      toCell: 'array::two pointers',
    });
    expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenNthCalledWith(2, { type: 'getCellTraversalState' });
    expect(setters.setApplyingOverride).toHaveBeenCalledWith(true);
    expect(setters.setApplyingOverride).toHaveBeenCalledWith(false);
  });

  it('sets an error and does not reload when the override write fails', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({});
    const setters = makeSetters();

    await applyNextCellOverride('array::counting', 'array::two pointers', setters);

    expect(setters.setError).toHaveBeenCalledWith(expect.stringMatching(/failed/i));
    expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalledTimes(1);
  });
});

describe('clearNextCellOverride', () => {
  it('sends clearNextCellOverride with fromCell then reloads state', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry
      .mockResolvedValueOnce({ result: { cleared: true } })
      .mockResolvedValueOnce({ result: { activeCells: [], upNextCandidates: [], grid: [] } });
    const setters = makeSetters();

    await clearNextCellOverride('array::counting', setters);

    expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenNthCalledWith(1, {
      type: 'clearNextCellOverride',
      fromCell: 'array::counting',
    });
    expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenNthCalledWith(2, { type: 'getCellTraversalState' });
  });
});

describe('useCellTraversalLifecycle', () => {
  it('loads exactly once on mount', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: { activeCells: [], upNextCandidates: [], grid: [] },
    });
    const setters = makeSetters();

    renderHook(() => useCellTraversalLifecycle(setters));

    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalledTimes(1));
  });

  it('reloads when a cm:attempt-recorded event fires', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: { activeCells: [], upNextCandidates: [], grid: [] },
    });
    const setters = makeSetters();

    renderHook(() => useCellTraversalLifecycle(setters));
    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalledTimes(1));

    act(() => {
      window.dispatchEvent(new Event('cm:attempt-recorded'));
    });

    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalledTimes(2));
  });
});
