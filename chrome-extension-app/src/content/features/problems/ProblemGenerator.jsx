import logger from "../../../shared/utils/logging/logger.js";
import { useState, useRef } from "react";
import "../../css/probrec.css";
import Header from "../../components/navigation/header";
import { useNav } from "../../../shared/provider/navprovider";
import ChromeAPIErrorHandler from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import { usePageTour } from "../../components/onboarding/usePageTour";
import { useAnimatedClose } from "../../../shared/hooks/useAnimatedClose";
import { ProblemGeneratorContent } from "./ProblemGeneratorComponents.jsx";
import {
  useSettingsManager,
  useSessionManagement,
  useSessionLoader,
  useSessionCacheListener
} from "./ProblemGeneratorHooks.js";

function ProbGen() {
  const { isAppOpen, setIsAppOpen } = useNav();
  const { shouldRender, isClosing } = useAnimatedClose(isAppOpen);
  const [problems, setProblems] = useState([]);
  // Tracked only so useSessionCacheListener can debounce repeat cache-clear
  // messages; the session type it used to influence is now resolved in the
  // background, so nothing reads the value here.
  const [_cacheClearedRecently, setCacheClearedRecently] = useState(false);

  const sessionCreationAttempted = useRef(false);
  const lastSettingsHash = useRef(null);

  const { showTour: showPageTour } = usePageTour();

  const { settings, settingsLoaded, settingsLoading } = useSettingsManager();

  const {
    sessionData,
    setSessionData,
    showInterviewBanner,
    setShowInterviewBanner,
    showRegenerationBanner,
    setShowRegenerationBanner,
    isRegenerating,
    handleInterviewChoice,
    handleRegularChoice,
    handleRegenerateSession
  } = useSessionManagement(settings, settingsLoaded, sessionCreationAttempted, lastSettingsHash, setProblems);

  const { sessionLoading, triggerSessionLoad } = useSessionLoader({
    settings,
    settingsLoaded,
    sessionCreationAttempted,
    lastSettingsHash,
    setProblems,
    setSessionData,
    setShowInterviewBanner,
    setShowRegenerationBanner
  });

  useSessionCacheListener(
    { setSessionData, setProblems, setShowInterviewBanner, setShowRegenerationBanner },
    sessionCreationAttempted,
    setCacheClearedRecently,
    triggerSessionLoad
  );

  const handleClose = () => {
    setIsAppOpen(false);
  };

  const handleLinkClick = (problem) => {
    setShowRegenerationBanner(false);

    if (showPageTour) {
      ChromeAPIErrorHandler.sendMessageWithRetry({
        type: 'markPageTourCompleted',
        pageId: 'probgen'
      }).catch(error => {
        logger.warn('Failed to mark page tour completed:', error);
      });
    }

    // Storage is already updated when session is created/loaded (in processSessionResponse)
    // Just navigate to the problem page
    window.location.href =
      problem.leetcode_address ||
      `https://leetcode.com/problems/${problem.slug}/description/`;
  };

  // NOTE: We use CSS display:none instead of returning null to prevent unmounting.
  // This preserves session/problem state when the sidebar is closed and reopened.
  return (
    <div
      id="cm-mySidenav"
      className={`cm-sidenav problink${isClosing ? ' cm-closing' : ''}`}
      style={{ display: shouldRender ? 'flex' : 'none' }}
    >
      <Header title="Generator" onClose={handleClose} />
      <div className="cm-sidenav__content">
        <ProblemGeneratorContent
          sessionData={sessionData}
          showRegenerationBanner={showRegenerationBanner}
          handleRegenerateSession={handleRegenerateSession}
          settingsLoading={settingsLoading}
          settingsLoaded={settingsLoaded}
          sessionLoading={sessionLoading}
          isRegenerating={isRegenerating}
          problems={problems}
          showInterviewBanner={showInterviewBanner}
          settings={settings}
          handleInterviewChoice={handleInterviewChoice}
          handleRegularChoice={handleRegularChoice}
          onLinkClick={handleLinkClick}
        />
      </div>
    </div>
  );
}

export default ProbGen;
