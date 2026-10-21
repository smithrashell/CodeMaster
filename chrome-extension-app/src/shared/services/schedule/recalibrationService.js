/**
 * Recalibration Service
 *
 * Welcome-back flows for users returning after long breaks: the strategy for a
 * given gap, a diagnostic session that samples what the user still remembers,
 * and an adaptive first session.
 *
 * There is no passive decay here. FSRS computes recall from stability and the
 * time since the last attempt whenever it is read, so a long gap already lowers
 * every problem's predicted recall and the first review after it reschedules
 * the problem; writing a second, hand-rolled decay on top would count the same
 * forgetting twice.
 */

import { StorageService } from "../storage/storageService.js";
import { openDatabase } from "../../db/core/connectionUtils.js";
import { classifyTopics, createDiagnosticSummary } from "./recalibrationHelpers.js";

/**
 * Normalize and validate box level field
 * CRITICAL FIX: Ensures box_level exists and is valid
 * @param {object} problem - Problem object
 * @returns {number} Normalized box level (defaults to 1 if missing/invalid)
 */
function getBoxLevel(problem) {
  if (!problem) return 1;

  const boxLevel = problem.box_level;

  // Validate box_level exists and is a valid number
  if (boxLevel === undefined || boxLevel === null || typeof boxLevel !== 'number' || isNaN(boxLevel)) {
    return 1; // Default to box level 1
  }

  // Ensure box level is within valid range
  return Math.max(1, Math.floor(boxLevel));
}

/**
 * Phase 2: Get welcome back strategy based on usage gap
 * Determines what type of recalibration flow to show the user
 *
 * @param {number} daysSinceLastUse - Days since user last used the app
 * @returns {object} Strategy object with type, message, and options
 */
export function getWelcomeBackStrategy(daysSinceLastUse) {
  // < 30 days: Business as usual, no special handling
  if (daysSinceLastUse < 30) {
    return { type: 'normal' };
  }

  // 30-90 days: Gentle recalibration with adaptive first session
  if (daysSinceLastUse < 90) {
    return {
      type: 'gentle_recal',
      message: "You've been away for a while. Your first session will help us recalibrate your learning path.",
      approach: 'adaptive_first_session',
      daysSinceLastUse
    };
  }

  // 90-365 days: Moderate recalibration with user choice
  if (daysSinceLastUse < 365) {
    return {
      type: 'moderate_recal',
      message: "Welcome back! Let's find your current skill level.",
      daysSinceLastUse,
      options: [
        {
          value: 'diagnostic',
          label: 'Quick Assessment (5 problems)',
          description: 'Sample key topics to quickly recalibrate',
          time: '~15 min',
          recommended: true
        },
        {
          value: 'adaptive_first_session',
          label: 'Adaptive Session',
          description: 'Learn while we recalibrate your level',
          time: '~30 min',
          recommended: false
        }
      ]
    };
  }

  // > 365 days: Major recalibration with strong diagnostic recommendation
  return {
    type: 'major_recal',
    message: "It's been a while! Let's see what you remember.",
    daysSinceLastUse,
    recommendation: 'diagnostic',
    options: [
      {
        value: 'diagnostic',
        label: '5-Minute Diagnostic (Recommended)',
        description: 'Sample problems from your previous topics to quickly recalibrate',
        time: '~15 min',
        recommended: true
      },
      {
        value: 'reset',
        label: 'Start Fresh',
        description: 'Reset progress and rebuild from scratch (keeps history for analytics)',
        time: 'immediate',
        recommended: false,
        warning: 'This will reset all box levels to 1'
      },
      {
        value: 'adaptive_first_session',
        label: 'Jump Back In',
        description: 'Start sessions immediately and adapt as we go',
        time: '~30 min',
        recommended: false
      }
    ]
  };
}

/**
 * Phase 3: Create diagnostic session to sample problems and assess retention
 *
 * Samples 5-7 problems from previously mastered topics (box level 3+) to assess
 * what the user actually remembers after a long break.
 *
 * Strategy:
 * - Include variety across difficulty levels (Easy, Medium, Hard)
 * - Sample from different topics/tags for comprehensive assessment
 * - Prefer higher box levels to test what was "mastered"
 *
 * @param {object} options - Diagnostic session options
 * @param {number} options.problemCount - Number of problems to sample (default: 5)
 * @param {number} options.daysSinceLastUse - Days since last app use
 * @returns {Promise<{sessionId: string, problems: Array, metadata: object}>}
 */
export async function createDiagnosticSession(options = {}) {
  const { problemCount = 5, daysSinceLastUse = 0 } = options;

  try {
    const db = await openDatabase();
    const transaction = db.transaction(["problems"], "readonly");
    const problemStore = transaction.objectStore("problems");
    const allProblemsRequest = problemStore.getAll();

    return new Promise((resolve, reject) => {
      allProblemsRequest.onsuccess = () => {
        const allProblems = allProblemsRequest.result;

        // Filter for mastered problems (box level 3+)
        // CRITICAL FIX: Use validated box level
        const masteredProblems = allProblems.filter(p => getBoxLevel(p) >= 3);

        if (masteredProblems.length === 0) {
          console.warn("⚠️ No mastered problems found for diagnostic session");
          reject(new Error("No mastered problems available for diagnostic assessment"));
          return;
        }

        // Sort by box level (descending) to test the "most mastered" problems
        // CRITICAL FIX: Use validated box level
        const candidatePool = [...masteredProblems].sort((a, b) => getBoxLevel(b) - getBoxLevel(a));

        // Sample problems with variety
        const selectedProblems = [];
        const seenTags = new Set();
        const seenDifficulties = new Set();

        for (const problem of candidatePool) {
          if (selectedProblems.length >= problemCount) break;

          // Try to maximize variety in tags and difficulty
          const problemTags = problem.topicTags || [];
          const difficulty = problem.difficulty || 'Medium';

          // Add problem if it adds variety OR if we still need more problems
          const addsTagVariety = problemTags.some(tag => !seenTags.has(tag));
          const addsDifficultyVariety = !seenDifficulties.has(difficulty);

          if (selectedProblems.length < 3 || addsTagVariety || addsDifficultyVariety) {
            selectedProblems.push(problem);
            problemTags.forEach(tag => seenTags.add(tag));
            seenDifficulties.add(difficulty);
          }
        }

        // Fallback: if we still don't have enough, just take the top box level problems
        while (selectedProblems.length < problemCount && candidatePool.length > selectedProblems.length) {
          const nextProblem = candidatePool[selectedProblems.length];
          if (!selectedProblems.includes(nextProblem)) {
            selectedProblems.push(nextProblem);
          }
        }

        // Create metadata for diagnostic session
        const metadata = {
          type: 'diagnostic',
          daysSinceLastUse,
          problemCount: selectedProblems.length,
          sampledFromMastered: masteredProblems.length,
          createdAt: new Date().toISOString()
        };

        resolve({
          problems: selectedProblems,
          metadata
        });
      };

      allProblemsRequest.onerror = () => {
        console.error("❌ Failed to fetch problems for diagnostic:", allProblemsRequest.error);
        reject(allProblemsRequest.error);
      };
    });
  } catch (error) {
    console.error("❌ createDiagnosticSession failed:", error);
    throw error;
  }
}

/**
 * Helper: Analyze diagnostic performance by topic/tag
 * @param {Array} attempts - Problem attempts with tags
 * @returns {{topicPerformance: Map, problemResults: Array}}
 */
function analyzeDiagnosticPerformance(attempts) {
  const topicPerformance = new Map();
  const problemResults = [];

  attempts.forEach(attempt => {
    const { problemId, success, tags = [] } = attempt;

    problemResults.push({ problemId, success });

    // Track performance per tag
    tags.forEach(tag => {
      if (!topicPerformance.has(tag)) {
        topicPerformance.set(tag, { correct: 0, total: 0 });
      }
      const perf = topicPerformance.get(tag);
      perf.total++;
      if (success) perf.correct++;
    });
  });

  return { topicPerformance, problemResults };
}

/**
 * Phase 3: Process diagnostic session results and apply recalibration
 *
 * Analyzes user performance on diagnostic problems and applies topic-based
 * recalibration (not global reset).
 *
 * Strategy:
 * - Calculate accuracy per topic/tag
 * - Report which topics held up and which need refreshing
 * - Generate retention summary for user feedback
 *
 * @param {object} diagnosticResults - Results from diagnostic session
 * @param {string} diagnosticResults.sessionId - Session ID
 * @param {Array} diagnosticResults.attempts - Problem attempts with success/failure
 * @returns {Promise<{recalibrated: boolean, summary: object}>}
 */
export async function processDiagnosticResults(diagnosticResults) {
  const { sessionId, attempts } = diagnosticResults;

  if (!attempts || attempts.length === 0) {
    console.warn("⚠️ No attempts to process for diagnostic session");
    return {
      recalibrated: false,
      summary: {
        totalProblems: 0,
        accuracy: 0,
        topicsRetained: [],
        topicsForgotten: [],
        message: "No attempts recorded"
      }
    };
  }

  try {
    // Analyze performance by topic/tag
    const { topicPerformance, problemResults } = analyzeDiagnosticPerformance(attempts);

    // Calculate overall accuracy
    const totalAttempts = attempts.length;
    const successfulAttempts = attempts.filter(a => a.success).length;
    const overallAccuracy = totalAttempts > 0 ? successfulAttempts / totalAttempts : 0;

    // Identify retained vs forgotten topics (70% threshold)
    const { topicsRetained, topicsForgotten } = classifyTopics(topicPerformance, 0.7);

    // Each diagnostic attempt was already scheduled by FSRS when it was recorded
    // (a failure collapses that problem's stability), so nothing is rewritten
    // here; the failed problems are what the summary reports as recalibrated.
    const problemsRecalibrated = problemResults.filter(result => !result.success).length;

    const summary = createDiagnosticSummary(
      overallAccuracy,
      totalAttempts,
      topicsRetained,
      topicsForgotten,
      problemsRecalibrated
    );

    // Store diagnostic results for analytics
    await StorageService.set('last_diagnostic_result', {
      sessionId,
      summary,
      completedAt: new Date().toISOString()
    });

    return {
      recalibrated: true,
      summary
    };
  } catch (error) {
    console.error("❌ processDiagnosticResults failed:", error);
    return {
      recalibrated: false,
      summary: {
        totalProblems: attempts.length,
        accuracy: 0,
        topicsRetained: [],
        topicsForgotten: [],
        message: `Error: ${error.message}`
      }
    };
  }
}

/**
 * Phase 4: Create adaptive recalibration session flag
 *
 * Instead of a separate diagnostic, the adaptive approach flags the next session
 * to track performance carefully and report how the break affected retention.
 *
 * Strategy:
 * - Flag next session as "adaptive recalibration session"
 * - Session runs normally but tracks performance metrics
 * - After session: 70%+ accuracy is on track, 40-70% needs refreshing,
 *   below 40% means relearning (FSRS has already rescheduled each attempt)
 *
 * @param {object} options - Adaptive session options
 * @param {number} options.daysSinceLastUse - Days since last app use
 * @returns {Promise<{status: string, message: string}>}
 */
export async function createAdaptiveRecalibrationSession(options = {}) {
  const { daysSinceLastUse = 0 } = options;

  try {
    // Store flag for next session to be adaptive
    await StorageService.set('pending_adaptive_recalibration', {
      daysSinceLastUse,
      createdAt: new Date().toISOString(),
      gapMagnitude: daysSinceLastUse >= 365 ? 'major' : daysSinceLastUse >= 90 ? 'moderate' : 'gentle'
    });

    return {
      status: 'success',
      message: `Adaptive recalibration enabled for next session`
    };
  } catch (error) {
    console.error("❌ createAdaptiveRecalibrationSession failed:", error);
    return {
      status: 'error',
      message: `Error: ${error.message}`
    };
  }
}

/**
 * Phase 4: Process adaptive session completion
 *
 * After user completes their first session back, summarize how well their
 * knowledge held up. Nothing is rewritten: each attempt was scheduled by FSRS
 * as it was recorded.
 *
 * @param {object} sessionData - Completed session data
 * @param {string} sessionData.sessionId - Session ID
 * @param {number} sessionData.accuracy - Overall accuracy (0-1)
 * @param {number} sessionData.totalProblems - Total problems attempted
 * @returns {Promise<{status: string, action: string, summary: object}>}
 */
export async function processAdaptiveSessionCompletion(sessionData) {
  const { sessionId, accuracy, totalProblems } = sessionData;

  try {
    // Get the adaptive session flag
    const adaptiveFlag = await StorageService.get('pending_adaptive_recalibration');

    if (!adaptiveFlag) {
      console.warn("⚠️ No adaptive recalibration flag found");
      return {
        status: 'success',
        action: 'none',
        summary: { message: 'No adaptive recalibration needed' }
      };
    }

    const { daysSinceLastUse, gapMagnitude } = adaptiveFlag;

    let action = 'on_track';
    let message = '';

    if (accuracy >= 0.7) {
      action = 'on_track';
      message = `Great performance! Your knowledge held up well after ${daysSinceLastUse} days away.`;
    } else if (accuracy >= 0.4) {
      action = 'refresh_needed';
      message = `Good effort! Some topics need refreshing, and your reviews will come back sooner.`;
    } else {
      action = 'relearning';
      message = `We'll bring your reviews back more often while you rebuild where you left off.`;
    }

    // Clear the adaptive flag
    await StorageService.set('pending_adaptive_recalibration', null);

    // Store results for analytics
    await StorageService.set('last_adaptive_result', {
      sessionId,
      accuracy,
      totalProblems,
      action,
      daysSinceLastUse,
      gapMagnitude,
      completedAt: new Date().toISOString()
    });

    return {
      status: 'success',
      action,
      summary: {
        accuracy: Math.round(accuracy * 100),
        totalProblems,
        daysSinceLastUse,
        message
      }
    };
  } catch (error) {
    console.error("❌ processAdaptiveSessionCompletion failed:", error);
    return {
      status: 'error',
      action: 'none',
      summary: { message: `Error: ${error.message}` }
    };
  }
}
