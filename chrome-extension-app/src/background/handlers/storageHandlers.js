/**
 * Storage and Settings Message Handlers
 * Extracted from messageRouter.js
 */

import { StorageService } from "../../shared/services/storage/storageService.js";
import {
  backupIndexedDB,
  getBackupFile,
  createDownloadableBackup,
  getBackupableStoreNames,
  restoreIndexedDB,
} from "../../shared/db/migrations/backupDB.js";
import { getWelcomeBackStrategy, createDiagnosticSession, processDiagnosticResults, createAdaptiveRecalibrationSession, processAdaptiveSessionCompletion } from "../../shared/services/schedule/recalibrationService.js";
import { adaptiveLimitsService } from "../../shared/services/attempts/adaptiveLimitsService.js";

/** Focus areas compared as a set — reordering the same cells is not a change. */
function sameFocusAreas(a, b) {
  const left = [...(a || [])].sort();
  const right = [...(b || [])].sort();
  return left.length === right.length && left.every((value, i) => value === right[i]);
}

/**
 * Records WHEN the user last changed their focus areas, so
 * checkSessionStaleness can offer to regenerate a session whose problems were
 * picked for the old ones.
 *
 * `focusAreasLastChanged` was previously declared in the default settings and
 * cleared after a regeneration, but never actually written by anything — so
 * that half of the staleness check could never fire and changing focus areas
 * mid-session silently kept serving the old selection.
 *
 * Stamped here rather than inside StorageService.setSettings because the
 * SYSTEM also rewrites focusAreas (tagServicesHelpers graduates mastered nodes
 * and auto-adds new ones). Stamping those would flag the running session as
 * stale immediately after an attempt. Only writes arriving over Chrome
 * messaging — i.e. from a settings UI — count as the user changing their mind.
 *
 * @param {Object} incoming - settings as submitted by the UI
 * @returns {Promise<Object>} the settings to persist
 */
async function stampFocusAreaChange(incoming) {
  if (!Array.isArray(incoming?.focusAreas)) return incoming;

  try {
    const current = await StorageService.getSettings();
    if (sameFocusAreas(current?.focusAreas, incoming.focusAreas)) return incoming;

    console.log("🎯 Focus areas changed by user - flagging existing sessions as stale");
    return { ...incoming, focusAreasLastChanged: new Date().toISOString() };
  } catch (error) {
    // Never block a settings save on this; worst case the user isn't offered
    // a regeneration they could have used.
    console.warn("Could not compare focus areas, leaving change flag untouched:", error);
    return incoming;
  }
}

export const storageHandlers = {
  backupIndexedDB: (_request, _dependencies, sendResponse, _finishRequest) => {
    console.log("Starting backup process...");
    backupIndexedDB()
      .then(() => {
        console.log("Backup completed.");
        sendResponse({ message: "Backup successful" });
      })
      .catch((error) => {
        console.error("Backup error:", error);
        sendResponse({ error: error.message });
      });
    return true;
  },

  getBackupFile: (_request, _dependencies, sendResponse, _finishRequest) => {
    console.log("Retrieving backup file...");
    getBackupFile()
      .then((backup) => {
        console.log("Backup file retrieved.");
        sendResponse({ backup });
      })
      .catch((error) => {
        console.error("Error getting backup file:", error);
        sendResponse({ error: error.message });
      });
    return true;
  },

  getBackupableStoreNames: (_request, _dependencies, sendResponse, finishRequest) => {
    getBackupableStoreNames()
      .then((storeNames) => sendResponse({ status: "success", storeNames }))
      .catch((error) => {
        console.error("Error listing backupable stores:", error);
        sendResponse({ status: "error", message: error.message });
      })
      .finally(finishRequest);
    return true;
  },

  createSelectiveBackup: (request, _dependencies, sendResponse, finishRequest) => {
    createDownloadableBackup(request.storeNames)
      .then((backup) => sendResponse({ status: "success", backup }))
      .catch((error) => {
        console.error("Error creating selective backup:", error);
        sendResponse({ status: "error", message: error.message });
      })
      .finally(finishRequest);
    return true;
  },

  restoreFromBackupFile: (request, _dependencies, sendResponse, finishRequest) => {
    restoreIndexedDB(request.backupData, request.storeNames)
      .then((result) => sendResponse({ status: "success", ...result }))
      .catch((error) => {
        console.error("Error restoring from backup:", error);
        sendResponse({ status: "error", message: error.message });
      })
      .finally(finishRequest);
    return true;
  },

  setStorage: (request, _dependencies, sendResponse, finishRequest) => {
    StorageService.set(request.key, request.value)
      .then(sendResponse)
      .finally(finishRequest);
    return true;
  },

  getStorage: (request, _dependencies, sendResponse, finishRequest) => {
    StorageService.get(request.key)
      .then(sendResponse)
      .finally(finishRequest);
    return true;
  },

  removeStorage: (request, _dependencies, sendResponse, finishRequest) => {
    StorageService.remove(request.key)
      .then(sendResponse)
      .finally(finishRequest);
    return true;
  },

  /**
   * Settings written from a settings UI. This is the only path a USER-initiated
   * settings change takes — the system's own focus-area rotation
   * (tagServicesHelpers' auto-add/graduation) calls StorageService.setSettings
   * directly and deliberately bypasses this, so it never marks sessions stale
   * mid-session.
   */
  setSettings: (request, _dependencies, sendResponse, finishRequest) => {
    stampFocusAreaChange(request.message)
      .then((settings) =>
        StorageService.setSettings(settings).then((result) => ({ result, settings }))
      )
      .then(({ result, settings: newSettings }) => {
        // Clear adaptiveLimitsService cache so new settings take effect immediately
        // This fixes the bug where timer limit changes weren't being applied
        adaptiveLimitsService.clearCache();
        console.log("Settings saved - cleared adaptiveLimitsService cache for immediate effect");

        if (chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({
            settings: newSettings
          }, () => {
            if (chrome.runtime.lastError) {
              console.warn("Failed to sync settings to Chrome storage:", chrome.runtime.lastError.message);
            }
          });

          // Update currentInterviewMode when interview settings change
          // This ensures Timer and ProblemDetail pages reflect the correct mode
          if (newSettings?.interviewMode) {
            const isInterviewEnabled = newSettings.interviewMode !== 'disabled';
            const interviewInfo = {
              sessionType: isInterviewEnabled ? newSettings.interviewMode : 'standard',
              interviewConfig: null // Will be populated when session is created
            };
            chrome.storage.local.set({ currentInterviewMode: interviewInfo }, () => {
              console.log("Updated currentInterviewMode from settings change:", interviewInfo);
            });
          }
        }
        sendResponse(result);
      })
      .catch((error) => {
        console.error("Failed to save settings:", error);
        sendResponse({ status: "error", message: error.message });
      })
      .finally(finishRequest);
    return true;
  },

  getSettings: (_request, _dependencies, sendResponse, finishRequest) => {
    StorageService.getSettings().then(sendResponse).finally(finishRequest);
    return true;
  },

  getSessionState: (_request, _dependencies, sendResponse, finishRequest) => {
    StorageService.getSessionState("session_state")
      .then(sendResponse)
      .finally(finishRequest);
    return true;
  },

  getWelcomeBackStrategy: (_request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        const dismissed = await StorageService.get('welcome_back_dismissed');
        const today = new Date().toISOString().split('T')[0];

        if (dismissed && dismissed.timestamp && dismissed.timestamp.startsWith(today)) {
          console.log(`Welcome back modal dismissed today (${today}), skipping`);
          sendResponse({ type: 'normal' });
          finishRequest();
          return;
        }

        const pendingRecalibration = await StorageService.get('pending_adaptive_recalibration');
        if (pendingRecalibration) {
          console.log('Adaptive recalibration already in progress, skipping welcome back modal');
          sendResponse({ type: 'normal' });
          finishRequest();
          return;
        }

        const daysSinceLastUse = await StorageService.getDaysSinceLastActivity();
        const strategy = getWelcomeBackStrategy(daysSinceLastUse);
        sendResponse(strategy);
      } catch (error) {
        console.error("Error getting welcome back strategy:", error);
        sendResponse({ type: 'normal' });
      } finally {
        finishRequest();
      }
    })();
    return true;
  },

  dismissWelcomeBack: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        await StorageService.set('welcome_back_dismissed', {
          timestamp: request.timestamp,
          daysSinceLastUse: request.daysSinceLastUse
        });
        await StorageService.updateLastActivityDate();

        console.log(`Welcome back modal dismissed (${request.daysSinceLastUse} days gap)`);
        sendResponse({ status: 'success' });
      } catch (error) {
        console.error("Error dismissing welcome back modal:", error);
        sendResponse({ status: 'error', message: error.message });
      } finally {
        finishRequest();
      }
    })();
    return true;
  },

  recordRecalibrationChoice: (_request, _dependencies, sendResponse, finishRequest) => {
    (() => {
      try {
        sendResponse({ status: 'success' });
      } catch (error) {
        console.error("Error recording recalibration choice:", error);
        sendResponse({ status: 'error', message: error.message });
      } finally {
        finishRequest();
      }
    })();
    return true;
  },

  createDiagnosticSession: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        const result = await createDiagnosticSession({
          problemCount: request.problemCount || 5,
          daysSinceLastUse: request.daysSinceLastUse || 0
        });

        await StorageService.set('pending_diagnostic_session', {
          problems: result.problems,
          metadata: result.metadata,
          createdAt: new Date().toISOString()
        });
        await StorageService.updateLastActivityDate();

        console.log(`Diagnostic session created with ${result.problems.length} problems`);
        sendResponse({
          status: 'success',
          problemCount: result.problems.length,
          metadata: result.metadata
        });
      } catch (error) {
        console.error("Error creating diagnostic session:", error);
        sendResponse({ status: 'error', message: error.message });
      } finally {
        finishRequest();
      }
    })();
    return true;
  },

  processDiagnosticResults: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        const result = await processDiagnosticResults({
          sessionId: request.sessionId,
          attempts: request.attempts
        });

        console.log(`Diagnostic results processed: ${result.summary.accuracy}% accuracy`);
        sendResponse({
          status: 'success',
          recalibrated: result.recalibrated,
          summary: result.summary
        });
      } catch (error) {
        console.error("Error processing diagnostic results:", error);
        sendResponse({ status: 'error', message: error.message });
      } finally {
        finishRequest();
      }
    })();
    return true;
  },

  createAdaptiveRecalibrationSession: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        const result = await createAdaptiveRecalibrationSession({
          daysSinceLastUse: request.daysSinceLastUse || 0
        });
        await StorageService.updateLastActivityDate();

        console.log(`Adaptive recalibration session enabled: ${result.message}`);
        sendResponse(result);
      } catch (error) {
        console.error("Error creating adaptive recalibration session:", error);
        sendResponse({ status: 'error', message: error.message });
      } finally {
        finishRequest();
      }
    })();
    return true;
  },

  processAdaptiveSessionCompletion: (request, _dependencies, sendResponse, finishRequest) => {
    (async () => {
      try {
        const result = await processAdaptiveSessionCompletion({
          sessionId: request.sessionId,
          accuracy: request.accuracy,
          totalProblems: request.totalProblems
        });

        console.log(`Adaptive session processed: ${result.action}`);
        sendResponse(result);
      } catch (error) {
        console.error("Error processing adaptive session completion:", error);
        sendResponse({ status: 'error', message: error.message });
      } finally {
        finishRequest();
      }
    })();
    return true;
  }
};
