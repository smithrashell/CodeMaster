

import { getStrategyForTag, isStrategyDataLoaded } from "../../shared/db/stores/strategy_data.js";
import { getAllFromStore, getRecord, addRecord, updateRecord, deleteRecord } from "../../shared/db/core/common.js";
import { getRelatedProblems } from "../../shared/db/stores/relatedProblemSelection.js";

export const strategyHandlers = {
  getStrategyForTag: (request, _dependencies, sendResponse, finishRequest) => {
    console.log(`Getting strategy for tag "${request.tag}"`);
    (async () => {
      try {
        const strategy = await getStrategyForTag(request.tag);
        console.log(`Strategy result for "${request.tag}":`, strategy ? "FOUND" : "NOT FOUND");
        sendResponse({ status: "success", data: strategy });
      } catch (error) {
        console.error(`Strategy error for "${request.tag}":`, error);
        sendResponse({ status: "error", error: error.message });
      }
    })().finally(finishRequest);
    return true;
  },

  getStrategiesForTags: (request, _dependencies, sendResponse, finishRequest) => {
    console.log(`Getting strategies for tags:`, request.tags);
    (async () => {
      try {
        const strategies = {};
        await Promise.all(
          request.tags.map(async (tag) => {
            try {
              const strategy = await getStrategyForTag(tag);
              if (strategy) {
                strategies[tag] = strategy;
              }
            } catch (error) {
              console.error(`Error getting strategy for "${tag}":`, error);
            }
          })
        );

        console.log(`Bulk strategies result:`, Object.keys(strategies));
        sendResponse({ status: "success", data: strategies });
      } catch (error) {
        console.error(`Bulk strategies error:`, error);
        sendResponse({ status: "error", error: error.message });
      }
    })().finally(finishRequest);
    return true;
  },

  isStrategyDataLoaded: (_request, _dependencies, sendResponse, finishRequest) => {
    console.log(`Handling isStrategyDataLoaded request`);
    (async () => {
      try {
        const loaded = await isStrategyDataLoaded();
        console.log(`Strategy data loaded result:`, loaded);
        sendResponse({ status: "success", data: loaded });
      } catch (error) {
        console.error(`Strategy data check error:`, error);
        sendResponse({ status: "error", error: error.message });
      }
    })().finally(finishRequest);
    return true;
  },

  getSimilarProblems: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        console.log("getSimilarProblems: Starting relatedness search...");

        const similarProblems = await getRelatedProblems(request.problemId, {
          limit: request.limit || 5,
        });

        console.log("getSimilarProblems: Found", similarProblems.length, "related problems");
        sendResponse({ similarProblems });
      } catch (error) {
        console.error("getSimilarProblems error:", error);
        sendResponse({ similarProblems: [] });
      }
    })().finally(finishRequest);
    return true;
  },

  DATABASE_OPERATION: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        const { operation, params } = request;
        console.log(`DATABASE_OPERATION: ${operation} on ${params.storeName}`, params);

        let result;
        switch (operation) {
          case "getRecord":
            result = await getRecord(params.storeName, params.id);
            break;
          case "addRecord":
            result = await addRecord(params.storeName, params.record);
            break;
          case "updateRecord":
            console.log(`Updating record ${params.id} in ${params.storeName}:`, params.record);
            result = await updateRecord(params.storeName, params.id, params.record);
            console.log(`Update completed for ${params.id}:`, result);
            break;
          case "deleteRecord":
            result = await deleteRecord(params.storeName, params.id);
            break;
          case "getAllFromStore":
            result = await getAllFromStore(params.storeName);
            break;
          default:
            throw new Error(`Unknown database operation: ${operation}`);
        }

        console.log(`DATABASE_OPERATION result:`, result);
        sendResponse({ data: result });
      } catch (error) {
        console.error(`Database proxy error for ${request.operation}:`, error);
        sendResponse({ error: error.message });
      }
    })().finally(finishRequest);
    return true;
  }
};
