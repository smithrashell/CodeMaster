# Refactoring Components

A working guide for cleaning up a component, plus the state of the codebase as of the 2.0.0 release. An earlier version of this page was an audit with line numbers for files that have since been renamed, split or deleted (`popup.jsx`, `probgen.jsx`, `ExpandablePrimerSection`). Its three planned hooks were never built, so it was removed. See [hooks-implementation.md](hooks-implementation.md).

## When a component needs it

ESLint tells you. The thresholds for `components/` and `pages/` are 130 lines per function and complexity 30 (see [CONTRIBUTING.md](../../CONTRIBUTING.md)). Other signs:

- several `useState` calls plus an effect that fetches,
- the same fetch-and-loading code copied between screens,
- a component that both decides what to show and works out the numbers it shows.

`npm run lint` is the to-do list. At the 2.0.0 release it reports **no warnings in any component**. The four it does report are two `max-params` in `shared/db/stores/cellProblemSelection.js` and two `require-await` in interview tests.

## How to do it

1. **Pin the behavior first.** If the component has no test, write one that renders it and checks the visible result. A refactor with no test is a rewrite.
2. **Pull state and effects into a hook.** The component keeps rendering. The hook returns the values and handlers. Where the hook goes: [hooks-implementation.md](hooks-implementation.md).
3. **Pull pure logic into a helper file** next to the component (`fooHelpers.js`). Plain functions are easy to test and keep complexity out of the JSX. The repo does this heavily (`mainHelpers.js`, `ProblemGeneratorHelpers.js`, `AdaptiveSettingsHelpers.jsx`).
4. **Split the JSX only along real boundaries**: a section with its own data, or a piece that repeats. Don't split to hit a line count.
5. **Replace hand-written message code with `useChromeMessage`** (below).
6. **Run** `npm run lint`, `npm test` and `npm run build`, then load the extension and use the screen.

Commit the refactor on its own, with no behavior change in the same commit, so a regression is easy to bisect.

## Replacing raw `chrome.runtime.sendMessage`

The old callback style needs its own error check, has no timeout and no retry:

```javascript
chrome.runtime.sendMessage({ type: "getSettings" }, (response) => {
  if (chrome.runtime.lastError) { /* easy to forget */ return; }
  setSettings(response.settings);
});
```

`useChromeMessage` (or `ChromeAPIErrorHandler.sendMessageWithRetry` outside a component) gives you retries with backoff, a timeout, error notifications and timing logs:

```javascript
const { data, loading, error } = useChromeMessage({ type: "getSettings" }, [], {
  onSuccess: (response) => setSettings(response.settings),
});
```

**Where this stands:** both styles are in the tree. Roughly 20 files still call `chrome.runtime.sendMessage` directly, a few of them the messaging wrappers themselves (for example in `content/features/settings`, `content/features/problems`, `content/components/timer` and `app/hooks/useAccessibilitySettings.js`), against about 60 call sites using `useChromeMessage` or `sendMessageWithRetry`. The raw calls work and the lint rules allow them, because the rule is "no direct database or service access", not "no raw messaging". Move one when you are already in that file for another reason, and don't open a sweeping migration for it.

## Known leftovers

- `content/components/timer/timercomponent.jsx` is the `TimerBanner`. It is imported by `content/App.jsx` and is the one lowercase component file. It sits beside `TimerComponents.jsx`, and the names are one letter apart. Renaming it to `TimerBanner.jsx` is safe if you update that import.
- `content/services/chromeMessagingService.js` is a second messaging wrapper, with its own timeout, retry and cache, next to `ChromeAPIErrorHandler`. Prefer `useChromeMessage` and `ChromeAPIErrorHandler` for new code.

## Testing a refactored component

Test through the rendered output. Mock the hook or the message layer, not the internals you just moved:

```javascript
jest.mock("../../../shared/hooks/useChromeMessage");
useChromeMessage.mockReturnValue({ data: { settings }, loading: false, error: null });
```

If you extracted a hook, test the hook directly with `renderHook`. If you extracted helpers, test them as plain functions. Details and the database rules for tests are in [testing-framework.md](testing-framework.md).
