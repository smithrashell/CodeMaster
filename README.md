# 🧠 CodeMaster: Algorithm Mastery Assistant

**CodeMaster** is a personalized learning and productivity Chrome Extension that helps developers master data structures and algorithms through a smart, pattern-based spaced repetition system. It integrates with platforms like LeetCode to track your progress, adapt your sessions, and reinforce long-term retention using FSRS spaced repetition and a data-structure × technique progression grid.

---

## 🚀 Key Features

- 🧠 **FSRS Scheduling** (Free Spaced Repetition Scheduler): each attempt updates a per-problem stability and difficulty, and review dates follow from them
- 🔁 **Box levels** derived from stability, shown on the dashboard (box 8 counts as mastered)
- 🧩 **Data-structure × technique grid** that decides which problems to practice next and when to move on
- 📊 **Dashboard Analytics** with Recharts: node mastery, box distribution, session trends, and problem activity
- 📈 **Adaptive Sessions** that adjust session length, new-problem count and difficulty from your recent accuracy, solve speed, and time away
- 🧠 **Node Mastery Engine** tracking windowed success rates per data structure and technique
- 🧰 **Extension Mode** overlays Codemaster on LeetCode for in-browser problem capturing and annotation

---

## 📸 Screenshots

### Dashboard Analytics & Progress
![Dashboard Analytics](./github-assets/1-dashboard-analytics.png)
*Track your progress with comprehensive analytics: node mastery, problem distribution, and session trends*

![Learning Path Visualization](./github-assets/8-learning-path-visualization.png)
*Visualize your learning journey across the data-structure × technique grid*

### Learning Goals & Focus Areas
![Learning Goals](./github-assets/2-learning-goals-focus-areas.png)
*See which data structure × technique pairs you're working on, the gates left to clear, and what unlocks next*

### LeetCode Integration
![LeetCode Integration](./github-assets/3-leetcode-integration.png)
*Seamlessly integrated with LeetCode - track problems, hints, and timer directly on the platform*

![Timer & Hints](./github-assets/5-timer-hints.png)
*Built-in timer with smart hints system to guide you when stuck*

### Problem Management
![Problem Generator](./github-assets/4-problem-generator.png)
*Adaptive session generation based on your performance and learning patterns*

![Problem Submission](./github-assets/6-problem-submission.png)
*Track attempts, perceived difficulty, and notes for every problem you solve*

### Settings & Customization
![Settings](./github-assets/7-settings.png)
*Customize your learning experience with adaptive session controls and preferences*

---

## 🔧 Installation

### Prerequisites

- **Node.js** (v16 or higher) - [Download here](https://nodejs.org/)
- **Google Chrome** browser with Developer Mode enabled
- **Git** for version control

### Quick Start

1. **Clone the repository**
   ```bash
   git clone https://github.com/smithrashell/CodeMaster.git
   cd CodeMaster
   ```

2. **Install dependencies**
   ```bash
   cd chrome-extension-app
   npm install
   ```

3. **Build the extension**
   ```bash
   # Development build with watch mode
   npm run dev
   
   # Or production build
   npm run build
   ```

4. **Load the extension in Chrome**
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable **Developer mode** (toggle in top right)
   - Click **Load unpacked**
   - Select the `chrome-extension-app/dist` folder
   - The CodeMaster extension should now appear in your extensions

5. **Start developing**
   - Visit [LeetCode](https://leetcode.com/problemset/algorithms/) to see the extension in action
   - Use the extension popup or standalone dashboard for full functionality

### Development Commands

```bash
# Chrome extension development (run from chrome-extension-app/ directory)
npm run dev          # Development build with watch mode
npm run build        # Production build
npm run lint         # Code linting
npm run lint:fix     # Auto-fix linting issues
npm run test         # Run test suite
npm run test:watch   # Run tests in watch mode
npm run format       # Format code with Prettier
```

## 🧪 Testing

### Unit tests (Jest)

```bash
cd chrome-extension-app
npm test               # Run the Jest suite
npm run test:watch     # Re-run on change
npm run test:coverage  # With coverage (global thresholds: 50% lines, 40% branches)
npm run test:ci        # What CI runs
```

Jest uses `fake-indexeddb`, so database code is exercised without a browser.

### In-extension integration tests

`src/background/core-business-tests.js` runs the core business logic (session creation, mastery gates, review scheduling, interview fallback, and so on) against a real IndexedDB inside the extension. It is bundled **only in the development build** (`npm run dev` or `npm run build:dev`); the production build excludes it.

1. Run `npm run dev`, then load or reload the extension from `chrome://extensions`.
2. Click **service worker** on the CodeMaster card to open its console.
3. Run:

```javascript
await enableTesting()                          // creates and seeds the isolated CodeMaster_test database
await testCoreBusinessLogic({ verbose: true }) // runs every test and prints a summary
```

Tests run against `CodeMaster_test`, never your real `CodeMaster` data. If a test database from an older build is stale, delete it and re-seed:

```javascript
indexedDB.deleteDatabase('CodeMaster_test')
await enableTesting({ force: true })
```

Options:

| Call | Options |
|---|---|
| `enableTesting(options)` | `force` (re-seed even if already seeded), `verbose` |
| `testCoreBusinessLogic(options)` | `verbose`, `quick`, `cleanup` (default `true`), `timeout` (ms, default 30000) |

Individual tests can be run on their own, for example `await testMasteryGates()`, `await testSessionCreation()` or `await testSpacedRepetition()`. If a session comes back with no problems, `await diagnoseSessionCreation()` reports store counts, active cells, adaptive settings and the `createSession` result step by step.

### Project Structure

```
CodeMaster/
├── chrome-extension-app/    # Chrome extension source code
│   ├── src/
│   │   ├── app/             # Standalone dashboard application
│   │   ├── content/         # LeetCode page integration
│   │   ├── background/      # Service worker: message handlers, in-extension tests
│   │   └── shared/          # Shared utilities, services, components
│   ├── public/              # Extension manifest and assets
│   └── dist/                # Built extension files (load this in Chrome)
├── docs/                    # Comprehensive documentation hub
│   ├── getting-started/     # Installation and quick start guides
│   ├── architecture/        # System design and technical architecture
│   ├── development/         # Contributing, coding standards, testing
│   ├── features/           # Learning algorithms and system features
│   ├── api/                # Service and database API references
│   └── troubleshooting/    # Common issues and solutions
└── README.md               # Project overview and quick navigation
```

### Next Steps

- 📖 **[Complete Documentation Hub](docs/README.md)** - Comprehensive technical documentation and guides
- 🚀 **[Quick Start Installation](docs/getting-started/installation.md)** - Get running in 15 minutes
- 🏗️ **[Architecture Overview](docs/architecture/overview.md)** - Understand the system design
- 🤝 **[Contributing Guide](CONTRIBUTING.md)** - Developer workflow, CLA, and standards
- 🛠️ **[API References](docs/api/)** - Services and database API documentation
- 🎯 **[Learning Features](docs/features/)** - spaced repetition, adaptive sessions, cell progression
- 🐛 **[Troubleshooting](docs/troubleshooting/)** - Common issues and solutions

---

## 📜 License

CodeMaster is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**.

### What This Means

✅ **You can:**
- Use CodeMaster for personal or commercial purposes
- Modify the source code
- Distribute modified versions
- Contribute to the project

⚠️ **You must:**
- Share source code of modified versions under AGPL v3
- Preserve copyright and license notices
- State changes made to the code
- Make source code available to network users (if you host a modified version)

❌ **You cannot:**
- Relicense under different terms (without permission)
- Hold the author liable for damages
- Use CodeMaster trademarks without permission

### Commercial Licensing

For businesses that cannot comply with AGPL v3 requirements (e.g., proprietary modifications, no source disclosure), **alternative commercial licenses** are available.

**Contact**: RashellSSmith@gmail.com for commercial licensing inquiries.

### Contributing

By contributing code to CodeMaster, you agree to our [Contributor License Agreement](CONTRIBUTING.md#contributor-license-agreement-cla), which allows us to:
- Offer dual licensing (AGPL v3 + commercial)
- Enforce copyright protection
- Maintain project flexibility

See [CONTRIBUTING.md](CONTRIBUTING.md) for full details.

---

**Copyright (C) 2025 Rashell Smith**

See [LICENSE](LICENSE) for the complete license text.

