import { HintInteractionService } from "../../shared/services/hints/hintInteractionService.js";
import { checkDatabaseForProblem } from "../../shared/db/stores/problems.js";

/**
 * Enriches a hint interaction with the learner's Leitner state for the problem.
 *
 * Two bugs used to make this a no-op. It looked the problem up with
 * `getProblem`, which reads the `problems` store by its uuid primary key, but a
 * hint interaction's `problem_id` is the LEETCODE id — so the lookup always
 * missed. And it wrote `boxLevel`/`problemDifficulty` in camelCase while
 * `saveHintInteraction` reads `box_level`/`problem_difficulty`, so even a
 * successful lookup was discarded. Difficulty is no longer enriched here at
 * all: hintAttribution.js resolves it from the bundled classification, which is
 * authoritative and costs no DB read.
 *
 * The `getInteractionsByProblem`/`getInteractionsBySession`/`getInteractionStats`
 * handlers that used to sit alongside `saveHintInteraction` are gone. They
 * called `HintInteractionService.getInteractionsByProblem` and friends, which
 * are module-level imports of the STORE functions and were never properties of
 * the service object — every one would have thrown "not a function". Nothing
 * ever sent those message types; the dashboard imports the store functions
 * directly (dashboardCoreHelpers.js, dashboardLearningEfficiencyHelpers.js).
 */
async function enrichWithBoxLevel(interactionData) {
  const leetcodeId = interactionData.problem_id;
  if (leetcodeId === undefined || leetcodeId === null || leetcodeId === "unknown") {
    return interactionData;
  }

  try {
    const problem = await checkDatabaseForProblem(leetcodeId);
    if (!problem) return interactionData;
    return { ...interactionData, box_level: problem.box || 1 };
  } catch (error) {
    console.warn("Could not enrich hint interaction with problem context:", error);
    return interactionData;
  }
}

export const hintHandlers = {
  saveHintInteraction: (request, _dependencies, sendResponse, finishRequest) => {
    const interactionData = request.interactionData || request.data;
    console.log("Saving hint interaction from content script", {
      hasData: !!request.data,
      hasInteractionData: !!request.interactionData,
      problemId: interactionData?.problem_id
    });

    enrichWithBoxLevel(interactionData)
      .then((enriched) =>
        HintInteractionService.saveHintInteraction(enriched, request.sessionContext || {})
      )
      .then((interaction) => sendResponse({ interaction }))
      .catch((error) => {
        console.error("Background script failed to save hint interaction:", error);
        sendResponse({ error: error.message });
      })
      .finally(finishRequest);
    return true;
  }
};
