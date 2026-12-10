# Hooks API Reference

The custom React hooks in the repo, by where they live. Signatures are copied from the source. Patterns for writing a new one are in [hooks-implementation.md](../development/hooks-implementation.md).

Remember the data-access rule: a hook in UI code gets data by sending a message to the background (`useChromeMessage`), never by importing a service or a store.

## Shared (`src/shared/hooks/`)

### `useChromeMessage(request, deps = [], options = {})`

Sends `request` (an object with a `type`) to the background script and tracks the response. The standard way for any UI code to read data.

```javascript
const { data, loading, error, retry, refetch, isRetrying, retryCount } =
  useChromeMessage({ type: "getSettings" }, [], {
    onSuccess: (response) => setSettings(response.settings),
    onError: (message) => console.error(message),
  });
```

| Option | Default | Meaning |
|---|---|---|
| `immediate` | `true` | Send on mount and whenever `deps` change. With `false`, call `refetch()` yourself |
| `onSuccess(response)` / `onError(message)` | none | Callbacks |
| `maxRetries` | `2` | Retries on failure |
| `retryDelay` | `1000` ms | Initial delay before a retry |
| `timeout` | `10000` ms | Per-request timeout |
| `showNotifications` | `true` | Show an error notification (with Retry and Report buttons) on final failure |

`data` is the whole response object, so the payload is usually `data.result` for the dashboard handlers. Timings are logged, slow requests (over 5 s) are warned about, and in development the last 100 timings are kept on `window.chromeMessageMetrics`. Updates after unmount are ignored. The messages themselves are covered in [chrome-messaging.md](../guides/chrome-messaging.md).

### `useStrategy({ problem, tags })`

Hint ladder and node primers for the current problem. It is pure derivation from bundled data (the problem's verified solution chain and the primer map), so there is no fetch and no loading state.

```javascript
const { ladder, rungs, totalRungs, source, hasLadder, primers, hasPrimers } =
  useStrategy({ problem, tags });
```

`problem` needs one of `leetcode_id`, `id`, `problem_id` or `slug`. `source` is `'chain'` when the ladder comes from the problem's solution chain, `'primer'` for a problem outside the classified set, or `null`.

### `useInterviewReadiness(settings)`

Asks the background (`getInterviewReadiness`) which interview modes are unlocked. Returns `{ interviewLikeUnlocked, fullInterviewUnlocked, reasoning, ... }`. It **fails closed**: while loading, and on a timeout (3 s) or error, Full Interview reads as locked. The companion export `isFullInterviewLocked(readiness)` is true unless `fullInterviewUnlocked === true`. Both settings screens use it to disable the Full Interview option and show `reasoning`.

### `useThemeColors()`

Resolves the `--cm-*` CSS variables to actual color strings, for chart libraries that can't read CSS variables, with fallbacks. Returns an object of named colors and updates when the theme changes.

### `useNavigation()`

State for the dashboard sidebar: `{ active, activeLink, showSettingsSubmenu, setActive, setActiveLink, setShowSettingsSubmenu }`, kept in step with the router location.

### `useAnimatedClose(isOpen, animationDuration)`

Keeps a sidebar mounted long enough to play its closing animation. Returns `{ shouldRender, isClosing }`. The default duration is `SIDEBAR_CLOSE_DURATION_MS`.

## Dashboard (`src/app/hooks/`)

### `usePageData(pageType, options = {})`

Loads one dashboard page's data.

```javascript
const { data, loading, error, refresh } = usePageData("learning-progress");
```

| `pageType` | Message sent |
|---|---|
| `learning-progress` | `getLearningProgressData` |
| `goals` | `getGoalsData` |
| `stats` | `getStatsData` |
| `session-history` | `getSessionHistoryData` |
| `productivity-insights` | `getProductivityInsightsData` |

An unknown `pageType` throws. When `USE_MOCK_SERVICE=true` (`shouldUseMockDashboard()`), it calls the matching function in `mockDashboardService.js` instead of messaging the background. `data` is the handler's `result`.

### Others

| Hook | For |
|---|---|
| `useAccessibilitySettings` | Loading and saving accessibility settings (with `useAccessibilitySettingsSave`) |
| `useTimerSettings` | Timer settings state, dirty flag and save |
| `useStorageData` | Storage health and cleanup recommendations |
| `useAppOnboarding`, `useWelcomeBack` | First-run onboarding, and the welcome-back flow for users returning after a gap |
| `useStatsState`, `useProductivityData`, `useProductivityInsights` | Derive KPI, heatmap and insight data from the dashboard state for the stats and productivity pages |
| `useMultiSelectState`, `useMultiSelectLogic` | State and filtering for the custom multi-select |

## Overlay (`src/content/hooks/`)

| Hook | For |
|---|---|
| `useFloatingHintState`, `useFloatingHintLogic`, `useFloatingHintHandlers` | The floating hint button. Hints are an ordered ladder that unlocks one rung at a time, so state is a single revealed count |
| `useHintThemeColors` | Hint colors for light and dark |

Feature-specific hooks that sit beside their screen (for example `useInterviewModeResolution` in `content/features/problems/`) follow the same rules.
