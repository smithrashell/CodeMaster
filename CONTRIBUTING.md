# 🤝 Contributing to CodeMaster

Welcome to the CodeMaster Chrome extension project! This guide will help you get started with contributing to our algorithm mastery learning platform.

**Important**: By submitting code, you agree to our [Contributor License Agreement](#contributor-license-agreement-cla).

## 📋 Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Contributor License Agreement (CLA)](#contributor-license-agreement-cla)
- [Development Setup](#-development-setup)
- [How the Code Is Organized](#-how-the-code-is-organized)
- [Workflow and Commits](#-workflow-and-commits)
- [Code Standards](#-code-standards)
- [Testing](#-testing)
- [Pull Requests](#-pull-requests)
- [Reporting Issues](#-reporting-issues)
- [Recognition](#recognition)

---

## Code of Conduct

### Our Pledge

We pledge to make participation in CodeMaster a harassment-free experience for everyone, regardless of age, body size, disability, ethnicity, gender identity and expression, level of experience, nationality, personal appearance, race, religion, or sexual identity and orientation.

### Expected Behavior

- ✅ Be respectful and inclusive
- ✅ Provide constructive feedback
- ✅ Accept criticism gracefully
- ✅ Focus on what's best for the project and community

### Unacceptable Behavior

- ❌ Harassment, trolling, or personal attacks
- ❌ Publishing others' private information
- ❌ Any conduct that would be inappropriate in a professional setting

**Enforcement**: Violations may result in removal from the project. Contact RashellSSmith@gmail.com to report issues.

---

## Contributor License Agreement (CLA)

**By submitting code to CodeMaster, you agree to the following terms:**

### Grant of Copyright License

You hereby grant to Rashell Smith (the "Project Owner") and to recipients of software distributed by the Project a **perpetual, worldwide, non-exclusive, royalty-free, irrevocable copyright license** to:

1. **Use** your contributions in CodeMaster
2. **Reproduce, modify, and create derivative works** from your contributions
3. **Publicly display and perform** your contributions
4. **Distribute** your contributions under any license, including:
   - The current GNU AGPL v3 license
   - Future alternative commercial licenses
   - Any other open source or proprietary license

### Grant of Patent License

You grant the Project Owner a **perpetual, worldwide, non-exclusive, royalty-free, irrevocable patent license** to:
- Make, use, sell, and import your contributions
- License your contributions under different terms

### Representations and Warranties

You represent and warrant that:

1. **Original Work**: Your contribution is your original creation OR you have rights to submit it
2. **Legal Right**: You have legal authority to grant the above licenses
3. **Third-Party Code**: If your contribution includes third-party code:
   - You have identified all such code
   - The third-party code is compatible with AGPL v3
   - You have included proper attribution

### What This Means

✅ **You can:**
- Publicly claim you contributed to CodeMaster
- Use your contributions in your own projects
- Fork CodeMaster under AGPL v3 terms

✅ **Project Owner can:**
- Include your contribution in CodeMaster
- Sell commercial licenses of CodeMaster (including your contribution)
- Change CodeMaster's license in the future
- Enforce copyright on your contribution

❌ **You cannot:**
- Revoke this license
- Prevent commercial licensing of your contribution
- Claim exclusive rights to your contribution once submitted

### Why This CLA Exists

This CLA allows CodeMaster to:
1. **Dual license**: Offer AGPL v3 for community + paid licenses for businesses
2. **Enforce copyright**: Take legal action against license violations
3. **Future flexibility**: Migrate to a different license if needed
4. **Protect contributors**: Clear legal standing for all contributions

**If you're uncomfortable with these terms**, you can contribute by:
- Reporting bugs
- Suggesting features
- Improving documentation (docs-only PRs may not require CLA)
- Supporting the community

### Acceptance

**By submitting a Pull Request, you indicate your acceptance of this CLA.**

For corporate contributors or questions, contact: RashellSSmith@gmail.com

---

## 🚀 Development Setup

### Prerequisites

- **Node.js 18 or newer** and npm (CI runs Node 18 and 20)
- **Google Chrome**
- **Git**

### First run

```bash
git clone https://github.com/smithrashell/CodeMaster.git
cd CodeMaster
.githooks/setup.sh          # enables the commit-message hook (see below)
cd chrome-extension-app
npm install
npm run dev                 # webpack in watch mode, writes to dist/
```

Then load the extension: open `chrome://extensions/`, turn on Developer mode, choose **Load unpacked**, and select `chrome-extension-app/dist/`. After a rebuild, press the reload button on the extension card. There is no popup. The toolbar button opens the dashboard.

`setup.sh` just runs `git config core.hooksPath .githooks`. You can do that by hand instead.

### Commands

Run these from `chrome-extension-app/`:

| Command | What it does |
|---|---|
| `npm run dev` | Development build, watch mode |
| `npm run build` | Production build (`webpack.production.js`) |
| `npm run build:dev` | One-off development build |
| `npm run lint` / `lint:fix` | ESLint over `src` |
| `npm run format` | Prettier over js, jsx, json, css and md files |
| `npm test` | Jest |
| `npm run test:watch` | Jest in watch mode |
| `npm run test:coverage` | Jest with a coverage report |
| `npm run test:ci` | What CI runs: coverage, no watch |

Dashboard data comes from the extension's own IndexedDB through the background script. To develop the dashboard UI against fake data, set `USE_MOCK_SERVICE=true` in `chrome-extension-app/.env`. More setup detail is in [docs/environment-setup.md](docs/environment-setup.md).

---

## 🏗️ How the Code Is Organized

The extension has three webpack entry points, all under `chrome-extension-app/src/`:

| Folder | Runs as |
|---|---|
| `content/` | Content script on LeetCode pages (timer, sidebar, session UI) |
| `background/` | The MV3 service worker. `messageRouter.js` sends each message to a handler in `handlers/` |
| `app/` | The standalone dashboard |
| `shared/` | Used by all three: `components`, `constants`, `db`, `hooks`, `provider`, `services`, `utils` |

The one rule that shapes everything:

> **UI code never touches the database or a service directly.** Components and pages send a message to the background script (`useChromeMessage` or `ChromeAPIErrorHandler`). The background calls a service, and services read and write IndexedDB.

```
Component → useChromeMessage → background handler → service → db store (IndexedDB)
```

ESLint enforces it. Importing `shared/db/*` or a service folder from a `.jsx` file under `components`, `pages`, `content` is an **error**. To add a new data operation, follow the steps in [chrome-extension-app/CLAUDE.md](chrome-extension-app/CLAUDE.md) ("How to Add New Database Operations").

For the layout in more detail, see [docs/architecture/project-structure.md](docs/architecture/project-structure.md). Per-area references are in [docs/](docs/README.md).

---

## 🔄 Workflow and Commits

### Branches

Branch from `main` and open the pull request back to `main`. Name branches `type/short-description`, with the same type words as commits: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`, `chore/`.

### Commit messages

**One line per commit.** The `commit-msg` hook in `.githooks/` rejects anything with a second non-empty line, so there is no body and no footer.

```
type(scope): description
```

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`. The hook does not check the type, but reviewers will. Over 100 characters prints a warning and still commits. Aim for under 72.

```
feat(sessions): pause new problems when the due backlog is too long
fix(db): pass the upgrade transaction when creating the standard_problems store
docs(fsrs): replace the invented Leitner doc with an FSRS scheduling doc
```

Put the detail in the pull request description instead.

### Day to day

1. Branch from `main`.
2. Make the change, with tests.
3. `npm run lint` and `npm test`.
4. Load the built extension and try the feature on a real LeetCode page.
5. Commit, push, open a pull request.

---

## 📏 Code Standards

### Linting

Configured in `chrome-extension-app/.eslintrc.json`: `eslint:recommended`, `react`, `react-hooks` and `jsx-a11y`. Prettier is available through `npm run format` and is not part of lint.

**Errors** (these fail CI): undefined or unused variables (prefix unused ones with `_`), `debugger`, async promise executors, **dynamic `import()`** (extensions can't rely on it, use static imports), and the two restricted-import rules above and below.

**Warnings** (limits scale with the kind of file):

| Files | Max lines | Function lines | Complexity | Params |
|---|---|---|---|---|
| Default | 400 | 100 | 20 | 5 |
| `components/`, `pages/` | 400 | 130 | 30 | 5 |
| `services/` | 600 | 130 | 30 | 6 |
| `utils/` | 400 | 130 | 30 | 6 |
| `db/` | 800 | 150 | 25 | 5 |
| algorithm and FSRS/Leitner utils | 400 | 150 | 35 | 7 |

Test files are exempt from the size limits. A handful of warnings exist today. Don't add new ones.

### Naming

| Kind | Convention | Example |
|---|---|---|
| React components | PascalCase `.jsx` | `ProblemGenerator.jsx` |
| Dashboard pages | kebab-case `.jsx` | `learning-path.jsx` |
| Services | camelCase `.js`, exported object in PascalCase | `sessionService.js` exports `SessionService` |
| Hooks | camelCase, `use` prefix | `useChromeMessage.js` |
| Helpers split out of a big file | camelCase with a `Helpers` suffix | `sessionInterviewHelpers.js` |
| Store modules in `shared/db/stores/` | Named for the store they own | `tag_mastery.js`, `hint_interactions.js` |
| Constants | SCREAMING_SNAKE_CASE | `TOPIC_WINDOW` |

Record fields persisted in IndexedDB are snake_case (`session_type`, `last_activity_time`, `leetcode_id`). More in [docs/development/coding-standards.md](docs/development/coding-standards.md).

### Colors and themes

Use the CSS variables from `src/content/css/theme.css` (`var(--cm-modal-bg)`, `var(--cm-status-easy)`, and so on) and not hex values or raw Mantine variables, so dark mode works. [chrome-extension-app/CLAUDE.md](chrome-extension-app/CLAUDE.md) has the full list and the Mantine rules for badges and segmented controls.

### Performance

- Use static imports. Avoid repeated IndexedDB reads in hot paths (hint interactions, message handlers). Cache, or batch inside one transaction.
- Keep Chrome message round trips few.

### Privacy

CodeMaster stores everything locally in the browser. Don't add network calls that send user data anywhere, and don't log problem content or personal information.

---

## 🧪 Testing

Jest with jsdom, React Testing Library and `fake-indexeddb`. Run `npm test`.

- **Where tests go:** in a `__tests__/` folder next to the code, or as `*.test.js(x)` beside it. Cross-cutting ones live in `chrome-extension-app/test/`. Helper files named `*Helpers.js` or `*TestHelpers.js` are not treated as tests.
- **Global setup** (`test/setup.js`) loads `fake-indexeddb`, and mocks the logger and the performance monitor for every test.
- **Never use the production `dbHelper` in a test.** ESLint errors on it. Use `createTestDb()` from `test/testDbHelper.js`, which gives you a fresh in-memory database with the full schema. Details are in [docs/development/testing-framework.md](docs/development/testing-framework.md).
- **Mock every new import** in an existing test file that touches the module you changed. Jest won't tell you a test now reaches into a real module.
- **Expectations:** new behavior comes with tests. A bug fix comes with a test that fails without the fix.
- **Coverage floor** (checked by `test:ci`): 40% branches and functions, 50% lines and statements.

### Continuous integration

Pull requests run two workflows:

- **Run Checks** (`main.yml`): Node 18, `npm run lint`, `npm test`.
- **Test Suite** (`test.yml`): Node 18 and 20, `lint`, `test:ci` with coverage, then `npm run build`.

Both must pass.

---

## 🔍 Pull Requests

Before you open one:

1. `npm run lint` is clean of errors and adds no warnings.
2. `npm test` passes.
3. You loaded the build in Chrome and tried the change.
4. Documentation is updated if you changed behavior, a message type, or a data model. If you add or change an IndexedDB store, bump `DB_VERSION` in `src/shared/db/core/dbVersion.js` and add the migration.

In the description, say **what changed and why**, how you tested it, and link the issue (`Fixes #123`). There is no PR template, so keep it short. Because commits are one line, the description is where the context goes.

A maintainer reviews every pull request. CI must be green, and for UI changes, a reviewer will run the build.

By submitting a pull request you accept the [CLA](#contributor-license-agreement-cla) above.

---

## 📝 Reporting Issues

Search existing issues first.

**Bugs:** include the steps to reproduce, what you expected, the Chrome version, the extension version (`chrome://extensions/`), your OS, and console output. For anything about sessions or data, the **service worker** console is the useful one: on `chrome://extensions/`, choose **Inspect views: service worker**. Screenshots help.

**Feature requests:** describe the use case first, then your proposed solution and the alternatives you considered.

---

## 📚 Further Reading

- [docs/README.md](docs/README.md): documentation index
- [docs/architecture/project-structure.md](docs/architecture/project-structure.md): code layout
- [docs/development/testing-framework.md](docs/development/testing-framework.md): test infrastructure
- [chrome-extension-app/CLAUDE.md](chrome-extension-app/CLAUDE.md): architecture rules, data-access rules and theming rules
- [Chrome extension documentation](https://developer.chrome.com/docs/extensions/)

---

## Recognition

### Contributors List

All code contributors will be added to `CONTRIBUTORS.md` with:
- Your name (GitHub username if you prefer)
- Link to your GitHub profile
- Brief description of contributions

### Hall of Fame

Significant contributors may be recognized in:
- README.md acknowledgments
- Chrome Web Store listing (if substantial contribution)
- Project website (future)

### Ways to Contribute Beyond Code

- Report high-quality bugs
- Suggest valuable features
- Help other users in issues/discussions
- Write tutorials or blog posts
- Share CodeMaster with your network

---

Thank you for contributing to CodeMaster! 🧠✨

Your contributions help developers worldwide master algorithms more effectively through intelligent spaced repetition and personalized learning.