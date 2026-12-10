# API Documentation

Where to find the interfaces in CodeMaster. Each page is written from the code and says which files are its source of truth.

| You want to know | Read |
|---|---|
| Which messages the background worker answers, with fields and response shapes | [Message reference](api/messages-api.md) |
| How to send a message, how the worker queues them, how to add one | [Messaging guide](guides/chrome-messaging.md) |
| Service methods (sessions, attempts, scheduling, mastery, interview) | [Services API](api/services-api.md) |
| IndexedDB stores, indexes and the store helpers | [Database API](api/database-api.md) and [Database schema](architecture/database-schema.md) |
| React hooks (`useChromeMessage`, `useInterviewReadiness`, ...) | [Hooks API](api/hooks-api.md) |
| How sessions are created, resumed and completed | [Session management](architecture/session-management.md) |
| The DS x technique cell model behind problem selection | [Traversal algorithm spec](traversal-algorithm-spec.md) |
| Which Chrome APIs the extension uses, and the permissions | [Chrome API usage](architecture/chrome-api-usage.md) |

## How the layers fit

```
React UI (dashboard, overlay)
   | useChromeMessage / sendMessageWithRetry
   v
Background worker: messageRouter -> handlers
   v
Services (shared/services, app/services)
   v
DB stores (shared/db/stores) -> IndexedDB "CodeMaster"
```

UI code never reaches past the first arrow. The folder layout is in [project structure](architecture/project-structure.md).
