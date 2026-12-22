# Writing Hooks

How hooks are written in this codebase and why. The list of existing hooks and their signatures is in [hooks-api.md](../api/hooks-api.md).

An earlier version of this page was a plan for three hooks (`useChromeRuntime`, `useAsyncState`, `useProblemNavigation`). None of them was ever built. The need they described was met by `useChromeMessage` and the per-feature hooks below. If you are tempted to add a general-purpose hook, check that list first.

## Where a hook lives

| If it is used by | Put it in |
|---|---|
| more than one entry point | `src/shared/hooks/` |
| only the dashboard | `src/app/hooks/` |
| only the overlay | `src/content/hooks/`, or beside its screen in `content/features/<feature>/` |

Name it `useThing` in a camelCase `.js` file. Put the hook's logic in the hook and keep the component to rendering. A component with many `useState` calls and effects is a hook waiting to be extracted (see [component-refactoring.md](component-refactoring.md)).

## The rules that apply to every hook

1. **No direct data access.** A hook in UI code reaches data through `useChromeMessage` or `ChromeAPIErrorHandler`. ESLint rejects imports of `shared/db/*` and the service folders from components, pages and content files.
2. **Static imports only.** Dynamic `import()` is an ESLint error.
3. **Honor `react-hooks/exhaustive-deps`.** If you must silence it (see the keyed-memo pattern below), say why in the comment on the same line.
4. **Don't update state after unmount.** `useChromeMessage` guards this with an `isMounted` ref and clears its timers in the cleanup. Do the same in anything that waits.

## Patterns that are used

### Get data from the background: `useChromeMessage`

```javascript
const { data, loading, error, refetch } = useChromeMessage(
  { type: "getSettings" }, [], { onSuccess: (r) => setSettings(r.settings) }
);
```

It retries with backoff, times out, logs timings and shows an error notification. Don't re-implement any of that. If a screen needs a loading state, an error state and a refresh, wrap it once as a hook, as `usePageData` does for the dashboard.

### Wrap a screen's data in one hook: `usePageData`

`usePageData(pageType)` maps a page name to a message type and returns `{ data, loading, error, refresh }`. With `USE_MOCK_SERVICE=true` it reads from `mockDashboardService.js` instead of messaging. When you add a dashboard page, add it to `PAGE_CONFIG` with its message type and a mock function. See [chrome-extension-app/CLAUDE.md](../../chrome-extension-app/CLAUDE.md) for the handler side.

### Derive, don't fetch: `useStrategy`

If the data is bundled with the extension, a hook should compute it with `useMemo`, with no effect, no loading state and no message. `useStrategy` builds the hint ladder and primers from constants. The earlier version asked the background whether the strategy data had been seeded and blocked every render on the answer, to read static text.

It also shows the memo-keying trick for callers that pass fresh object and array literals each render: build a stable key (`tags.join("|")`, the problem id) and depend on that, not on the object.

```javascript
const tagKey = tags.join("|");
const ladder = useMemo(
  () => StrategyService.getHintLadder(problem, tags),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on identity, not on the freshly-allocated arrays
  [problemKey, tagKey]
);
```

### Fail closed when the answer gates something: `useInterviewReadiness`

When a hook's result decides whether the user may do something, its default and its error state must be the *restrictive* answer. `useInterviewReadiness` starts with Full Interview locked, and keeps it locked on a timeout or error, so a slow or failed check can't hand out a mode the background would refuse. Pair that with a helper (`isFullInterviewLocked`) so every caller applies the same rule, and keep the real enforcement in the background. The hook only mirrors it for the UI.

### Split a big hook by concern

The floating hint button is three small hooks: `useFloatingHintState` (one revealed-rungs counter), `useFloatingHintLogic` (ordered reveal rules) and `useFloatingHintHandlers` (open and close). Each is testable on its own and each stays under the lint size limits. Prefer this to one hook returning twenty values.

## Testing a hook

Use `renderHook` from `@testing-library/react` and mock what the hook talks to. For anything built on `useChromeMessage`, mock `ChromeAPIErrorHandler`:

```javascript
jest.mock("../services/chrome/chromeAPIErrorHandler", () => ({
  sendMessageWithRetry: jest.fn(),
  showErrorReportDialog: jest.fn(),
}));
jest.mock("../utils/logging/errorNotifications", () => ({ showErrorNotification: jest.fn() }));
```

Test the three states (loading, data, error) and the one thing the hook exists for. `src/shared/hooks/useChromeMessage.test.jsx` and `src/shared/hooks/__tests__/` have working examples. Global setup already mocks `chrome.*`, so most tests only need to set what the message returns. For a hook that gates behavior (like `useInterviewReadiness`), test the failure paths first: timeout, error response and no `chrome.runtime`.

More on running tests: [testing-framework.md](testing-framework.md).
