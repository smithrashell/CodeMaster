/**
 * revealBudget — how many pre-solve reveals a problem allows, and whether they
 * are allowed at all, per interview mode.
 *
 * Shared by both pre-solve surfaces (concept primers and the solution-approach
 * reveal) so they draw on ONE allowance. `interviewConfig.primers.max` is an
 * allowance for the problem, not per widget: two components each counting to
 * their own limit would silently hand out double in interview-like mode.
 *
 * **Why this is where the restriction lives.** Hint and primer use is recorded
 * but never scored — it does not weaken mastery credit, Leitner box movement,
 * or node accuracy anywhere in the app (the only reader of `hintsUsed` outside
 * hint analytics is a session-efficiency display). Being shown "reach for a
 * hash table" is the cell system teaching the association it exists to teach.
 * So the place to make revealing the answer cost something is the mode that is
 * explicitly a test of what transferred — interview mode — not a blanket
 * refusal to show useful content while practising.
 */

export const DEFAULT_STRATEGY_LIMITS = {
  'standard': null,        // unlimited
  'interview-like': 2,     // same as the hint limit
  'full-interview': 0      // none allowed
};

/**
 * Hint-ladder allowance per mode, mirroring INTERVIEW_CONFIGS[mode].hints.max.
 * Same role as DEFAULT_STRATEGY_LIMITS: what the mode permits when the session's
 * own interviewConfig is unavailable.
 */
export const DEFAULT_HINT_LIMITS = {
  'standard': null,        // unlimited
  'interview-like': 2,
  'full-interview': 0      // none allowed
};

/**
 * @param {string|null} sessionType
 * @param {Object|null} interviewConfig
 * @param {number} strategiesUsed - reveals already spent on this problem
 * @returns {{isInterviewMode:boolean, primersAvailable:boolean, primersEncouraged:boolean, maxStrategies:number|null, strategiesRemaining:number|null, canExpandMore:boolean}}
 */
export const getInterviewModeConfig = (sessionType, interviewConfig, strategiesUsed = 0) => {
  const isInterviewMode = sessionType && sessionType !== 'standard';

  // Get max strategies: use config value if available, otherwise fall back to defaults
  const configMax = interviewConfig?.primers?.max;
  const maxStrategies = configMax !== undefined ? configMax : (DEFAULT_STRATEGY_LIMITS[sessionType] ?? null);

  // Permission follows the MODE NAME, never the mere presence of a config blob.
  // `interviewConfig?.primers?.available !== false` on its own read a missing
  // config as permission, so a full-interview session whose interviewConfig
  // failed to reach the client showed the whole approach grid — while
  // maxStrategies, which already fell back to the mode's default, said 0.
  // The two halves now agree by construction: no allowance means not available.
  const primersAvailable =
    !isInterviewMode ||
    (interviewConfig?.primers?.available !== false && maxStrategies !== 0);

  const primersEncouraged =
    primersAvailable && interviewConfig?.primers?.encouraged !== false;

  const strategiesRemaining = maxStrategies === null ? null : Math.max(0, maxStrategies - strategiesUsed);
  const canExpandMore = maxStrategies === null || strategiesUsed < maxStrategies;

  return { isInterviewMode, primersAvailable, primersEncouraged, maxStrategies, strategiesRemaining, canExpandMore };
};
