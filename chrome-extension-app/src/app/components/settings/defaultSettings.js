// Default settings configuration
export const DEFAULT_SETTINGS = {
  adaptive: true,
  sessionLength: 'auto', // Auto mode lets algorithm decide (3-12 problems based on performance)
  numberofNewProblemsPerSession: 2,
  limit: "off",
  // Shape must match what sessionHabitLearning.checkConsistencyAlerts reads —
  // it gates on `enabled` then each named reminder type.
  reminder: {
    enabled: false,
    streakAlerts: false,
    cadenceNudges: false,
    weeklyGoals: false,
    reEngagement: false
  },
  theme: "light",
  focusAreas: [],
  timerDisplay: "mm:ss",
  breakReminders: { enabled: false, interval: 25 },
  notifications: { sound: false, browser: false, visual: true },
  display: {
    sidebarWidth: "normal",
    cardSpacing: "comfortable",
    autoCollapseSidebar: true,
    chartStyle: "modern",
    chartColorScheme: "blue",
    chartAnimations: true,
    showGridLines: true,
    showChartLegends: true,
    defaultTimeRange: "30d",
    maxDataPoints: 50,
    autoRefreshData: true,
    showEmptyDataPoints: false
  },
  interviewMode: "disabled",
  interviewReadinessThreshold: 0.8,
  interviewFrequency: "manual"
};