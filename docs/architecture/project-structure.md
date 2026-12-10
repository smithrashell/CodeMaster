# Project Structure

Where things live. This page lists folders, not files. File lists go stale within a week, so use your editor's search for those.

## Repository

```
CodeMaster/
├── chrome-extension-app/   the extension (all source, build config, tests)
├── docs/                   documentation, indexed by docs/README.md
├── data/                   source data for the problem classification pipeline
├── scripts/                one-off tooling (analyze_coverage.py, generate_strategy_data.js)
├── .github/workflows/      CI: main.yml, test.yml (plus the Claude review workflows)
├── .githooks/              the commit-msg hook and setup.sh
├── README.md, CONTRIBUTING.md, CHANGELOG.md
└── LICENSE, PRIVACY_POLICY.md, TERMS_OF_SERVICE.md, STORE_LISTING.md, COPYRIGHT_HEADERS.md
```

## chrome-extension-app/

```
chrome-extension-app/
├── src/                  source (below)
├── public/               manifest.json, app.html, icons, images (copied into dist/)
├── test/                 Jest setup (setup.js), testDbHelper.js, utils/
├── dist/                 build output (gitignored)
├── webpack.config.js     development build
├── webpack.production.js production build
├── webpack.minimal.js    legacy build (npm run build:legacy)
├── jest.config.js
├── .eslintrc.json
├── CLAUDE.md             architecture, data-access and theming rules
└── package.json
```

### Build entry points

Webpack builds three bundles, written to `dist/` as `background.js`, `content.js` and `app.js`. There is no popup. The toolbar button opens the dashboard (`app.html`).

| Bundle | Entry | Runs in |
|---|---|---|
| `background.js` | `src/background/background.production.js` (production) or `background.development.js` (dev) | MV3 service worker |
| `content.js` | `src/content/content.jsx` | leetcode.com pages |
| `app.js` | `src/app/app.jsx` | the dashboard tab |

The development entry also loads the in-extension test harness (`core-business-tests.js`). Production does not. See [testing-framework.md](../development/testing-framework.md).

`public/manifest.json` declares the permissions (`activeTab`, `storage`, `notifications`), the host permission `https://leetcode.com/*` and the content script.

## src/

```
src/
├── app/         dashboard
├── background/  service worker
├── content/     LeetCode overlay
└── shared/      used by all three
```

### src/app/ (dashboard)

| Folder | Holds |
|---|---|
| `pages/` | One folder per section: `dashboard`, `progress`, `sessions`, `strategy`, `settings`, `help`, `layout`. Page files are kebab-case (`learning-path.jsx`) |
| `routes/` | `index.jsx`, the router: `/`, `/progress/*`, `/sessions/*`, `/strategy/*`, `/settings/*`, `/help` |
| `components/` | By feature: `analytics`, `cells` (the DS×technique grid), `charts`, `dashboard`, `learning`, `onboarding`, `overview`, `productivity`, `settings`, `shared` |
| `services/dashboard/` | Functions that assemble each page's data. The background calls them |
| `hooks/`, `utils/`, `config/`, `css/`, `styles/` | As named |

### src/background/ (service worker)

`messageRouter.js` merges the handler maps in `handlers/` into one registry, keyed by the message `type`. Handlers are grouped by domain: `sessionHandlers`, `problemHandlers`, `dashboardHandlers`, `hintHandlers`, `onboardingHandlers`, `storageHandlers`, `strategyHandlers`, `cellTraversalHandlers`, plus `sessionTypeResolver.js` (picks the type for an unqualified session request). `index.js` registers the Chrome listeners (messages, the toolbar click, `onInstalled`, `onStartup`), and `backgroundHelpers.js` holds shared handler plumbing.

### src/content/ (LeetCode overlay)

| Folder | Holds |
|---|---|
| `features/` | The overlay's screens: `navigation` (the main menu), `problems` (generator, timer, submission, skip reason, problem detail), `settings`, `statistics` |
| `components/` | Smaller pieces: `forms`, `help`, `navigation`, `onboarding`, `problem`, `strategy`, `timer`, `ui` |
| `App.jsx` | The overlay's routes (`/Probtime`, `/Probstat`, `/Probgen`, `/Settings`, `/SkipReason`, `/Timer`) |
| `css/` | Includes `theme.css`, the `--cm-*` variables |

### src/shared/

| Folder | Holds |
|---|---|
| `db/core/` | Connection, schema and version (`dbVersion.js`, `storeCreation.js`), the helper factory and the test-isolation helpers |
| `db/stores/` | One module per store or query area (`sessions`, `attempts`, `problems`, `tag_mastery`, `cell_progress`, ...) |
| `db/migrations/` | Backup and restore, the migration orchestrator and migration safety checks |
| `services/` | Business logic, by domain: `attempts`, `cells`, `chrome`, `dataIntegrity`, `focus`, `hints`, `monitoring`, `problem`, `schedule`, `session`, `storage` |
| `utils/` | `fsrs/` (the scheduler adapter), `leitner/` (box helpers and attempt records), `logging`, `performance`, `session`, `storage`, `timing`, `ui`, `dataIntegrity` |
| `constants/` | Bundled data: node and problem classification (`masteryNodes.js`, `problemRelatedness.js`, `solutionChain.js`, `cellStats.js`) and JSON (`standard_problems_classified.json`, `strategy_data.json`, `node_mastery.json`, `pattern_stats.json`) |
| `hooks/` | `useChromeMessage`, `useStrategy`, `useInterviewReadiness`, `useNavigation`, `useThemeColors`, `useAnimatedClose` |
| `components/` | `error`, `navigation`, `storage`, `theme`, `timer`, `ui` |
| `provider/` | React context providers (app, navigation, theme, previous route) |

Details: the schema is in [database-schema.md](database-schema.md), the database functions in [database-api.md](../api/database-api.md), the services in [services-api.md](../api/services-api.md), and scheduling in [fsrs-scheduling.md](../features/fsrs-scheduling.md).

## Where does new code go?

| You are adding | Put it in |
|---|---|
| A new message the UI can send | A handler in `background/handlers/<domain>Handlers.js`, calling a service. Steps in `chrome-extension-app/CLAUDE.md` |
| Business logic | `shared/services/<domain>/` |
| A query or write on a store | `shared/db/stores/` |
| A new store, or a new index | `shared/db/core/storeCreation.js`, bump `DB_VERSION` in `dbVersion.js`, add a migration |
| Data for a dashboard page | `app/services/dashboard/`, exposed through `dashboardHandlers.js` |
| A dashboard page | `app/pages/<section>/` and a route in `app/routes/index.jsx` |
| An overlay screen | `content/features/` and a route in `content/App.jsx` |
| A component used by more than one entry point | `shared/components/` |
| A test | A `__tests__/` folder beside the code (see [testing-framework.md](../development/testing-framework.md)) |

## Tests

Tests sit next to the code in `__tests__/` folders. `test/` holds only the global Jest setup and the database helper. In total there are well over a hundred test files. Run `npm test` for the current count.
