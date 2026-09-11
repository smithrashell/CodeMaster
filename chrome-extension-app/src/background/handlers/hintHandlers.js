import { HintInteractionService } from "../../shared/services/hints/hintInteractionService.js";
import { checkDatabaseForProblem } from "../../shared/db/stores/problems.js";

/**
 * Enriches a hint interaction with the learner's Leitner state for the problem.
 *
 * Looks up by `checkDatabaseForProblem`, not `getProblem` — a hint
 * interaction's `problem_id` is the LEETCODE id, and `getProblem` reads the
 * `problems` store by its internal uuid. Difficulty is not enriched here:
 * hintAttribution.js resolves it from the bundled classification instead,
 * which costs no DB read.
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
