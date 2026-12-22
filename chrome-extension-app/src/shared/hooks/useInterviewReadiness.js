import { useState, useEffect } from "react";
import { debug, component, fallback } from "../utils/logging/logger.js";

/**
 * Full Interview is locked unless readiness says otherwise. Anything short of an
 * explicit `fullInterviewUnlocked: true` (still loading, timed out, errored)
 * counts as locked, matching how the background enforces it.
 * @param {Object|null|undefined} readiness - result of useInterviewReadiness
 * @returns {boolean}
 */
export function isFullInterviewLocked(readiness) {
  return readiness?.fullInterviewUnlocked !== true;
}

/** Shown, and enforced, whenever readiness cannot be determined. */
const UNKNOWN_READINESS = {
  interviewLikeUnlocked: false,
  fullInterviewUnlocked: false,
};

/**
 * Hook for checking interview mode readiness and capabilities.
 * Used by both content script settings and app dashboard settings.
 *
 * Fails closed: until the background answers, and on any timeout or error,
 * Full Interview reads as locked.
 *
 * @param {Object} settings - Current user settings object
 * @returns {Object} Interview readiness state and capabilities
 */
export function useInterviewReadiness(settings) {
  const [readiness, setReadiness] = useState({
    ...UNKNOWN_READINESS,
    reasoning: "Checking interview readiness..."
  });

  useEffect(() => {
    const checkReadiness = () => {
      component("useInterviewReadiness", "🎯 Checking interview readiness", { hasSettings: !!settings });

      try {
        if (typeof chrome !== "undefined" && chrome.runtime) {
          debug("🎯 useInterviewReadiness - Chrome runtime available, sending message");

          // Set timeout to prevent hanging
          const timeout = setTimeout(() => {
            fallback("🎯 useInterviewReadiness - Interview readiness check timed out, keeping Full Interview locked");
            setReadiness({
              ...UNKNOWN_READINESS,
              reasoning: "Could not check interview readiness (timed out). Reopen settings to try again."
            });
          }, 3000);

          chrome.runtime.sendMessage(
            { type: "getInterviewReadiness" },
            (response) => {
              clearTimeout(timeout);
              debug("🎯 useInterviewReadiness - Interview readiness response", { response, error: chrome.runtime.lastError });
              if (response && !chrome.runtime.lastError) {
                setReadiness(response);
              } else {
                fallback("🎯 useInterviewReadiness - No readiness response, keeping Full Interview locked");
                setReadiness({
                  ...UNKNOWN_READINESS,
                  reasoning: "Could not check interview readiness. Reopen settings to try again."
                });
              }
            }
          );
        } else {
          fallback("🎯 useInterviewReadiness - Chrome runtime not available, keeping Full Interview locked");
          setReadiness({
            ...UNKNOWN_READINESS,
            reasoning: "Interview readiness is only available inside the extension."
          });
        }
      } catch (error) {
        fallback("🎯 useInterviewReadiness - Error checking readiness", { error });
        setReadiness({
          ...UNKNOWN_READINESS,
          reasoning: "Could not check interview readiness."
        });
      }
    };

    if (settings) {
      checkReadiness();
    }
  }, [settings]);

  return readiness;
}
