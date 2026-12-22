# Changelog

All notable changes to CodeMaster will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- **problem_relationships replaced by node_relationships + ground-truth chain graph** - The old `problem_relationships` store guessed problem-to-problem similarity from tag co-occurrence and needed an expensive seed/rebuild pipeline. Replaced with `constants/problemRelatedness.js` (a pure, bundled graph derived from each problem's real verified `solutions[]` chain — same pattern as `masteryNodes.js`/`cellStats.js`, no DB, no seeding) plus `db/stores/node_relationships.js` (the per-user personalization layer, re-scoped from problems to the 40 real DS/technique nodes) and `db/stores/relatedProblemSelection.js` (orchestration). Drives the same 4 touchpoints as before: the "Problems Like This" UI, session assembly's PRIORITY 1 triggered reviews, skip/prerequisite handling, and new-problem re-ranking — now backed by verified solution data instead of tag guesses, with the per-user weight preserved. DB version bumped 51 → 52; `problem_relationships` is dropped for existing installs, `node_relationships` starts empty and grows from live attempts.

### Refactored
- **problemHandlers.js — skip logic extracted into helpers** - Extracted `checkPostSkipCompletion`, `findAndReplaceWithPrerequisite`, and `applySkipReasonEffects` helpers to eliminate deep nesting and a 50-line if/else chain; replaced with a switch statement; reduces `handleSkipProblem` body by ~40 lines
- **problemHandlers.js — deprecated session query replaced** - Replaced deprecated `getLatestSession()` (full table scan) with `getLatestSessionByType(null, 'in_progress')` (index-based) for both pre- and post-skip session lookups; also fixes a bug where `checkAndCompleteSession` was unreachable when session was empty
- **problemHandlers.js — simplified leetcodeId extraction** - Removed fallback chain `request.leetcodeId || request.problemData?.leetcode_id || request.consentScriptData?.leetcode_id`; the only live caller (`SkipReason.jsx`) always sends `leetcodeId` directly, and `consentScriptData` was a dead-code typo
- **problemHandlers.js — removed stale TODOs and unused parameters** - Renamed all `dependencies` params to `_dependencies`; renamed `request` to `_request` where not used; removed 3 stale TODO comments
- **ProblemTime.jsx — removed dead `_onSkip` function** - `_onSkip` was never called from JSX and was the only sender of the `consentScriptData` typo field; removed it along with the now-unused `navigate` variable and `useNavigate` import

### Added
- **Automatic New Problems Per Session** - New "Automatic" option (now the default) for max new problems per session; when selected, empty review slots are backfilled with new problems while explicit numeric settings are always respected regardless of review count — closes the gap where no-review sessions ignored the user's cap
- **Store user_intent on Attempt Records** - Timer UI's user intent ("solving", "stuck", "completed") now flows through to IndexedDB attempt records when the "Still Working?" prompt was shown; omitted when time limits are off or user solved within the limit
- **Stability Penalty for "Stuck" Failures** - Failed attempts where user reported being stuck receive a 0.85x stability multiplier, scheduling more frequent reviews for weak knowledge
- **Review Interval Cap for "Stuck" Failures** - Failed + stuck attempts are capped at a 7-day review interval regardless of box level, ensuring timely re-practice

### Fixed
- **Difficulty Cap Not Applied to Review Problems** - `addReviewProblemsToSession` now accepts and applies `currentDifficultyCap`, passing it through from `fetchAndAssembleSessionProblems`; review problems are filtered through `filterProblemsByDifficultyCap` after the hard-cap check, so the user's max difficulty ceiling is enforced consistently across both new and review problem slots
- **Duplicate Session Race Condition** - Replaced non-atomic `saveNewSessionToDB` with `getOrCreateSessionAtomic` in session creation; if a concurrent call already committed a session the atomic function returns the existing one instead of creating a duplicate; removed the non-atomic pre-creation mark-completed check that was itself a race condition; moved mark-completed responsibility to `refreshSession`
- **Re-attempts Routing to Guided Session Instead of Tracking Session** - In `addAttempt`, after `isMatchingProblem` returns true, now checks the `attempted` flag on the session problem; if `attempted === true`, falls through to the tracking session path so re-attempts are no longer re-attached to the guided session
- **`skipProblem` Redundant Session Fetch** - Removed `skipProblem` from `SessionService` entirely; the handler already held the session and `skipProblem` was re-fetching it; inlined a local `removeFromSession` helper in `problemHandlers.js` and passes the session directly, eliminating the extra IndexedDB round-trip
- **`sessionService.js` Dead Code and Debug Noise** - Removed dead `_settings` fetch (unnecessary DB round-trip, result never used); removed 9 DEBUG `console.log`/`console.error` statements from `summarizeSessionPerformance` and `checkAndCompleteSession`; removed stale emoji-prefixed comments (`// ✨ NEW:`, `// ✅ CRITICAL FIX:`, `// 🐛 DEBUG:`); fixed stale JSDoc on `createNewSession` and `resumeSession`
- **Leitner Box Level 8 Unreachable** - Off-by-one error in `reassessBoxLevel()` capped box level at 7 instead of 8, preventing problems from reaching max mastery level
- **Session History Sorting** (#248) - Sessions now sorted by date before slicing, ensuring most recent sessions display correctly in history and charts
- **Hints Used Card Shows 0** (#247) - Mapped nested `getSystemAnalytics()` response to flat shape expected by StatsMetrics component (`.overview.totalInteractions` -> `.total`, `.overview.byHintType.*` -> `.contextual/.general/.primer`)
- **Goals Review Count Shows 0** - Review problem count now cross-references attempts with problems store `box_level` instead of checking non-existent `attempt.box_level`
- **Fractional Box Levels (0.5)** - Changed Leitner demotion from 0.5/1 to 1/2 whole-number steps; added `Math.round()` guard in `calculateCoreStatistics` for existing fractional data
- **Skip Problem IDB Index Error** (#255) - Added defensive try/catch fallback in `getRelationshipsForProblem()` for older DB schemas missing indexes; fixed `createProblemRelationshipsStore` to add missing indexes on existing stores
- **Empty Session After Skip** - Added null guard for session in skip handler, preventing skip on non-existent session; added post-skip verification that session still has problems
- **Session Length Not Updating** - Changed `applySessionLengthPreference` from `Math.min` (cap) to `Math.max` (floor) so user's explicit session length setting is respected as minimum
- **New vs Review Count Inaccurate** - Fallback problem reconstruction in `dashboardSessionAnalyticsHelpers.js` now infers `selectionReason` from `box_level` (`> 1` = review, else new)

### Added
- **Learning Path Legend - Connection Lines** - Added "Connection Strength" section to legend with 4 color-coded entries (Very Strong/Strong/Medium/Weak) using inline SVG line elements with solid/dashed styles
- **Node Position Persistence** - Learning path node positions now persist across page reloads via Chrome storage; saved on drag end, loaded on mount with layout merge for new tags

- **Enhanced Skip Functionality with Prerequisite Finding**
  - New skip reason selection UI when skipping a problem (Too difficult, Don't understand, Not relevant, Other)
  - "Don't understand" skips now find and replace with easier prerequisite problems
  - "Too difficult" skips weaken problem graph relationships for future recommendations
  - "Free skip" detection: problems with no relationships to attempted problems have no graph penalty
  - Smart prerequisite search prioritizes problems by difficulty (Easy > Medium > Hard) and connection strength

- **Guard Rail 4: Poor Performance Protection**
  - New session composition safety for users promoted via stagnation escape hatch
  - When at Hard cap with <50% recent accuracy: limits Hard problems to 1 per session
  - Replaces excess Hard problems with Medium to prevent overwhelming struggling users
  - Tracks promotion type (standard_volume_gate vs stagnation_escape_hatch) for intelligent session balancing

- **Enhanced "I'm Stuck" Button** (#234)
  - Now extends timer by 5 minutes when clicked
  - Automatically opens hints panel to help user get unstuck
  - Records user intent for session analytics

### Fixed
- **Native Dropdown Broken in Chrome Extension Content Scripts**
  - Fixed dropdown menus (select elements) flashing and immediately closing when clicked on Problem Submission page
  - Root cause: Chrome browser update changed how native `<select>` elements work in extension content scripts
  - Created `SimpleSelect.jsx` custom dropdown component that renders within React DOM instead of using browser-native UI
  - Custom dropdown includes full keyboard navigation (Arrow keys, Enter, Space, Escape), click-outside-to-close, and maintains visual consistency
  - Changed CSS containment from `contain: layout size style` to `contain: paint style` on `.cm-sidenav` in main.css
  - Changed CSS containment from `contain: layout` to `contain: paint style` in probrec.css (2 instances)
  - CSS containment with `layout` was preventing dropdowns from rendering outside their container bounds
  - Maintains compatibility with react-hook-form and all existing functionality

- **Problem List Not Updating After Submission**
  - Fixed problems not being removed from generator list after submitting a solution
  - Root cause: Sidebar unmounting fix (Dec 23) prevented natural data refresh on remount
  - Added `problemSubmitted` message listener that triggers session refresh from database
  - Exposed `triggerSessionLoad` from `useSessionLoader` to enable on-demand refresh

- **Attempts Not Associated With Current Session**
  - Fixed attempts being recorded to old sessions instead of the current active session
  - Root cause: `getLatestSessionByType` returned arbitrary session when multiple exist with same type/status
  - Now properly sorts all matching sessions by date to return the most recent one

- **Settings Display Issues**
  - Fixed Time Limits segmented control not highlighting selected value (case sensitivity mismatch)
  - Fixed Focus Areas showing all 5 pool tags instead of performance-limited selection

- **Timer Settings Not Applying** (#234)
  - Fixed timer limits (Auto/Off/Fixed) not updating after changing settings
  - Added cache clearing for adaptiveLimitsService when settings are saved
  - Timer now listens for Chrome storage changes to refresh limits in real-time

- **Sidebar Form State Lost on Close** (#234)
  - Fixed form data being reset when closing and reopening sidebar
  - Changed ProblemTime, ProblemStats, Settings, and ProblemGenerator to use CSS display instead of unmounting
  - State now persists across sidebar open/close cycles

- **useStrategy Infinite Loop** (#234)
  - Fixed hook causing constant re-renders and console spam
  - Stabilized loadStrategyData callback with proper dependency management

- **Timer "Still Working" Prompt UI** (#234)
  - Redesigned from full-width banner to centered modal popup
  - Reduced countdown overlay text size from 8rem to 1.5rem
  - Fixed button click handlers not responding

### Changed
- **Codebase Cleanup**
  - Deleted unused popup files (popup.html, popup.js, popup.jsx) - extension uses dashboard directly
  - Deleted duplicate `sessionsPerformance.js` (sessionPerformanceHelpers.js is the used file)
  - Deleted `dashboardService.js.backup` leftover file
  - Fixed gitignore to exclude screenshots folder (case-sensitivity issue)
  - Updated components to use CSS variables for dark mode support
  - Updated CLAUDE.md with theming guidelines

### Tests
- **Systematic Test Coverage Expansion: 13% to 55%** (#252)
  - Added 72 new `.real.test.js` files with 3,200+ tests across all layers
  - Created shared `testDbHelper.js` using real fake-indexeddb with full 17-store schema
  - Added `globalThis` flags in `test/setup.js` to enable real DB code paths in Jest
  - DB stores: problems, sessions, attempts, tag_mastery, standard_problems, hint_interactions, session_analytics, tag_relationships, strategy_data, problem_relationships, and more
  - Services: session, problem, monitoring, focus, hints, chrome, schedule, attempts, storage
  - Utilities: schema validation, data adapters, escape hatches, pattern ladders, time migration, storage cleanup
  - Background handlers: session, problem, dashboard, storage, strategy
  - Content services: strategy service and helpers
  - App services: focus area analytics, SVG rendering, force-directed layout
  - Removed 5 redundant skipped test suites and 10 dead skipped tests superseded by real coverage
  - Removed 16 trivial tests (constant checks, cache tests) and strengthened 7 weak assertions
  - Final: 135 suites, 3,719 tests, 0 skipped, 55% line coverage
- Added Guard Rail 4 unit tests for poor performance protection trigger conditions
- Added escape hatch promotion type tracking tests (standard_volume_gate vs stagnation_escape_hatch)
- Added backward compatibility tests for Guard Rails 1-3
- Added regression test for timer settings cache clearing
- Added regression tests for cross-context theme sync
- Added comprehensive tests for `ProblemGeneratorHooks` message listeners
  - Tests for `sessionCacheCleared` message handling
  - Tests for `problemSubmitted` session refresh triggering
  - Tests for Chrome API availability edge cases

---

## [1.1.0] - Post Chrome Web Store Release

All changes after the Chrome Web Store release on November 19th, 2025.

### Added
- **Intelligent Recalibration System - Phase 1: Passive Background Decay** (#206)
  - Implemented time-based decay for users returning after long breaks
  - Added last activity date tracking to StorageService
  - Created RecalibrationService with passive decay algorithm (1 box per 60 days)
  - Enhanced FSRS to consider time elapsed with forgetting curve
  - Integrated passive decay on app startup (non-blocking, silent)
  - Added database fields for recalibration tracking
  - Prevents "fail-fest" experience for returning users (6+ month gaps)

- **Intelligent Recalibration System - Phase 2: Welcome Back Modal** (#206)
  - Gap-based recalibration strategy detection (gentle/moderate/major)
  - Created WelcomeBackModal component with strategy-specific messaging
  - Created useWelcomeBack hook for modal state management
  - Modal only shows once per return (dismissal persists)

- **Intelligent Recalibration System - Phase 3: Diagnostic Session** (#206)
  - 5-problem diagnostic session for comprehensive skill assessment
  - Topic-based recalibration with 70% accuracy threshold
  - Conservative recalibration (reduces box level by 1 for failed problems)

- **Intelligent Recalibration System - Phase 4: Adaptive First Session** (#206)
  - Performance-based decay adjustment system
  - Smart decay adjustment based on accuracy (70%+, 40-70%, <40%)

- **Open Source Licensing with Dual Licensing Option** (#206)
  - Established CodeMaster as open source under GNU AGPL v3
  - Created comprehensive LICENSE file
  - Added Contributor License Agreement (CLA) to CONTRIBUTING.md

- **Real Strategy Success Rate Calculation** (#184)
  - Replaced mock data with real calculation for Progress page Strategy Success metric

- **Learning Efficiency Analytics Score Explanations** (#190)
  - Added score range explanations (0-30, 30-60, 60+)

- **Today's Progress Summary** (#175)
  - Real-time daily statistics component replacing broken Daily Missions
  - Shows problems solved, accuracy, review problems, hint efficiency, avg time

- **Independent Time Range Filters** (#172)
  - Each Progress page chart has its own filter dropdown
  - Filter options: Last 7 days, Last 30 days, Quarter to date, Year to date, All time

- **Pattern Ladder Coverage Mastery Gate**
  - Tags now require 70% pattern ladder completion for mastery
  - New 4-gate system: Volume + Variety + Accuracy + Ladder Coverage

### Fixed
- **Reduced ESLint Warnings from 22 to 0** (#211)
- **Fixed CSS Scoping for Content Scripts** (#153) - Prevented extension styles from bleeding into host pages
- **Fixed Dashboard Card Styling and [object Object] Bug** (#234) - Added dashboard.css, fixed card rendering
- **Fixed Missing getAllProblems Method** (#216) - Added method to ProblemService
- **Fixed Goals page calculations** (#201) - Weekly accuracy, problems per week targets
- **Fixed dashboard text visibility in light/dark modes** (#194)
- **Fixed onboarding modal text visibility in dark mode** (#194)
- **Fixed extension context error dialog UX** (#195)
- **Fixed Learning Efficiency and Knowledge Retention showing 0** (#196)
- **Fixed critical settings persistence bugs on Goals page** (#175)
- **Fixed tag mastery records not updating** (#175)
- **Fixed theme reversion bug when navigating** (#174)
- **Fixed badge text color visibility on Goals page** (#174)
- **Fixed Progress page charts showing aggregated data** (#172)
- **Fixed Learning Efficiency chart showing "No Data"** (#163)
- **Fixed duplicate session creation race condition**
- **Fixed Focus Areas showing 'array' tag** (#173)
- **Fixed Chrome Web Store Permissions Violation** (Purple Potassium)
- **Fixed Dashboard Auto-Open on Extension Install**
- **Fixed Timer Behavior metric inconsistency** (#183)
- **Fixed XSS Security Vulnerability in Error Notifications** (#205)
- **Fixed Help Navigation Blank Page Bug**
- **Fixed Mastery Gates Test with Pattern Ladder Initialization** (#205)

### Changed
- **Documentation Updates** (#213)
  - Removed "Planned Features" section from main README
  - Created `github-assets/` folder for GitHub-visible screenshots
  - Updated all placeholder GitHub URLs to `smithrashell/CodeMaster`
  - Removed outdated `docs/archive/` folder
  - Updated IndexedDB store count from 13 to 17
  - Updated database version from 25 to 36

- **Charts now show individual session data** instead of weekly/monthly aggregations
- **Learning Efficiency metric** changed from "problems per hint" to "hints per problem"
- **Disabled all caching** to eliminate stale data bugs (#175)

### Removed
- **Removed non-functional Mistake Analysis page** (#190)
- **Removed artificial review ratio sliders** (#174)
- **Removed non-functional difficulty distribution display** (#174)
- **Removed all cache-related dead code** (#188) - ~300 lines removed
- **Removed Time Accuracy placeholder metric**
- **Removed Test Code from Production Build** (#205) - 56% bundle size reduction

### Refactored
- **Applied Newspaper Rule and Fixed max-lines ESLint Warnings** (#214)
  - Extracted helper modules following Clean Code Chapter 5 principles
  - All files now comply with max-lines limits

- **Complete Folder Reorganization and Dead Code Cleanup** (#222)
  - Restructured project folders for better organization
  - Removed unused code and files

- **Service Files Renamed to camelCase Convention** (#220)
  - Standardized service file naming across codebase

- **Renamed computeTimePerformanceScore to calculateTimePerformanceScore** (#215)
  - Consistent function naming convention

- **Shifted Service Tests to Contract-Testing Pattern** (#238)
  - Improved test architecture for better maintainability

- **Added JSDoc Data Contracts for Key Service Functions** (#239)
  - Better documentation and type hints

- **Comment Cleanup per Clean Code Chapter 4** (#218)
  - Removed 230+ lines of commented-out dead code
  - Applied "Don't comment bad code—rewrite it" principle

- **Cleaned Up Unnecessary Files in chrome-extension-app Root** (#219)
  - Removed leftover and redundant files

- **Removed Redundant Tests and Dead Code** (#237)
  - Cleaned up test files and unused code

### Tests Added
- **Unit Tests for Extracted Helper Modules** (#226)
  - Comprehensive test coverage for new helper files

---

## [1.0.0] - 2025-11-19

### Released
- **Chrome Web Store Release** - Initial public release
- CodeMaster - Algorithm Learning Assistant officially published

### Features at Release
- Personalized spaced repetition using Leitner system
- Pattern ladder difficulty progression
- Adaptive session creation with intelligent problem selection
- Tag mastery tracking with 4-gate mastery system
- LeetCode integration with timer and hint system
- Dashboard with analytics and progress tracking
- Dark/light theme support
- Focus area selection and learning plans
- Session history and productivity insights

### Chrome Web Store Preparation (#205)
- Created comprehensive chrome-store folder with all submission materials
- 8 high-quality screenshots (1280x800 PNG)
- Promotional tile (1400x560 PNG)
- Complete documentation: PRIVACY_POLICY.md, TERMS_OF_SERVICE.md, STORE_LISTING.md
- Configured Content Security Policy (CSP) in manifest.json
- All 512px icons present and referenced correctly

---

## Previous Changes

See git commit history for changes prior to V1.0.0 release.
