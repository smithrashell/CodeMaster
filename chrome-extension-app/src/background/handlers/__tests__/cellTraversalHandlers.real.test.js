/**
 * cellTraversalHandlers.real.test.js
 *
 * Tests for all exported handler functions in cellTraversalHandlers.js.
 * CellTraversalService is mocked.
 */

jest.mock('../../../shared/services/cells/cellTraversalService.js', () => ({
  CellTraversalService: {
    getCellTraversalState: jest.fn(),
    setNextCellOverride: jest.fn(),
    clearNextCellOverride: jest.fn(),
    getCellAttemptLog: jest.fn(),
    getNodeAttemptLog: jest.fn(),
    getAttemptedProblemStatus: jest.fn(),
  },
}));

import { CellTraversalService } from '../../../shared/services/cells/cellTraversalService.js';
import { cellTraversalHandlers } from '../cellTraversalHandlers.js';

function makeCallbacks() {
  return { sendResponse: jest.fn(), finishRequest: jest.fn() };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('getCellTraversalState', () => {
  it('sends the resolved state wrapped in result, then finishes the request', async () => {
    const state = { activeCells: [], upNextCandidates: [], grid: [] };
    CellTraversalService.getCellTraversalState.mockResolvedValue(state);
    const { sendResponse, finishRequest } = makeCallbacks();

    const returnedTrue = cellTraversalHandlers.getCellTraversalState({}, {}, sendResponse, finishRequest);
    expect(returnedTrue).toBe(true);
    await Promise.resolve().then().then(); // flush the promise chain

    expect(sendResponse).toHaveBeenCalledWith({ result: state });
    expect(finishRequest).toHaveBeenCalled();
  });

  it('sends an error message on failure', async () => {
    CellTraversalService.getCellTraversalState.mockRejectedValue(new Error('boom'));
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.getCellTraversalState({}, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(sendResponse).toHaveBeenCalledWith({ error: 'boom' });
    expect(finishRequest).toHaveBeenCalled();
  });
});

describe('setNextCellOverride', () => {
  it('passes request.fromCell/toCell through and sends the result', async () => {
    CellTraversalService.setNextCellOverride.mockResolvedValue({
      fromCell: 'array::counting',
      toCell: 'array::two pointers',
    });
    const { sendResponse, finishRequest } = makeCallbacks();
    const request = { fromCell: 'array::counting', toCell: 'array::two pointers' };

    cellTraversalHandlers.setNextCellOverride(request, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(CellTraversalService.setNextCellOverride).toHaveBeenCalledWith('array::counting', 'array::two pointers');
    expect(sendResponse).toHaveBeenCalledWith({
      result: { fromCell: 'array::counting', toCell: 'array::two pointers' },
    });
    expect(finishRequest).toHaveBeenCalled();
  });

  it('sends an error message when the override is illegal', async () => {
    CellTraversalService.setNextCellOverride.mockRejectedValue(new Error('not an adjacent cell'));
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.setNextCellOverride(
      { fromCell: 'array::counting', toCell: 'trie::recursion' },
      {},
      sendResponse,
      finishRequest
    );
    await Promise.resolve().then().then();

    expect(sendResponse).toHaveBeenCalledWith({ error: 'not an adjacent cell' });
    expect(finishRequest).toHaveBeenCalled();
  });
});

describe('clearNextCellOverride', () => {
  it('passes request.fromCell through, clears, and sends a cleared confirmation', async () => {
    CellTraversalService.clearNextCellOverride.mockResolvedValue(undefined);
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.clearNextCellOverride({ fromCell: 'array::counting' }, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(CellTraversalService.clearNextCellOverride).toHaveBeenCalledWith('array::counting');
    expect(sendResponse).toHaveBeenCalledWith({ result: { cleared: true } });
    expect(finishRequest).toHaveBeenCalled();
  });
});

describe('getCellAttemptLog', () => {
  it('passes request.cell through and sends the resolved log', async () => {
    const log = [{ id: 41, title: 'First Missing Positive', difficulty: 'Hard', success: true, attemptDate: '2026-01-01T00:00:00.000Z' }];
    CellTraversalService.getCellAttemptLog.mockResolvedValue(log);
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.getCellAttemptLog({ cell: 'array::counting' }, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(CellTraversalService.getCellAttemptLog).toHaveBeenCalledWith('array::counting');
    expect(sendResponse).toHaveBeenCalledWith({ result: log });
    expect(finishRequest).toHaveBeenCalled();
  });

  it('sends an error message on failure', async () => {
    CellTraversalService.getCellAttemptLog.mockRejectedValue(new Error('boom'));
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.getCellAttemptLog({ cell: 'array::counting' }, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(sendResponse).toHaveBeenCalledWith({ error: 'boom' });
    expect(finishRequest).toHaveBeenCalled();
  });
});

describe('getNodeAttemptLog', () => {
  it('passes request.nodeId/nodeType through and sends the resolved log', async () => {
    const log = [{ id: 11, title: 'Container With Most Water', difficulty: 'Medium', success: true, attemptDate: '2026-01-02T00:00:00.000Z' }];
    CellTraversalService.getNodeAttemptLog.mockResolvedValue(log);
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.getNodeAttemptLog({ nodeId: 'array', nodeType: 'ds' }, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(CellTraversalService.getNodeAttemptLog).toHaveBeenCalledWith('array', 'ds');
    expect(sendResponse).toHaveBeenCalledWith({ result: log });
    expect(finishRequest).toHaveBeenCalled();
  });

  it('sends an error message on failure', async () => {
    CellTraversalService.getNodeAttemptLog.mockRejectedValue(new Error('boom'));
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.getNodeAttemptLog({ nodeId: 'array', nodeType: 'ds' }, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(sendResponse).toHaveBeenCalledWith({ error: 'boom' });
    expect(finishRequest).toHaveBeenCalled();
  });
});

describe('getAttemptedProblemStatus', () => {
  it('sends the resolved status map wrapped in result, then finishes the request', async () => {
    const status = { '1': true, '2': false };
    CellTraversalService.getAttemptedProblemStatus.mockResolvedValue(status);
    const { sendResponse, finishRequest } = makeCallbacks();

    const returnedTrue = cellTraversalHandlers.getAttemptedProblemStatus({}, {}, sendResponse, finishRequest);
    expect(returnedTrue).toBe(true);
    await Promise.resolve().then().then();

    expect(sendResponse).toHaveBeenCalledWith({ result: status });
    expect(finishRequest).toHaveBeenCalled();
  });

  it('sends an error message on failure', async () => {
    CellTraversalService.getAttemptedProblemStatus.mockRejectedValue(new Error('boom'));
    const { sendResponse, finishRequest } = makeCallbacks();

    cellTraversalHandlers.getAttemptedProblemStatus({}, {}, sendResponse, finishRequest);
    await Promise.resolve().then().then();

    expect(sendResponse).toHaveBeenCalledWith({ error: 'boom' });
    expect(finishRequest).toHaveBeenCalled();
  });
});
