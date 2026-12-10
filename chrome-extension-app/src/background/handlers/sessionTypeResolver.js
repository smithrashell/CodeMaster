/**
 * Session Type Resolver
 *
 * The single place the interview cadence is applied to an unqualified session
 * request. The content script used to decide for itself, attaching
 * `session_type: interviewMode` to every getOrCreateSession call whenever
 * `interviewFrequency !== 'manual'` — which forced EVERY session into interview
 * mode rather than one per cadence, and meant shouldCreateInterviewSession's
 * answer was never consulted on the path that actually creates sessions.
 *
 * Only the background has both the settings and the database the cadence
 * depends on, so the decision lives here.
 */

import { StorageService } from "../../shared/services/storage/storageService.js";
import { SessionService } from "../../shared/services/session/sessionService.js";
import { InterviewService } from "../../shared/services/session/interviewService.js";
import { shouldCreateInterviewSession } from "../../shared/services/session/sessionInterviewHelpers.js";

/**
 * Whether the manual-mode interview banner may interrupt right now.
 *
 * Only when there is nothing in flight — a completed session, or one started
 * but not yet attempted. Someone mid-session with attempts recorded keeps
 * working.
 * @returns {Promise<boolean>}
 */
async function canOfferInterviewChoice() {
  const existingSession = await SessionService.resumeSession('standard');
  if (!existingSession || existingSession.status === 'completed') return true;

  return (
    existingSession.status === 'in_progress' &&
    (!existingSession.attempts || existingSession.attempts.length === 0)
  );
}

/**
 * Decides what an unqualified getOrCreateSession request should produce.
 *
 * @returns {Promise<{sessionType: string, showBanner?: boolean}>}
 *   `showBanner` asks the caller to respond with a null session so the content
 *   script offers the manual interview/standard choice.
 */
export async function resolveAutoSessionType() {
  const settings = await StorageService.getSettings();
  const interviewMode = settings?.interviewMode;

  if (!interviewMode || interviewMode === 'disabled') {
    return { sessionType: 'standard' };
  }

  // A locked mode is not offered at all: no banner and no cadence-created
  // interview. (SessionService.getOrCreateSession enforces the same lock for
  // explicit requests; this keeps the banner from offering what it would refuse.)
  const { allowed } = await InterviewService.isModeAllowed(interviewMode);
  if (!allowed) {
    return { sessionType: 'standard' };
  }


  if (settings.interviewFrequency === 'manual') {
    if (await canOfferInterviewChoice()) {
      return { sessionType: 'standard', showBanner: true };
    }
    console.log('📋 Skipping interview banner - user has active session with attempts');
    return { sessionType: 'standard' };
  }

  const interviewDue = await shouldCreateInterviewSession(settings.interviewFrequency, interviewMode);
  console.log(
    `🕐 Interview cadence '${settings.interviewFrequency}': ${interviewDue ? 'due' : 'not due'}`
  );

  return { sessionType: interviewDue ? interviewMode : 'standard' };
}
