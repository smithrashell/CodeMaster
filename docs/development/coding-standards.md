# Coding Standards

Naming, file layout and import rules for CodeMaster. The linting limits and the commit rules are in [CONTRIBUTING.md](../../CONTRIBUTING.md). The lint rules themselves are the source of truth and live in `chrome-extension-app/.eslintrc.json`. This page covers the conventions ESLint can't check.

## File names

| What | Convention | Real examples |
|---|---|---|
| React components | PascalCase `.jsx` | `ProblemDetail.jsx`, `TimerComponents.jsx` |
| Dashboard pages | kebab-case `.jsx` | `overview.jsx`, `learning-path.jsx`, `session-history.jsx` |
| Services | camelCase `.js`, the exported object is PascalCase | `sessionService.js` exports `SessionService` |
| Hooks | camelCase `.js` with a `use` prefix | `useChromeMessage.js`, `useInterviewReadiness.js` |
| Helpers split out of a large file | camelCase, `Helpers` suffix | `sessionInterviewHelpers.js` |
| Utilities | camelCase | `fsrsAdapter.js` |
| Store modules (`shared/db/stores/`) | Named for the store they own, so snake_case where the store is | `tag_mastery.js`, `hint_interactions.js`, `cell_progress.js` |
| Tests | The file under test plus `.test.js`, or in a sibling `__tests__/` folder | `useChromeMessage.test.jsx` |
| CSS | kebab-case. CSS Modules as `Name.module.css` | `theme.css`, `Layout.module.css` |

The convention is for new files. Don't rename an existing file just to match it. If you do, update every import, run `npm run lint` and `npm run build`, and commit the rename on its own.

## Routes

- The content script's routes are PascalCase and are part of its contract with the overlay (`/Probtime`, `/Probstat`, `/Probgen`, `/Settings`, `/SkipReason`, `/Timer`). Don't rename them.
- Dashboard routes are lowercase, with kebab-case for multi-word names: `/progress/learning-progress`, `/sessions/session-history`, `/strategy/node-mastery`, `/settings/data-backup`. They are defined in `src/app/routes/index.jsx`.

## Names inside files

| Kind | Convention |
|---|---|
| Components | PascalCase |
| Hooks | `useThing` |
| Services | PascalCase object (`SessionService`, `ProblemService`) |
| Constants | SCREAMING_SNAKE_CASE (`TOPIC_WINDOW`) |
| Fields stored in IndexedDB | snake_case (`session_type`, `last_activity_time`, `leetcode_id`) |

## Where code goes

```
src/
├── app/        dashboard: components/, pages/, routes/, hooks/, services/ (dashboard data), utils/
├── content/    LeetCode overlay: components/, features/, hooks/, services/
├── background/ service worker: messageRouter.js, handlers/
└── shared/     components, constants, db, hooks, provider, services, utils
```

Code used by more than one entry point belongs in `shared/`. Code used by one belongs next to it. Business logic goes in a service, and database reads and writes go in `shared/db/stores/`. Components contain neither.

## Imports

- Static imports only, at the top of the file. Dynamic `import()` is an ESLint **error**, because it is unreliable in extensions.
- Relative paths for local files. Jest also resolves `@/`, `@shared/`, `@app/` and `@content/`, but the source doesn't use them, so don't introduce them.
- External packages first, then local.

### The data-access rule

UI code reaches data only through a Chrome message. Services and the background may use the database directly.

```javascript
// UI component or page: send a message
import { useChromeMessage } from "../../../shared/hooks/useChromeMessage";

const { data, loading, error } = useChromeMessage({ type: "getSettings" }, [], {
  onSuccess: (response) => setSettings(response.settings),
});
```

```javascript
// Service or background handler: use the service and store directly
import { SessionService } from "../../shared/services/session/sessionService.js";
import { fetchAllProblems } from "../../shared/db/stores/problems.js";
```

```javascript
// UI component: ESLint error
import { SessionService } from "../../shared/services/session/sessionService.js";
import { fetchAllProblems } from "../../shared/db/stores/problems.js";
```

The restriction covers `.jsx` files under `components/`, `pages/`, `popup/` and `content/`. It blocks `shared/db/*`, the dashboard service, and the service folders `problem`, `schedule`, `session`, `hints`, `attempts`, `monitoring`, `storage`, `tags` and `cells`. Chrome-messaging helpers (`services/chrome/`) are allowed, and that is where `ChromeAPIErrorHandler` lives. Adding a new message is described in [chrome-extension-app/CLAUDE.md](../../chrome-extension-app/CLAUDE.md).

## Colors

Use the CSS variables in `src/content/css/theme.css` (`var(--cm-*)`). Hex colors and raw Mantine variables break dark mode. The Mantine-specific rules for badges and segmented controls are in `chrome-extension-app/CLAUDE.md`.

## Checking your work

```bash
npm run lint     # errors fail CI; don't add warnings
npm test
npm run build    # catches broken imports after a rename
```

Update this page when a convention changes. If the code and this page disagree, the code and `.eslintrc.json` win, and the page needs a fix.
