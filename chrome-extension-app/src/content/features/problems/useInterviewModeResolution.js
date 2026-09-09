/**
 * Resolves which interview mode the current problem is being attempted under.
 *
 * Route state carries it when navigating inside the app; a full page load
 * (window.location.href) loses that, so it falls back to chrome.storage's
 * `currentInterviewMode` and then to the active session.
 *
 * The `resolved` flag is the point of this hook. Both fallbacks are async, so
 * before they land the mode is merely UNKNOWN — and every consumer reads a
 * missing sessionType as "not an interview", the permissive answer. Callers
 * must withhold reveal surfaces until `resolved` is true, or a full-interview
 * problem paints its solution approaches for a frame on every page load.
 */

import { useEffect, useState } from "react";
import logger from "../../../shared/utils/logging/logger.js";

export const useInterviewModeResolution = (routeSessionType, routeInterviewConfig) => {
  const [storedInterviewMode, setStoredInterviewMode] = useState(null);
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    // Route state carries the mode directly — nothing to wait for.
    if (routeSessionType || routeInterviewConfig) {
      setResolved(true);
      return;
    }

    chrome.storage.local.get(['currentInterviewMode'], (result) => {
      if (result.currentInterviewMode && result.currentInterviewMode.sessionType) {
        logger.info('ProblemDetail: Loaded interview mode from storage:', result.currentInterviewMode);
        setStoredInterviewMode(result.currentInterviewMode);
        setResolved(true);
        return;
      }

      logger.info('ProblemDetail: Storage empty, fetching active session from background');
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        setResolved(true);
        return;
      }

      chrome.runtime.sendMessage({ type: 'getActiveSession' }, (response) => {
        if (response?.session) {
          const sessionInfo = {
            sessionType: response.session.session_type || 'standard',
            interviewConfig: response.session.interviewConfig || null
          };
          logger.info('ProblemDetail: Loaded interview mode from active session:', sessionInfo);
          setStoredInterviewMode(sessionInfo);
          chrome.storage.local.set({ currentInterviewMode: sessionInfo });
        }
        // Resolved either way: no active session means no interview constraints.
        setResolved(true);
      });
    });
  }, [routeSessionType, routeInterviewConfig]);

  // Registered unconditionally — completing a session clears
  // currentInterviewMode back to standard, and this is what lifts the interview
  // restrictions without a reload.
  useEffect(() => {
    const handleStorageChange = (changes, areaName) => {
      if (areaName === 'local' && changes.currentInterviewMode) {
        logger.info('ProblemDetail: Interview mode changed in storage:', changes.currentInterviewMode.newValue);
        setStoredInterviewMode(changes.currentInterviewMode.newValue);
        setResolved(true);
      }
    };

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChange);
      return () => {
        chrome.storage.onChanged.removeListener(handleStorageChange);
      };
    }
  }, []);

  const interviewConfig = routeInterviewConfig || storedInterviewMode?.interviewConfig || null;
  const sessionType = routeSessionType || storedInterviewMode?.sessionType || null;

  return {
    interviewConfig,
    sessionType,
    isInterviewMode: !!sessionType && sessionType !== 'standard',
    interviewModeResolved: resolved
  };
};
