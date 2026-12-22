# Onboarding System

"Onboarding" means three separate things in CodeMaster. They share a name and a service file, but they run in different places and store different state.

| Kind | What it does | Runs in | State (IndexedDB `settings` store) |
|---|---|---|---|
| **Install setup** | Seeds the bundled problem data and default settings | Background worker | `installation_onboarding_complete` |
| **Tours** | Walks a new user through the dashboard and the LeetCode overlay | Dashboard, content script | `app_onboarding`, `content_onboarding` |
| **Onboarding sessions** | Limits the first session so it is gentle | Session creation | none (counted from completed sessions) |

All of the first two live in `src/shared/services/focus/onboardingService.js`, with defaults and debug helpers in `onboardingServiceHelpers.js`. The background handlers that expose them are in `src/background/handlers/onboardingHandlers.js`.

## Install setup

`onboardUserIfNeeded()` runs from `initializeInstallationOnboarding()` (`background/backgroundHelpers.js`) on install, update and browser start. It reads `standard_problems`, `problems`, `tag_mastery`, `strategy_data` and `cell_progress`, and only does work when something is missing:

- **Standard data missing**: seeds the bundled standard problems and strategy data, then adds the unclassified-problem exclusions.
- **User data missing** (no `problems` or no `tag_mastery`): writes default settings. Mastery records are not seeded. They are created by the first attempt.
- **Older installs**: reseeds when `standard_problems` carry stale classifications, and rebuilds node mastery and `cell_progress` from attempt history when `tag_mastery` records lack `node_type` or `cell_progress` is empty.

When all data is present it returns straight away. The toolbar badge shows `...` only if there is work to do. Problems inside it are caught and returned as `success: true` with a warning, so setup never blocks the dashboard.

`installation_onboarding_complete` is written once that run finishes. The toolbar button checks it and shows "still setting up" until then, and the page tours wait for it too. See [Chrome extension](../architecture/chrome-extension.md) for the lifecycle.

## Dashboard welcome

`app/components/onboarding/WelcomeModal.jsx` is a five-step modal shown on the dashboard until the user finishes or completes it: welcome, core features, the dashboard pages, how a first session works, and a closing step.

`useAppOnboarding` reads `checkOnboardingStatus` and shows the modal while `is_completed` is false. Finishing sends `completeOnboarding`. Closing the modal hides it for that visit only, so it comes back next time.

## LeetCode tours

Three tours run in the content script, and each is shown once.

**Main tour** (`ContentOnboardingTour`, mounted in `content/features/navigation/main.jsx`). Nine steps: welcome, the CodeMaster menu button, opening the menu, the navigation panel, the problem generator, statistics, settings, a guided jump to the generator, and a completion step. Targets are selectors such as `#cm-menuButton`, so it points at the real overlay. It shows on a LeetCode page load whenever `content_onboarding.is_completed` is false.

It is marked complete only when the user reaches the end or takes the guided step into the problem generator. Skipping or closing it hides it for that page load only, and the next LeetCode page starts it again from step 1. The step counter is not saved while the tour runs: `updateContentOnboardingStep` and `getResumeStep` exist in the service, but nothing in the UI calls them.

**Timer mini-tour** (`ProblemPageTimerTour`). Three steps, shown on a `/problems/...` page only after the main tour is complete. Completion is `page_progress.timer_mini_tour`.

**Page tours** (`PageSpecificTour`, driven by `usePageTour` and configured in `pageTourConfigs.js`). One tour per overlay page, matched from the route:

| Page id | Route | What it covers |
|---|---|---|
| `probgen` | `/Probgen` | Problem cards, difficulty badges, the NEW badge, the info icon |
| `probtime` | `/Probtime` | Problem analysis, concept primers, solution approaches |
| `timer` | `/Timer` | The solving banner, timer and hints |
| `probstat` | `/Probstat` | The analytics overview |
| `settings` | `/Settings` | Adaptive sessions, time limits and the other settings |

A page tour shows only when install setup is complete and `page_progress[pageId]` is false.

The dashboard has no page tours. `pageTourConfigs.js` notes that its onboarding is the welcome modal.

## State and messages

Two records in the `settings` store, created on first check:

- `app_onboarding`: `is_completed`, `current_step`, `completed_steps`, timestamps.
- `content_onboarding`: the same fields, plus `screenProgress`, `interactionProgress`, `page_progress` (one flag per page tour, plus `timer_mini_tour`), `lastActiveStep` and `resumeData`. Finishing the main tour fills in the step fields and `screenProgress`, and each page tour sets its `page_progress` flag. `interactionProgress` and `resumeData` stay at their defaults.

Messages: `checkInstallationOnboardingStatus`, `checkOnboardingStatus`, `completeOnboarding`, `checkContentOnboardingStatus`, `updateContentOnboardingStep`, `completeContentOnboarding`, `checkPageTourStatus`, `markPageTourCompleted`, `resetPageTour`, and `onboardingUserIfNeeded`. Their request and response shapes are in the [messages reference](../api/messages-api.md).

## Replaying a tour

There is no replay button. The pieces that exist:

- `localStorage.setItem('force-content-onboarding', 'true')` on a LeetCode page forces the main tour to show.
- In a development build, `window.debugOnboarding` offers `resetAllTours()`, `resetPage(id)`, `checkAllPagesStatus()` and `getFullRecord()`. It is not defined in production.
- `resetPageTour` is also a message, and `resetOnboarding`, `resetContentOnboarding` and `resetAllPageTours` exist in the service, but nothing in the UI calls them.

## Onboarding sessions

Until the user completes one session, the session builder treats them as onboarding: shorter sessions, one focus node, Easy difficulty and no reviews. The numbers are in [Adaptive sessions](adaptive-sessions.md#onboarding), and `SessionLimits` (`shared/utils/session/sessionLimits.js`) holds the limits.

The `WelcomeBackModal` on the dashboard is a different feature: it recalibrates after a long absence. It has nothing to do with onboarding.

---

**Related:** [Chrome extension](../architecture/chrome-extension.md) · [Adaptive sessions](adaptive-sessions.md) · [Database schema](../architecture/database-schema.md)
