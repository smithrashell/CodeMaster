# Chrome Messaging Guide

How the dashboard and the LeetCode overlay talk to the background service worker, and how to add a new message. The list of messages is in the [message reference](../api/messages-api.md).

## The rule

UI code never opens IndexedDB or imports a service. It sends a message to the background script, which owns all data access. ESLint enforces this for components and pages (see [coding standards](../development/coding-standards.md)).

## Three ways to send

| Use | When |
|---|---|
| `useChromeMessage(request, deps, options)` | A React component that loads data and needs `loading` and `error` state. Details in the [hooks reference](../api/hooks-api.md). |
| `ChromeAPIErrorHandler.sendMessageWithRetry(message, options)` | Non-React code, or an event handler (a button click) in a component. Same defaults as the hook: 2 retries, 1 s delay, 10 s timeout. Before a retry after a connection failure it pings with `HEALTH_CHECK`. From `shared/services/chrome/chromeAPIErrorHandler.js`. |
| Raw `chrome.runtime.sendMessage` | Avoid. About 20 files still do this, listed in [component refactoring](../development/component-refactoring.md). |

```javascript
import { useChromeMessage } from "../../shared/hooks/useChromeMessage";

const { data, loading, error } = useChromeMessage({ type: "getDashboardStatistics", options: {} }, []);
if (loading) return <Spinner />;
if (error) return <ErrorMessage message={error} />;
const stats = data.result;
```

```javascript
import { ChromeAPIErrorHandler } from "../../shared/services/chrome/chromeAPIErrorHandler";

const response = await ChromeAPIErrorHandler.sendMessageWithRetry({ type: "setNextCellOverride", fromCell, toCell });
```

Responses come in four shapes (`{ result }`, `{ success, data }`, `{ status, data }`, bare). Check the [reference](../api/messages-api.md) for the message you are calling, and always handle `error`.

## What the worker does with a request

All handling is in `src/background/`.

1. `index.js` answers `PING` and `HEALTH_CHECK` immediately.
2. Everything else goes through a queue, but the queue only dispatches: an async handler returns `true` straight away, so handlers overlap. Do not rely on messages finishing in the order they were sent. A request that takes over 10 s is counted as a timeout in the health report.
3. **Duplicates are dropped.** The key is the message `type` plus the sending tab id. If a request with the same key is still running, the new one gets no response at all, and the sender sees a closed channel. Do not fire the same message type twice from one tab and expect both answers. Debounce, or reuse the pending call.
4. `messageRouter.js` looks the `type` up in a registry built from the handler files (`sessionHandlers`, `problemHandlers`, `onboardingHandlers`, `dashboardHandlers`, `strategyHandlers`, `storageHandlers`, `hintHandlers`, `cellTraversalHandlers`). A few messages are handled directly in the router's `switch`. An unknown `type` returns `{ error: "Unknown request type" }`.
5. A handler returns `true` to keep the channel open and **must call `finishRequest()`** when done. If it does not, that key stays "active" and every later request of that type from that tab is silently dropped.

Because the service worker can be stopped by Chrome at any time, the first message after a long idle can fail with "Could not establish connection". That is what the retry and health check are for.

## Adding a message

1. Write a handler in the matching `src/background/handlers/*Handlers.js` file with the signature `(request, dependencies, sendResponse, finishRequest)`. Call a service for the work, send the response in both `.then` and `.catch`, and call `finishRequest` in `.finally`. Return `true`.
2. Add it to that file's exported registry object. No other wiring is needed.
3. Pick one response shape and use the same shape for the error. For a new dashboard-style message, `{ result }` and `{ error }` is the most common.
4. Add a row to the [message reference](../api/messages-api.md).
5. Test the handler with a mocked service. See `src/background/handlers/__tests__/`.

```javascript
getThing: (request, _dependencies, sendResponse, finishRequest) => {
  ThingService.getThing(request.id)
    .then((result) => sendResponse({ result }))
    .catch((error) => sendResponse({ error: error.message }))
    .finally(finishRequest);
  return true;
},
```

## Debugging

- **Worker console:** `chrome://extensions` → CodeMaster → "service worker" → Console. Handlers log what they receive.
- **Health:** send `{ type: "backgroundScriptHealth" }` for request count, timeout count, active requests and queue length.
- **No response at all:** suspect the duplicate rule above, or a handler that never called `finishRequest`.
- **Unknown request type:** the extension build is older than the code, or the handler is not in a registry. Rebuild and reload the extension.

---

**Related:** [Message reference](../api/messages-api.md) · [Hooks reference](../api/hooks-api.md) · [Chrome extension architecture](../architecture/chrome-extension.md) · [Component refactoring](../development/component-refactoring.md)
