import { ProblemService } from "../../shared/services/problem/problemService.js";
import { AttemptsService } from "../../shared/services/attempts/attemptsService.js";
import { getProblemWithOfficialDifficulty } from "../../shared/db/stores/problems.js";
import {
  weakenNodeRelationshipsForSkip,
  weakenNodeRelationshipsForNotRelevant,
  hasAttemptedChainNodes,
} from "../../shared/db/stores/node_relationships.js";
import { findPrerequisiteProblem } from "../../shared/db/stores/relatedProblemSelection.js";
import { SessionService } from "../../shared/services/session/sessionService.js";
import { getLatestSessionByType, saveSessionToStorage } from "../../shared/db/stores/sessions.js";
import { excludeProblem } from "../../shared/db/stores/excludedProblems.js";
import { getCellProgress, isCellStruggling, DIFFICULTY_ORDER } from "../../shared/db/stores/cell_progress.js";
import { getProblemClassification, getProblemMetadata } from "../../shared/constants/masteryNodes.js";
import { normalizeProblem } from "../../shared/services/problem/problemNormalizer.js";

export function handleGetProblemByDescription(request, _dependencies, sendResponse, finishRequest) {
  console.log(
    "🧼 getProblemByDescription:",
    request.description,
    request.slug
  );
  ProblemService.getProblemByDescription(
    request.description,
    request.slug
  )
    .then(r => sendResponse({ success: true, ...r }))
    .catch((error) => {
      console.error("❌ Error in getProblemByDescription:", error);
      sendResponse({ error: error.message || "Problem not found" });
    })
    .finally(finishRequest);
  return true;
}

export function handleCountProblemsByBoxLevel(request, _dependencies, sendResponse, finishRequest) {
  const countProblemsPromise = request.forceRefresh ?
    ProblemService.countProblemsByBoxLevelWithRetry({ priority: "high" }) :
    ProblemService.countProblemsByBoxLevel();

  countProblemsPromise
    .then((counts) => {
      console.log("📊 Background: Problem counts retrieved", counts);
      sendResponse({ success: true, data: counts });
    })
    .catch((error) => {
      console.error("❌ Background: Error counting problems by box level:", error);
      sendResponse({ error: error.message });
    })
    .finally(finishRequest);
  return true;
}

export function handleGetLibraryRecall(_request, _dependencies, sendResponse, finishRequest) {
  ProblemService.getLibraryRecall()
    .then((data) => sendResponse({ success: true, data }))
    .catch((error) => {
      console.error("❌ Background: Error computing library recall:", error);
      sendResponse({ success: false, error: error.message });
    })
    .finally(finishRequest);
  return true;
}

export function handleAddProblem(request, _dependencies, sendResponse, finishRequest) {
  ProblemService.addOrUpdateProblemWithRetry(
    request.contentScriptData,
    sendResponse
  )
    .catch((error) => {
      console.error('[ERROR]', new Date().toISOString(), '- Error adding problem:', error);
      sendResponse({ error: "Failed to add problem: " + error.message });
    })
    .finally(finishRequest);
  return true;
}

// Broadcasts problemSubmitted to all open tabs — content scripts use this to refresh navigation state.
export function handleProblemSubmitted(_request, _dependencies, sendResponse, finishRequest) {
  console.log("🔄 Problem submitted - notifying all content scripts to refresh");
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      // Only send to tabs that might have content scripts (http/https URLs)
      if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
        chrome.tabs.sendMessage(tab.id, { type: "problemSubmitted" }, (_response) => {
          // Ignore errors from tabs without content scripts
          if (chrome.runtime.lastError) {
            console.log(`ℹ️ Tab ${tab.id} doesn't have content script:`, chrome.runtime.lastError.message);
          } else {
            console.log(`✅ Notified tab ${tab.id} about problem submission`);
          }
        });
      }
    });
  });
  sendResponse({ success: true, message: "Problem submission notification sent" });
  finishRequest();
  return true;
}

async function removeFromSession(session, leetcodeId, replacement = null) {
  session.problems = session.problems.filter(p => p.leetcode_id !== leetcodeId);
  if (replacement) {
    const normalized = normalizeProblem({
      ...replacement,
      selectionReason: {
        type: 'prerequisite',
        details: { skippedProblemId: leetcodeId },
        shortText: 'Prerequisite',
        fullText: 'Easier problem to help understand skipped concept'
      }
    }, 'prerequisite');
    session.problems.push(normalized);
  }
  await saveSessionToStorage(session, true);
}

async function checkPostSkipCompletion(session, result) {
  if (!session) return;

  if ((session.problems?.length || 0) === 0) {
    console.warn(`⚠️ Session empty after skip - this should not happen, session may need attention`);
    result.sessionEmpty = true;
  }

  // Always runs — session must be finalized even if the problems list is now empty.
  const completionResult = await SessionService.checkAndCompleteSession(session.id);
  if (Array.isArray(completionResult) && completionResult.length === 0) {
    console.log(`✅ Session completed after skip - all remaining problems were already attempted`);
    result.sessionCompleted = true;
  }
}

/**
 * @param {string} [mode] - "scaffold" (too difficult: needs a smaller problem)
 *   or "restate" (don't understand: needs the same concept posed differently).
 *   The two reasons want opposite things and used to share one ranking.
 */
async function findAndReplaceWithPrerequisite(leetcodeId, session, result, mode = "scaffold") {
  const excludeIds = session.problems?.map(p => p.leetcode_id) || [];
  const prerequisite = await findPrerequisiteProblem(leetcodeId, excludeIds, { mode });
  if (prerequisite) {
    result.prerequisite = prerequisite;
    result.replaced = true;
    console.log(`🎓 Found prerequisite: ${prerequisite.title}`);
    await removeFromSession(session, leetcodeId, prerequisite);
    console.log(`✅ Replaced problem ${leetcodeId} with prerequisite ${prerequisite.leetcode_id || prerequisite.id}`);
  } else {
    await removeFromSession(session, leetcodeId);
    console.log(`✅ Removed problem ${leetcodeId} from session`);
  }
}

/**
 * Whether a skip is evidence about the TRANSITION into this cell, or just
 * about the one problem.
 *
 * The node-relationship penalty is transition-scoped, so it should only fire
 * when the cell itself is going badly. Two ways a skip fails to be evidence
 * about the cell:
 *   - the cell is fine (isCellStruggling) -- one hard problem in a cell you
 *     are otherwise clearing says nothing about the transition;
 *   - the problem was served ABOVE the cell's current tier, which
 *     selectProblemsForCell does once the tier's own pool is exhausted. That
 *     skip is about the tier running dry, not about the cell.
 * @param {number} leetcodeId
 * @returns {Promise<boolean>}
 */
async function skipReflectsOnCell(leetcodeId) {
  const cell = getProblemClassification({ id: Number(leetcodeId) })?.cell;
  if (!cell) return false;

  const cellProgress = await getCellProgress(cell);
  if (!isCellStruggling(cellProgress)) return false;

  const difficulty = getProblemMetadata({ id: Number(leetcodeId) })?.difficulty;
  const servedTier = DIFFICULTY_ORDER.indexOf(String(difficulty || "").toLowerCase());
  const cellTier = DIFFICULTY_ORDER.indexOf(cellProgress?.current_difficulty);
  if (servedTier > -1 && cellTier > -1 && servedTier > cellTier) return false;

  return true;
}

// All skip reasons remove the problem — they differ only in graph effects and prerequisite search.
async function applySkipReasonEffects(skipReason, leetcodeId, session, result, hasRelationships) {
  switch (skipReason) {
    case 'too_difficult': {
      if (hasRelationships && await skipReflectsOnCell(leetcodeId)) {
        const weakenResult = await weakenNodeRelationshipsForSkip(leetcodeId);
        result.graphUpdated = weakenResult.updated > 0;
        console.log(`📉 Graph updated: ${weakenResult.updated} node relationships weakened`);
      } else {
        console.log(`🎯 Skip scoped to problem ${leetcodeId} — cell is healthy, transition untouched`);
      }
      // Back the problem off rather than burying it. Without this the skip
      // left nothing persistent at all -- selection filters on "attempted" and
      // "excluded", a skipped problem is in neither, so it was eligible again
      // on the very next draw.
      const backoff = await excludeProblem(leetcodeId, 'too_difficult', { backoff: true });
      result.backoffUntil = backoff.expires_at;
      result.skipCount = backoff.skip_count;
      console.log(
        backoff.expires_at
          ? `⏳ Backed off problem ${leetcodeId} until ${backoff.expires_at} (skip #${backoff.skip_count})`
          : `🚫 Problem ${leetcodeId} excluded permanently after skip #${backoff.skip_count}`
      );
      await findAndReplaceWithPrerequisite(leetcodeId, session, result);
      break;
    }

    case 'dont_understand':
      // "The problem statement or concept is unclear" -- the concept isn't out
      // of reach, it isn't landing. A same-chain problem in the same cell is
      // the goal here, not a failure: dropping a concept would change the
      // subject rather than clarify it. No backoff either -- the problem isn't
      // the issue, so it stays eligible.
      await findAndReplaceWithPrerequisite(leetcodeId, session, result, "restate");
      break;

    case 'gave_up':
      // Attempted and out of reach: permanent, no graph penalty -- the attempt
      // history already carries the evidence, and this is a verdict on the
      // problem, not on the transition into its cell.
      await excludeProblem(leetcodeId, 'gave_up');
      await removeFromSession(session, leetcodeId);
      console.log(`🏳️ Problem ${leetcodeId} given up and permanently excluded`);
      break;

    case 'not_relevant':
      if (hasRelationships) {
        const weakenResult = await weakenNodeRelationshipsForNotRelevant(leetcodeId);
        result.graphUpdated = weakenResult.updated > 0;
        console.log(`🚫 Graph updated: ${weakenResult.updated} node relationships weakened for not-relevant`);
      }
      await excludeProblem(leetcodeId, 'not_relevant');
      await removeFromSession(session, leetcodeId);
      console.log(`✅ Removed problem ${leetcodeId} from session`);
      break;

    default:
      // "other" — no graph effect, just remove
      await removeFromSession(session, leetcodeId);
      console.log(`✅ Removed problem ${leetcodeId} from session`);
  }
}

/**
 * Skip reasons and their effects (all reasons remove the problem from the session):
 * - too_difficult:   weaken graph relationships + search for a prerequisite replacement
 * - dont_understand: search for a prerequisite replacement (no graph penalty)
 * - not_relevant:    weaken ALL graph connections permanently + write to excluded_problems store + remove
 * - gave_up:         permanent exclusion after an attempt (also stops reviews), no graph effects
 * - other:           remove only
 *
 * Free skip: problems whose chain nodes have no attempt history skip graph effects entirely.
 */
export function handleSkipProblem(request, _dependencies, sendResponse, finishRequest) {
  const leetcodeId = request.leetcodeId;
  const VALID_SKIP_REASONS = ['too_difficult', 'dont_understand', 'not_relevant', 'gave_up', 'other'];
  const skipReason = VALID_SKIP_REASONS.includes(request.skipReason) ? request.skipReason : 'other';

  if (!leetcodeId) {
    console.error("❌ skipProblem called without valid leetcodeId");
    sendResponse({ error: "Invalid problem ID" });
    finishRequest();
    return true;
  }

  console.log(`⏭️ Skipping problem ${leetcodeId} - Reason: ${skipReason}`);

  (async () => {
    try {
      const result = {
        success: true,
        message: "Problem skipped successfully",
        skipReason,
        prerequisite: null,
        graphUpdated: false,
        freeSkip: false
      };

      const hasRelationships = await hasAttemptedChainNodes(leetcodeId);
      result.freeSkip = !hasRelationships;

      const session = await getLatestSessionByType(null, 'in_progress');

      if (!session && skipReason === 'gave_up') {
        // A review can be attempted outside a session; the exclusion is what matters.
        await excludeProblem(leetcodeId, 'gave_up');
        sendResponse(result);
        return;
      }

      if (!session) {
        console.error("❌ No active session found for skip operation");
        sendResponse({ error: "No active session" });
        return;
      }

      await applySkipReasonEffects(skipReason, leetcodeId, session, result, hasRelationships);

      // Re-fetch: remaining problems may all now be attempted, which should complete the session.
      const postSkipSession = await getLatestSessionByType(null, 'in_progress');
      await checkPostSkipCompletion(postSkipSession, result);

      sendResponse(result);
    } catch (error) {
      console.error("❌ Error in skipProblem handler:", error);
      sendResponse({ error: error.message });
    } finally {
      finishRequest();
    }
  })();

  return true;
}

export function handleGetAllProblems(_request, _dependencies, sendResponse, finishRequest) {
  ProblemService.getAllProblems()
    .then(data => sendResponse({ success: true, data }))
    .catch(() => sendResponse({ error: "Failed to retrieve problems" }))
    .finally(finishRequest);
  return true;
}

export function handleGetProblemById(request, _dependencies, sendResponse, finishRequest) {
  getProblemWithOfficialDifficulty(request.problemId)
    .then((problemData) => sendResponse({ success: true, data: problemData }))
    .catch((error) => {
      console.error("❌ Error getting problem by ID:", error);
      sendResponse({ success: false, error: error.message });
    })
    .finally(finishRequest);
  return true;
}

export function handleGetProblemAttemptStats(request, _dependencies, sendResponse, finishRequest) {
  AttemptsService.getProblemAttemptStats(request.problemId)
    .then((stats) => sendResponse({ success: true, data: stats }))
    .catch((error) => {
      console.error("❌ Error getting problem attempt stats:", error);
      sendResponse({ success: false, error: error.message });
    })
    .finally(finishRequest);
  return true;
}

export const problemHandlers = {
  'getProblemByDescription': handleGetProblemByDescription,
  'countProblemsByBoxLevel': handleCountProblemsByBoxLevel,
  'getLibraryRecall': handleGetLibraryRecall,
  'addProblem': handleAddProblem,
  'problemSubmitted': handleProblemSubmitted,
  'skipProblem': handleSkipProblem,
  'getAllProblems': handleGetAllProblems,
  'getProblemById': handleGetProblemById,
  'getProblemAttemptStats': handleGetProblemAttemptStats,
};
