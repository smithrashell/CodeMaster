# 🎯 Interview Sessions

## Overview

Interview Sessions are specialized practice modes designed to prepare users for technical coding interviews. They simulate real interview conditions with time pressure, limited hints, and performance tracking to build interview-ready skills and confidence.

Unlike standard learning sessions that focus on spaced repetition and gradual skill building, interview sessions test **knowledge transfer** - your ability to apply learned patterns under pressure to new problems.

## 🎭 Interview Modes

CodeMaster offers three interview modes with increasing levels of challenge:

### 1. Standard Mode
**Purpose:** Regular adaptive learning sessions (not interview-specific)
- **Session Length:** Adaptive based on user performance
- **Hints:** Unlimited with no time restrictions
- **Timing:** No time pressure
- **UI Mode:** Full support with all features available
- **Problem Selection:** Spaced repetition + new problems

### 2. Interview-Like Mode
**Purpose:** Interview preparation with mild pressure
- **Session Length:** 3-5 problems
- **Hints:** Maximum 2 hints per problem, no time restrictions
- **Timing:** 
  - Time pressure indicators enabled
  - 1.5x normal time allowance (more generous)
  - Easy: 22 minutes, Medium: 37 minutes, Hard: 60 minutes
- **Problem Mix:** 60% mastered, 30% near-mastery, 10% challenging
- **UI Mode:** Pressure indicators visible
- **Focus:** Building confidence while introducing interview constraints

### 3. Full-Interview Mode
**Purpose:** Realistic interview simulation
- **Session Length:** 3-4 problems
- **Hints:** No hints available, time-restricted if attempted
- **Timing:**
  - Strict time pressure with hard cutoffs
  - Standard interview timing (1.0x multiplier)
  - Easy: 15 minutes, Medium: 25 minutes, Hard: 40 minutes
- **Problem Mix:** 60% mastered, 30% near-mastery, 10% wildcard
- **UI Mode:** Minimal, clean interface
- **Focus:** Realistic interview conditions

## 🏆 Interview Readiness Assessment

The system automatically assesses your readiness for different interview modes. This was rewritten (2026-09) off a DS×technique **cell** model — the old "N mastered tags out of totalTags" gate measured nothing once `tag_mastery` moved to one record per registered node (see `InterviewService.assessInterviewReadiness` in `interviewService.js`):

### Requirements for Interview-Like Mode
- **Accuracy:** 70%+ success rate in recent sessions
- **Practiced cells:** At least 3 DS×technique cells with real attempts (from `cell_progress`) — gates on cells actually practiced, not the near-mastery bucket, which can mark dozens of untouched cells "near" off a single mastered node

### Requirements for Full-Interview Mode
- **All Interview-Like requirements PLUS:**
- **Mastered cells:** At least 2 mastered DS×technique cells
- **Transfer Performance:** meets the configured Readiness Threshold (`interviewReadinessThreshold` setting, default 80%, floored at 70% so it can never be stricter than Interview-Like's own bar)
- **Accuracy:** also meets the Readiness Threshold

### Readiness Calculation
```javascript
// Simplified — see InterviewService.assessInterviewReadiness for the real logic
const readiness = {
  interviewLikeUnlocked: accuracy >= 0.7 && practicedCellCount >= 3,
  fullInterviewUnlocked: interviewLikeUnlocked
    && masteredCellCount >= 2
    && transferReadinessScore >= readinessThreshold
    && accuracy >= readinessThreshold,
  reasoning: "The single most blocking reason, stated with real numbers"
};
```

### The Full Interview Lock
Full-Interview is locked until the requirements above are met, and the lock is enforced, not just displayed:

- The Full Interview option is disabled in both settings screens, with the reason shown.
- `SessionService.getOrCreateSession` downgrades a locked `full-interview` request to `standard` (`InterviewService.isModeAllowed`), so a previously saved setting cannot start one either.
- `resolveAutoSessionType` offers no banner and creates no interview while it is locked.
- It fails closed: if readiness cannot be assessed (error, timeout, still loading), Full Interview stays locked and the reasoning says "Could not check interview readiness".

Standard and Interview-Like are never locked. Their readiness is shown but advisory.

## 🧠 Problem Selection Strategy

### Key Differences from Standard Sessions
1. **No Spaced Repetition:** Interview sessions don't include review problems
2. **Cell-Based Selection:** Problems chosen from DS×technique cells, not flat tags
3. **Performance Mix:** Strategic distribution of problem difficulties
4. **Transfer Focus:** Tests ability to apply patterns to new problems

### Problem Mix Strategy
Interview sessions use sophisticated problem distribution:

```javascript
// Interview-Like & Full-Interview Mode Distribution
mastered: 60%     // Problems from mastered cells (confidence builders)
nearMastery: 30%  // Problems from near-mastery cells (skill validation)
challenging: 10%  // Stretch cells one step off known ground (rankInterviewStretchCells adjacency), not an arbitrary unrelated cell
```

### Cell-Based Selection
- **Mastered Cells:** DS×technique cells where both axis nodes are mastered (`getCellMasteryBuckets`)
- **Near-Mastery Cells:** Cells where at least one axis node is mastered
- **Difficulty targeting:** Each allowed cell is tested at its own `cell_progress.current_difficulty`, not shuffled — see `buildCellDifficultyTargets`
- **Selection Logic:** `InterviewService.buildInterviewProblemCriteria` builds the allowed-cell set and difficulty targets; actual problem picks still run through the shared cell-based selection path

## 📊 Performance Tracking

### Transfer Metrics
Interview sessions track specialized metrics:

1. **Transfer Accuracy (TA):** First-attempt correctness (35% weight)
2. **Speed Delta:** Performance vs. baseline (25% weight)  
3. **Hint Pressure:** Hints used per minute (20% weight)
4. **Approach Latency:** Time to first structured plan (20% weight)

### Transfer Readiness Score (TRS)
Composite score (0-1) for a single interview session, stored on the session's `interview_analysis`. (Not to be confused with the overall transfer readiness in the readiness check above, which is `0.7 × mastered/engaged nodes + 0.3 × min(unique problems / 50, 1)`. That one gates Full Interview; this one scores one session.)

Speed, hint pressure and approach latency all read 0 when nothing was measured, and 0 is the best value for each. Counting them anyway gave a learner who failed every problem a TRS of 0.65. Now a component only counts if it was measured, and the remaining weights are renormalized:

- **Speed:** measured only if at least one attempt has a baseline from earlier practice of the same nodes.
- **Hints:** not measured in Full-Interview (it allows no hints) or if no time was recorded.
- **Approach:** measured only if an attempt recorded a time to first plan.

With only transfer accuracy measured, the TRS equals the transfer accuracy. `overallMetrics` stores `null` for an unmeasured component, `measuredComponents` records which were scored, and the feedback text skips strengths and improvements for unmeasured ones. Sessions stored before this change keep the old score.

Interpretation:
- **0.7+:** Ready for Full-Interview mode
- **0.5-0.7:** Continue Interview-Like practice
- **<0.5:** Focus on fundamentals

### Intervention Need Score (INS)
Calculated as `1 - TRS`, indicates areas needing improvement.

## 🔄 Integration with Adaptive Learning

Interview performance directly influences your standard learning sessions:

### Recommendations Based on Interview Results
- **Poor Transfer (< 60%):** Longer standard sessions with more review
- **Speed Issues (>30% slower):** Speed-focused practice sessions
- **Hint Dependency (>1.5/min):** Reduced hint availability training
- **Good Performance (>80%):** More challenging standard sessions

### Cross-Pollination
The insights are live now. `getInterviewInsightsForAdaptiveLearning` used to check `interviewMode.enabled` on a setting that is a string (`'disabled'`, `'interview-like'`, `'full-interview'`), so it always returned "no data" and interview results never reached standard sessions. It now checks the string, and only the last 30 days of interview analytics are used.

- Interview weak tags → Focus areas for standard sessions
- Interview insights → Session length adjustments
- Transfer difficulties → Adaptive difficulty modifications

### Interview attempts count like any other attempt

An interview attempt is recorded through the same path as every other attempt, and nothing on that path looks at the session type:

- **Scheduling:** `gradeFromAttempt` in `fsrsAdapter.js` gives a failed attempt `Again` and moves a successful one by time and perceived difficulty. A failed full interview therefore shortens that problem's next review, the same as a failure in a standard session.
- **Mastery:** `updateTagMasteryForAttempt` credits the problem's DS and technique nodes with the attempt's success flag. A failure under interview conditions (no hints, hard time limit) counts against those nodes' windowed success rate like any failure.

This is the current behavior and is intentional only in the sense that it has not been changed. Interview conditions are harder than standard ones, so a failure there is weaker evidence about the skill than a failure with hints and no time limit. If you want interview failures to count less, `gradeFromAttempt` and `prepareAttemptData` in `tag_mastery.js` are the two places to look, and the interview analytics (TRS and INS) would not be affected, since they read the stored attempts directly.

## 🎮 User Experience

### Starting an Interview Session
1. Navigate to session generator
2. Select interview mode (if unlocked)
3. System checks readiness and creates appropriate session
4. Begin interview with mode-specific constraints

### During Interview Sessions
- **Pressure Indicators:** Visual time pressure feedback (Interview-Like mode)
- **Minimal UI:** Clean interface for focus (Full-Interview mode)
- **Constraint Enforcement:** Hints/timing automatically managed
- **Real-time Metrics:** Performance tracking in background

### After Interview Completion
- **Comprehensive Analysis:** Transfer metrics and feedback
- **Improvement Suggestions:** Specific areas to work on
- **Next Steps:** Recommendations for continued practice

## ⚡ Fallback & Error Handling

### Circuit Breaker Pattern
Interview sessions include robust fallback mechanisms:
- **Failed Interview Creation:** Automatically falls back to standard session
- **Problem Selection Errors:** Uses standard problem assembly
- **Timeout Protection:** Prevents hanging on interview-specific operations

### Graceful Degradation
- Interview features failing → Standard session with interview metadata
- Database issues → Cached fallback configurations
- Service timeouts → Simplified interview mode

## 🔧 Technical Implementation

### Key Components
- **`InterviewService.js`:** Core interview logic and configurations
- **`ProblemService.createInterviewSession()`:** Interview session creation
- **`SessionService`:** Unified session management with interview support
- **Session Attribution Engine:** Routes problems to appropriate sessions

### Database Integration
- **Sessions Store:** Interview sessions with `sessionType` and `interviewConfig`
- **Attempts Store:** Enhanced with interview performance signals  
- **Analytics Store:** Interview-specific metrics and feedback

### Chrome Extension Integration
```javascript
// Background script interview session creation
case "createInterviewSession":
  const session = await ProblemService.createInterviewSession(request.mode);
  sendResponse({ success: true, session });
  break;
```

## 🎯 Best Practices

### For Users
1. **Build Fundamentals First:** Achieve 70%+ accuracy before interview practice
2. **Progress Gradually:** Start with Interview-Like before Full-Interview
3. **Practice Regularly:** Interview skills need consistent reinforcement
4. **Analyze Results:** Review transfer metrics to identify improvement areas

### For Developers
1. **Handle Fallbacks:** Always provide graceful degradation paths
2. **Monitor Performance:** Track interview session success rates
3. **Maintain Configurations:** Keep timing/constraint configs updated
4. **Test Extensively:** Interview mode edge cases need thorough testing

## 🐛 Troubleshooting

### Common Issues

#### Interview Modes Not Available
- **Full Interview greyed out:** it is locked until the readiness requirements are met. The reason is shown under the option. If the check itself failed, reopen settings to retry.
- **Check Accuracy:** Must be 70%+ for Interview-Like; Full-Interview uses the configurable Readiness Threshold (default 80%, floored at 70%)
- **Verify Practiced Cells:** Need at least 3 DS×technique cells with real attempts for Interview-Like, at least 2 mastered cells for Full-Interview
- **Recent Performance:** System uses recent session data

#### Interview Sessions Falling Back to Standard
- **Database Issues:** Check IndexedDB connectivity
- **Service Timeouts:** Interview creation has timeout protection
- **Configuration Errors:** Verify interview configs are valid

#### Performance Tracking Not Working
- **Attempt Attribution:** Ensure attempts are linked to interview sessions
- **Metrics Calculation:** Check interview signals in attempt data
- **Analytics Storage:** Verify interview analytics are being stored

### Debug Tools
```javascript
// Check interview readiness
const readiness = await InterviewService.assessInterviewReadiness();
console.log('Interview readiness:', readiness);

// View interview configurations  
const configs = InterviewService.INTERVIEW_CONFIGS;
console.table(configs);

// Check recent interview performance
const insights = await InterviewService.getInterviewInsightsForAdaptiveLearning();
console.log('Interview insights:', insights);
```

---

Interview Sessions provide a comprehensive system for building real interview skills through progressive challenge levels, performance tracking, and intelligent integration with your overall learning journey.