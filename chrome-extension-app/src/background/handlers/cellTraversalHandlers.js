import { CellTraversalService } from "../../shared/services/cells/cellTraversalService.js";

/**
 * cellTraversalHandlers — Chrome messaging surface for the DS×Technique cell
 * grid (FocusAreasSelector). See docs/traversal-algorithm-spec.md and
 * cellTraversalService.js for the underlying assembly/state logic.
 */
export const cellTraversalHandlers = {
  getCellTraversalState: (_request, _dependencies, sendResponse, finishRequest) => {
    CellTraversalService.getCellTraversalState()
      .then((result) => sendResponse({ result }))
      .catch((error) => sendResponse({ error: error.message }))
      .finally(finishRequest);
    return true;
  },

  setNextCellOverride: (request, _dependencies, sendResponse, finishRequest) => {
    CellTraversalService.setNextCellOverride(request.fromCell, request.toCell)
      .then((result) => sendResponse({ result }))
      .catch((error) => sendResponse({ error: error.message }))
      .finally(finishRequest);
    return true;
  },

  clearNextCellOverride: (request, _dependencies, sendResponse, finishRequest) => {
    CellTraversalService.clearNextCellOverride(request.fromCell)
      .then(() => sendResponse({ result: { cleared: true } }))
      .catch((error) => sendResponse({ error: error.message }))
      .finally(finishRequest);
    return true;
  },

  getCellAttemptLog: (request, _dependencies, sendResponse, finishRequest) => {
    CellTraversalService.getCellAttemptLog(request.cell)
      .then((result) => sendResponse({ result }))
      .catch((error) => sendResponse({ error: error.message }))
      .finally(finishRequest);
    return true;
  },

  getNodeAttemptLog: (request, _dependencies, sendResponse, finishRequest) => {
    CellTraversalService.getNodeAttemptLog(request.nodeId, request.nodeType)
      .then((result) => sendResponse({ result }))
      .catch((error) => sendResponse({ error: error.message }))
      .finally(finishRequest);
    return true;
  },

  getAttemptedProblemStatus: (_request, _dependencies, sendResponse, finishRequest) => {
    CellTraversalService.getAttemptedProblemStatus()
      .then((result) => sendResponse({ result }))
      .catch((error) => sendResponse({ error: error.message }))
      .finally(finishRequest);
    return true;
  },
};
