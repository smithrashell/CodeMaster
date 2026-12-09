/**
 * Page-specific tour configurations
 * Each page can have its own contextual onboarding tour
 */

// Import Chrome messaging for database operations
import ChromeAPIErrorHandler from '../../../shared/services/chrome/chromeAPIErrorHandler.js';

export const PAGE_TOURS = {
  // Problem Generator Page Tour
  probgen: {
    id: "probgen_tour",
    storageKey: "probgen_tour_completed",
    steps: [
      {
        id: "probgen-welcome",
        title: "Smart Problem Selection",
        content: "Welcome to your personalized problem generator! Let's explore how CodeMaster selects the perfect problems for your learning level.",
        target: null,
        position: "center",
        highlightType: null,
        type: "feature",
      },
      {
        id: "problem-cards",
        title: "Problem Cards & Icons",
        content: "Each card shows the problem title, a difficulty badge, a NEW tag if you haven't attempted it, and an info icon explaining why it was picked.",
        target: ".cm-simple-problem-item-container, .cm-simple-problem-item",
        position: "auto",
        highlightType: "outline",
        type: "feature",
      },
      {
        id: "difficulty-system",
        title: "Difficulty Indicators",
        content: "Color-coded difficulty badges help you choose appropriate challenges. Green for easier, yellow for medium, red for harder problems.",
        target: ".cm-problem-badges, .cd-difficulty",
        position: "auto",
        highlightType: "spotlight",
        type: "feature",
      },
      {
        id: "info-icon",
        title: "Problem Info Icon",
        content: "Hover the blue 'i' icon to see why this problem was selected for you, plus similar problems. Let's see it in action!",
        target: ".cm-simple-problem-item-container:first-child .cm-problem-info-icon",
        position: "auto",
        highlightType: "spotlight",
        type: "feature",
        forceHover: true,
        hoverTarget: ".cm-simple-problem-item-container:first-child",
        expandedTarget: ".cm-simple-problem-item-container:first-child div[style*='maxHeight']"
      },
      {
        id: "new-badge",
        title: "NEW Problem Badge",
        content: "The 'NEW' badge indicates problems you haven't attempted yet - perfect for expanding your experience!",
        // Any NEW badge in the list, not just the first problem's: the first
        // problem often has attempt history and so no badge. If none exist the
        // step is skipped automatically (see useSkipMissingTarget).
        target: ".cm-simple-problem-item-container .cm-new-tag",
        position: "auto",
        highlightType: "spotlight",
        type: "feature",
      },
      {
        id: "difficulty-badge", 
        title: "Difficulty Level Badge",
        content: "Color-coded difficulty badges help you choose appropriate challenges. Green for Easy, yellow for Medium, red for Hard problems.",
        target: ".cm-simple-problem-item-container:first-child .cd-difficulty",
        position: "auto",
        highlightType: "spotlight", 
        type: "feature",
      },
      {
        id: "select-problem",
        title: "Choose Your Challenge",
        content: "Now you know the indicators! Click any problem to open it on LeetCode, where CodeMaster shows its strategy primers and lets you start an attempt.",
        target: ".cm-simple-problem-item-container, .cm-simple-problem-link",
        position: "auto", 
        highlightType: "outline",
        type: "interaction",
      },
    ],
  },

  // Problem Details Page Tour
  probtime: {
    id: "probtime_tour",
    storageKey: "probtime_tour_completed",
    steps: [
      {
        id: "problem-analysis-hub",
        title: "Problem Analysis Hub",
        content: "This is where you analyze problems before solving. CodeMaster provides tailored strategies and insights for each problem's unique patterns.",
        target: null,
        position: "center",
        highlightType: null,
        type: "feature",
      },
      {
        id: "problem-metadata",
        title: "Problem Information",
        content: "See the problem's difficulty, your successful and total attempts, and when you last attempted and solved it.",
        target: ".problem-info, .difficulty, .acceptance, [class*='meta'], [class*='stat']",
        position: "auto",
        highlightType: "outline",
        type: "feature",
      },
      {
        id: "strategy-tags-overview",
        title: "Concept Primers",
        content: "Each problem shows the data structures and techniques it draws on. This is CodeMaster's core learning system - let's explore how it works!",
        target: ".tag-strategy-simple-grid, .tag-strategy-container",
        position: "auto",
        highlightType: "outline",
        type: "strategy",
      },
      {
        id: "individual-tag-focus",
        title: "Individual Concept Primers",
        content: "Each button reveals a tailored primer for that concept. Click one to see the recognition cue and strategy behind it.",
        target: ".tag-strategy-simple-grid .tag-strategy-button:first-child",
        position: "auto",
        highlightType: "spotlight",
        type: "strategy"
      },
      {
        id: "expand-tag-demo",
        title: "Concepts Section Overview",
        content: "This section previews the concepts each problem draws on. Click any button to see its primer before you start solving.",
        target: "#tour-tag-strategy-section",
        position: "auto",
        highlightType: "outline",
        type: "strategy"
      },
      {
        id: "solution-approaches",
        title: "Solution Approaches",
        content: "This is the problem's verified solution chain: the optimal approach plus any alternatives, with their time and space trade-offs. Before you solve it, opening one counts as a hint (recorded, not scored); afterward it's free.",
        // Absent in full-interview mode and for problems without a classified
        // chain; the step is then skipped automatically (useSkipMissingTarget).
        target: "#tour-solution-approaches-section",
        position: "auto",
        highlightType: "outline",
        type: "strategy",
      },
      {
        id: "timer-launch",
        title: "Ready to Solve?",
        content: "When you've reviewed the strategies, click New Attempt to open the timer page, then press Start. You'll get progressive hints and timing controls.",
        target: "[class*='timer'], [class*='start'], button[class*='primary'], .start-button",
        position: "auto",
        highlightType: "spotlight",
        type: "interaction",
      },
    ],
  },

  // Timer Page Tour
  timer: {
    id: "timer_tour",
    storageKey: "timer_tour_completed",
    steps: [
      {
        id: "solving-mode-active",
        title: "Solving Mode Active",
        content: "Welcome to solving mode! You're now timed and have access to CodeMaster's smart assistance features. Let's explore your solving toolkit.",
        target: null,
        position: "center",
        highlightType: null,
        type: "timer",
      },
      {
        id: "timer-display",
        title: "Timer & Progress",
        content: "Your solving time is tracked here. The timer helps you understand your problem-solving patterns and improve over time.",
        target: ".timer, .time-display, [class*='time'], [class*='timer']",
        position: "auto",
        highlightType: "outline",
        type: "timer",
      },
      {
        id: "hint-system-complete",
        title: "Smart Hint System",
        content: "Stuck? Hints are a ladder revealed one rung at a time: Structure, then Technique, then Target complexity, then Approach. Reveal only what you need. Interview modes limit hints (2 in interview-like, none in full interview).",
        target: "#smart-popover-hints",
        position: "auto",
        highlightType: "spotlight",
        type: "strategy",
        requiresMenuOpen: true, // Menu should be open when this step shows
        requiresInteraction: true,
        autoTriggerSelector: "#floating-hint-button",
        interactionType: "hint-open",
        requiresHintOpen: true, // Hint panel should remain open for this step
      },
      {
        id: "solving-controls",
        title: "Timer Controls",
        content: "Use these controls to pause when you need a break, resume when ready, or complete your attempt. CodeMaster tracks everything to help you improve!",
        target: ".timer-controls, .control-buttons, [class*='control'], .pause, .resume, .complete",
        position: "auto",
        highlightType: "outline",
        type: "timer",
      },
    ],
  },

  // Statistics Page Tour
  probstat: {
    id: "probstat_tour",
    storageKey: "probstat_tour_completed",
    steps: [
      {
        id: "analytics-overview",
        title: "Your Learning Analytics",
        content: "Here's your learning progress! Box levels show how well each problem is remembered: boxes 1-5 are still being learned, and boxes 6-8 are mastered and only reviewed every few months. Next to your total problem count you'll also see predicted recall - the average chance you'd remember a problem if tested today - and how many have slipped below 70%.",
        target: null,
        position: "center",
        highlightType: null,
        type: "feature",
      },
    ],
  },

  // Dashboard/App Tour: removed. Dashboard onboarding is handled by WelcomeModal.

  // Settings Page Tour
  settings: {
    id: "settings_tour",
    storageKey: "settings_tour_completed",
    steps: [
      {
        id: "welcome-settings",
        title: "Welcome to Settings",
        content: "Let's walk through the key controls to customize your CodeMaster experience. Each setting affects how you practice and learn.",
        target: null,
        position: "center",
        highlightType: null,
        type: "feature",
      },
      {
        id: "adaptive-sessions",
        title: "Adaptive Sessions Toggle",
        content: "This toggle controls whether CodeMaster automatically adjusts your sessions. When ON (blue), sessions adapt based on performance. When OFF, you get manual control over session settings.",
        target: "#tour-settings-adaptive",
        position: "right",
        highlightType: "spotlight",
        type: "feature",
      },
      {
        id: "time-limits-control",
        title: "Time Limits",
        content: "Choose your timing preference: Auto (intelligent timing), Off (no time pressure), or Fixed (specific time limits). This is locked while an interview mode is on, since the mode sets the timer.",
        target: "#tour-settings-time-limits",
        position: "right",
        highlightType: "outline",
        type: "feature",
      },
      {
        id: "interview-mode",
        title: "Interview Mode",
        content: "🎯 Practice under interview conditions! Disabled = normal learning, Practice = limited hints, Interview = strict timing and no hints. Full interviews unlock once your accuracy and readiness thresholds are met.",
        target: "#tour-settings-interview",
        position: "right",
        highlightType: "spotlight",
        type: "feature",
      },
      {
        id: "reminders-toggle",
        title: "Practice Reminders",
        content: "Reminders unlock once CodeMaster has learned your practice habits, so this switch may be greyed out at first. After that, turn it on and choose which kinds you want: streak alerts, cadence reminders, weekly goal check-ins, or a gentle nudge when you've been away.",
        target: "#tour-settings-reminders",
        position: "right",
        highlightType: "outline",
        type: "feature",
      },
      {
        id: "save-button",
        title: "Save Your Settings",
        content: "🚨 Click Save to apply your changes! Your settings won't take effect until you save them. The blue button ensures all preferences are stored.",
        target: "#save-settings-button",
        position: "right",
        highlightType: "spotlight",
        type: "action",
      },
    ],
  },
};

/**
 * Get tour configuration for a specific page
 */
export function getTourConfig(pageId) {
  return PAGE_TOURS[pageId] || null;
}

/**
 * Check if a page tour has been completed
 */
export async function isPageTourCompleted(pageId) {
  const config = getTourConfig(pageId);
  if (!config) return true;
  
  try {
    const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: 'checkPageTourStatus',
      pageId: pageId
    });
    return response;
  } catch (error) {
    console.error(`Error checking page tour status for ${pageId}:`, error);
    return false; // Default to not completed on error
  }
}

/**
 * Mark a page tour as completed
 */
export async function markPageTourCompleted(pageId) {
  try {
    const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: 'markPageTourCompleted',
      pageId: pageId
    });
    return response;
  } catch (error) {
    console.error(`Error marking page tour completed for ${pageId}:`, error);
    throw error;
  }
}

/**
 * Reset a page tour (for testing)
 */
export async function resetPageTour(pageId) {
  try {
    const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: 'resetPageTour',
      pageId: pageId
    });
    return response;
  } catch (error) {
    console.error(`Error resetting page tour for ${pageId}:`, error);
    throw error;
  }
}