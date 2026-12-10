# Adaptive Sessions

CodeMaster builds each session from three inputs: how your recent sessions went, which reviews are due, and which DS×technique cells you are working in. Nothing here is a model or a service of its own. It is a short pipeline of plain functions, and the snippets below are copied from the source. The file is named in the text around each one.

Session creation starts at `ProblemService.createSession()` in `src/shared/services/problem/problemService.js`:

```javascript
async createSession() {
  const settings = await buildAdaptiveSessionSettings();
  return await this.fetchAndAssembleSessionProblems(settings);
},
```

Step one decides *how big and how hard* the session is. Step two fills it with problems.

## Step 1: session settings

`buildAdaptiveSessionSettings()` in `src/shared/db/stores/sessions.js` reads your settings and the persisted `session_state`, measures recent performance, and returns:

```javascript
return {
  sessionLength,
  numberOfNewProblems,
  currentAllowedTags: allowedTags,
  currentDifficultyCap: finalDifficultyCap,
  newProblemDifficultyCap,
  userFocusAreas,
  sessionState: updatedSessionState,
  isOnboarding: onboarding,
  maxHardProblems,
  isAutoNewProblems: settings.numberofNewProblemsPerSession === 'auto',
};
```

`currentAllowedTags` is a historical name. It now holds DS and technique **node ids** (the fallback is `"array"`).

### Performance inputs

The last 5 rows of `session_analytics` (`getRecentSessionAnalytics(5)`) produce:

- **accuracy**: from the most recent session. If that session has attempts at your current difficulty cap, only those attempts count; otherwise overall accuracy is used. With no history it defaults to `0.5`.
- **efficiency score**: `1 - avg_time / 1800`, clamped to 0.3-1.0.
- **performance trend** (`analyzePerformanceTrend` in `sessionEscapeHatchHelpers.js`): `sustained_excellence` (average at least 0.85 and the last 2 sessions at least 0.9), `improving` (average at least 0.7, and the latest session beats the one two back), `struggling` (average below 0.5), or `stable`.
- **new-problem accuracy**: rolling average of `new_problem_accuracy` over those sessions, so reviews do not mask how new material is going.

### Session length

`computeSessionLength` in `sessionAdaptiveHelpers.js` starts from your session-length setting (`auto` counts as 4) and scales it:

```javascript
if (accWeight >= 0.9) {
  lengthMultiplier = 1.25;
} else if (accWeight >= 0.7) {
  lengthMultiplier = 1.0;
} else if (accWeight < 0.5) {
  lengthMultiplier = 0.8;
}
```

The trend then adds to it: up to +60% for sustained excellence (0.15 per consecutive excellent session), +10% when improving, -0.2 when struggling, and a small bonus for stable strong accuracy. When both accuracy and efficiency are above 0.8 the result is multiplied by another 1.1. The result is clamped to **3-8 problems** (up to 12 during sustained excellence, though the ceiling below still applies).

Three limits apply afterward:

1. **Your setting is a ceiling.** `applySessionLengthPreference` takes `Math.min(adaptiveLength, userPreferredLength)`, so adaptive can shorten a session but never exceed what you chose. With the setting on `auto` there is no ceiling.
2. **Gap or low accuracy caps it at 5.** If you have been away more than 4 days, or accuracy is under 50%, the session is at most 5 problems.
3. **Interview insights** (the last 30 days of interview-mode transfer results, only when an interview mode is selected) can nudge it by `sessionLengthAdjustment`, still within 3-8.

### New-problem count

`calculateNewProblems` picks how many slots are new material, using new-problem accuracy when it exists:

```javascript
if (signal >= 0.85) {
  numberOfNewProblems = Math.min(5, Math.floor(sessionLength / 2));
} else if (signal < 0.6) {
  numberOfNewProblems = 1;
} else {
  numberOfNewProblems = Math.floor(sessionLength * 0.3);
}
```

Your "new problems per session" setting caps it, interview insights can adjust it, and the result is never below 1 (`MIN_NEW_PROBLEMS_PER_SESSION` in `sessionConstants.js`).

### Hard-problem cap

`calculateMaxHardProblems` limits Hard problems by recent accuracy: 20% of the session below 50% accuracy, 30% below 75%, otherwise 40%, always at least 1. During onboarding it is 0.

### Onboarding

`SessionLimits` (`src/shared/utils/session/sessionLimits.js`) treats you as onboarding until you complete **1 session**. Onboarding sessions are capped at 6 problems, use one focus node, cap difficulty at Easy, allow no Hard problems, and skip all reviews, so every slot is a new problem. If you set an explicit new-problems number it is also capped at 4 (`applyOnboardingSettings`).

## Difficulty caps

The session carries two caps, both stored in `session_state`:

- `current_difficulty_cap` applies to reviews and the session overall.
- `new_problem_difficulty_cap` applies only to new problems, so a bad run on new material does not shrink your review difficulty.

Your **Max Difficulty** setting (`Easy`, `Medium`, `Hard` or `all`) is a hard ceiling over both (`applyUserDifficultyCeiling`).

**Promotion** runs when a session completes (`evaluateDifficultyProgression` in `sessions.js`, called from `sessionAnalyticsHelpers.js`). From `evaluatePromotion` in `sessionEscapeHatchHelpers.js`:

```javascript
const standardPromotion = problemsAtDifficulty >= 4 && accuracy >= 0.8;
const stagnationEscape = problemsAtDifficulty >= 8;
```

So Easy moves to Medium, and Medium to Hard, after 4 problems at the cap with 80% accuracy, or after 8 problems regardless of accuracy (the "stagnation escape hatch", so a plateau cannot hold you forever).

**Demotion** (`checkForDemotion`): if each of your last 3 sessions was under 50% accuracy, the cap drops one level.

**New-problem cap** (`checkNewProblemDifficultyAdjustment`): two consecutive sessions under 60% new-problem accuracy lower it one level; two at 75% or better raise it one level, never above `current_difficulty_cap`.

## Step 2: assembling the session

`fetchAndAssembleSessionProblems` fills slots in a fixed priority order:

| Priority | What | Source |
|---|---|---|
| 1 | **Triggered reviews**: up to 2 already-mastered problems related to problems you recently failed | `addTriggeredReviewsToSession` |
| 2 | **Learning reviews**: due problems in box 1-5 | `addReviewProblemsToSession` |
| 3 | **New problems** from your active cells | `addNewProblemsToSession` |
| 4 | **Passive reviews**: due problems in box 6-8, only if the session is still not full | `addPassiveMasteredReviews` |
| fallback | Any available problem | `addFallbackProblems` |

All in `src/shared/services/problem/problemServiceSession.js`.

### Reviews take whatever new problems do not

```javascript
export function getReviewSlotCount(remainingSlots, numberOfNewProblems, pauseNewProblems = false) {
  if (pauseNewProblems) return Math.max(0, remainingSlots);
  if (numberOfNewProblems === undefined || numberOfNewProblems === null) {
    return Math.ceil(remainingSlots * LEGACY_REVIEW_SHARE);
  }
  const newReserve = Math.max(MIN_NEW_PROBLEMS_PER_SESSION, numberOfNewProblems);
  return Math.max(0, remainingSlots - newReserve);
}
```

Due reviews are ordered by `rankDueReviews` (in `cellProblemSelection.js`): reviews at least one full box interval overdue come first, then cell affinity, then lowest predicted recall. Ranking only chooses which due reviews get a slot. It never delays one. Reviews that would break the Hard cap or your difficulty ceiling are filtered out before slots are counted.

### When new problems pause

`evaluateNewProblemGate` (`src/shared/services/problem/newProblemGate.js`) makes a session **review-only** in two cases:

- **Backlog**: clearing the due learning reviews would take more than `MAX_WEEKS_TO_CLEAR = 4` weeks at your own pace (measured over the weeks before your last attempt, so a break does not count as zero throughput).
- **Return after a gap**: `RETURN_GAP_DAYS = 30` or more since your last attempt, and something is due.

It re-checks every session and fails open: on any error, new problems stay on.

### Where new problems come from

New problems are selected from your active cells by `selectProblemsFromActiveCells` (`src/shared/db/stores/cellProblemSelection.js`). Each active cell gets a share of the count, problems are picked at that cell's own current difficulty, and a problem whose solution depends on a node you have never touched is deprioritized (`isChainReady`). If a cell cannot fill its share, adjacent cells are used. The cell model itself is in `docs/traversal-algorithm-spec.md`.

### Difficulty guard rails

`applySafetyGuardRails` (`src/shared/utils/session/sessionBalancing.js`) checks the final mix. Its four rules:

1. At the Medium cap with 4+ problems, at least 2 Medium problems (25% for sessions over 8).
2. At the Hard cap with 5+ problems, at least 2 Hard problems (20% over 10), relaxed to 1 when recent accuracy is under 50%.
3. During your first 2 sessions at a new cap, at least 2 problems at that cap.
4. **Poor performance protection**: after a stagnation-escape promotion with recent accuracy under 50%, at most 1 Hard problem.

Only rule 4 changes the session: `checkSafetyGuardRails` rebalances solely when `guardRailType === 'poor_performance_protection'`, swapping the excess Hard problems for Medium ones from the same cells. Rules 1-3 currently log a warning and leave the session as built.

## Interview modes

`InterviewService.INTERVIEW_CONFIGS` (`src/shared/services/session/interviewService.js`) defines three modes:

| Mode | Length | Hints | Timing | Primers |
|---|---|---|---|---|
| `standard` | adaptive | unlimited | no pressure | available |
| `interview-like` | 3-5 | max 2 | 1.5x normal, soft limits (Easy 22 min, Medium 37, Hard 60) | max 2 |
| `full-interview` | 3-4 | none | 1.0x, hard cutoff (Easy 15 min, Medium 25, Hard 40) | off |

Both interview modes draw 60% from mastered cells and 30% from near-mastery cells, with the last 10% "challenging" (interview-like) or "wildcard" (full).

**Full Interview is gated; Interview-like is not.** `assessInterviewReadiness` computes whether each mode is "unlocked":

- **Interview-like**: accuracy of at least 70% over your last 5 sessions (`INTERVIEW_LIKE_MIN_ACCURACY`), and at least 3 DS×technique cells with a real attempt (`MIN_PRACTICED_CELLS_FOR_INTERVIEW`). This is shown in settings but does not block anything.
- **Full interview**: everything above, plus at least `MIN_MASTERED_CELLS_FOR_FULL` mastered cells, and both your transfer-readiness score and recent accuracy at or above your **Readiness Threshold** setting (default 0.8, never below 0.7).

Full Interview is enforced in three places, all through `InterviewService.isModeAllowed`:

- **Settings UI**: the Full Interview option is disabled (`InterviewModeSelector` in `AdaptiveSettingsHelpers.jsx`, and `settingsComponents.jsx` in the content script) and the reason is shown under it.
- **Session creation**: `SessionService.getOrCreateSession` calls `resolveAllowedSessionType` first and turns a locked `full-interview` request into `standard`. It does this before the session lookup so repeat requests find the standard session already in progress. This covers an old saved `interviewMode: "full-interview"` setting too.
- **Auto cadence and banner**: `resolveAutoSessionType` returns a plain standard session, with no banner, while the mode is locked.

The lock fails closed. If `assessInterviewReadiness` throws, the `getInterviewReadiness` handler errors, or the settings hook (`useInterviewReadiness`) is still loading or times out, Full Interview counts as locked. Only an explicit `fullInterviewUnlocked: true` opens it.

What does decide *when* an interview session happens is your **Interview Frequency** setting (`shouldCreateInterviewSession` in `sessionInterviewHelpers.js`):

- `manual`: never automatic. The content script offers a choice banner.
- `weekly`: due once 7 days have passed since your last interview, with no readiness or mastery check.
- `level-up`: due when you have at least `MIN_MASTERED_CELLS_FOR_FULL` mastered cells and more than the count recorded on your last interview.

If assembling an interview session fails, `handleInterviewSessionFallback` builds a standard adaptive session instead, so the user always gets problems.

## Where to look when a session looks wrong

| Question | Look at |
|---|---|
| Why this session length or new-problem count? | `sessionAdaptiveHelpers.js` |
| Why this difficulty cap? | `sessionEscapeHatchHelpers.js` and `session_state` |
| Why no new problems? | `newProblemGate.js` |
| Why these new problems? | `cellProblemSelection.js`, `cellSelection.js` |
| Which reviews, in which order? | `cellProblemSelection.js` (`rankDueReviews`), `problemServiceSession.js` |

To trace a session end to end, run the in-extension harness (see the Testing section of the root README) and call `await diagnoseSessionCreation()`. It reports store counts, active cells, the adaptive settings and the problems `createSession` returned, step by step.
