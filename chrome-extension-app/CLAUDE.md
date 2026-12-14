# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## ⚠️ CRITICAL RULES - READ FIRST ⚠️

### **NEVER REVERT CODE WITHOUT EXPLICIT USER PERMISSION**

**NEVER** run any of these commands without the user explicitly asking:
- `git reset`
- `git reset --hard`
- `git checkout -- <file>`
- `git checkout <commit> -- <file>`
- `git revert`
- `git stash drop`
- Any other command that discards or reverts code changes

**IF YOU NEED TO TEST SOMETHING:**
- Create a new branch
- Use `git stash` (but never `git stash drop`)
- Ask the user first

**LOSING USER'S WORK IS UNACCEPTABLE** - Always commit work before exploring alternatives.

### **COMMIT MESSAGE RULES**

**ALL commits must use single-line messages** - Multi-line commits are automatically rejected by git hooks.

**Format**: `type(scope): description`

**Examples**:
- `fix(goals): remove onboarding badges after session completion`
- `feat(dashboard): add statistics chart for hint usage`
- `refactor(db): simplify session query logic`

**Commit Types**:
- `feat` - New feature
- `fix` - Bug fix
- `docs` - Documentation changes
- `style` - Code style changes
- `refactor` - Code refactoring
- `test` - Adding or updating tests
- `chore` - Maintenance tasks

**Setup Git Hooks** (for enforcing commit rules):
```bash
.githooks/setup.sh
```

See `.githooks/README.md` for more details.

## Development Commands

- **Build for production**: `npm run build`
- **Development build with watch**: `npm run dev`
- **Linting**: `npm run lint`
- **Auto-fix linting issues**: `npm run lint:fix`
- **Format code**: `npm run format`
- **Run tests**: `npm test`
- **Run tests in watch mode**: `npm run test:watch`
- **Run tests with coverage**: `npm run test:coverage`
- **Run tests for CI**: `npm run test:ci`

## Project Architecture

### Chrome Extension Structure

This is a Chrome extension with three webpack entry points (see `webpack.config.js`). There is no popup: clicking the toolbar button opens the dashboard.
- **content**: Content script for LeetCode integration (`src/content/content.jsx`)
- **background**: Service worker (`src/background/`). Webpack builds `background.development.js` in dev and `background.production.js` in production; the in-extension test harness (`core-business-tests.js`) is only imported by the development entry. Messages are routed by `messageRouter.js` to the files in `handlers/`.
- **app**: Standalone dashboard application (`src/app/app.jsx`)

### Core Architecture Components

**Database Layer** (`src/shared/db/`):
- Uses IndexedDB, currently at version 57 — the number lives in `src/shared/db/core/dbVersion.js` (`DB_VERSION`, shared by the production helper, `openDatabase()` and the test DB). Check it before quoting a number here, it moves often
- Key stores: `problems`, `sessions`, `attempts`, `tag_mastery` (now holds DS/technique **node** mastery records, not flat LeetCode tags), `standard_problems`, `cell_progress`, `node_relationships`, `hint_interactions`, `session_analytics`
- `pattern_ladders` and `tag_taxonomy` (formerly `tag_relationships`) were both deleted (migrations v51 and v54) — see `docs/traversal-algorithm-spec.md` for what replaced them
- Central database helper in `index.js` manages schema and connections

**Service Layer** (`src/shared/services/`):
- `ProblemService`: Problem fetching, session creation, adaptive algorithms
- `SessionService`: Session lifecycle management and completion tracking
- `AttemptsService`: Problem attempt tracking and statistics
- `TagService`: Node/cell mastery and learning state management (name predates the node-mastery migration; still keyed by `tag` internally)
- `ScheduleService`: Spaced repetition scheduling logic

**Dashboard Service Layer** (`src/app/services/`):
- `dashboardService`: Aggregates data from multiple sources for dashboard analytics
- `mockDashboardService`: Development mock service for UI testing
- All dashboard data access goes through background script Chrome messaging

**Key Business Logic**:
- **FSRS scheduling**: Each attempt updates a per-problem stability and difficulty through the `ts-fsrs` adapter (`src/shared/utils/fsrs/fsrsAdapter.js`); review dates follow from them, and box levels (1-8) are derived from stability
- **DS×Technique Cell System**: Problem selection and progression tracked over a data-structure × technique grid, not flat tags — see `docs/traversal-algorithm-spec.md`. Replaced the old tag-based Pattern Ladders system (deleted).
- **Adaptive Sessions**: Dynamic session length and content based on performance
- **Node Mastery Engine**: Tracks per-node windowed success rate (ring buffer + hysteresis), not ladder completion

### Data Flow

1. Problems are fetched from LeetCode via content scripts
2. Session problems are selected using adaptive algorithms over DS×technique cells
3. Attempts are tracked and analyzed for performance metrics
4. Node/cell mastery is recalculated based on windowed success rates
5. Future sessions are adapted based on historical performance

### UI Architecture

**Shared Components** (`src/shared/components/`):
- Uses Mantine UI library for consistent styling
- Theme support with dark/light mode toggle
- Recharts for analytics visualization
- Modular CSS with CSS modules for component styling

**Route Structure**:
- Dashboard with progress and statistics views
- Problem generator and session management
- Settings with adaptive session controls
- Analytics with detailed performance breakdowns

### Extension Integration

**Content Script**: Overlays on LeetCode pages to capture problem data and provide timer functionality
**Background Script**: Handles inter-tab communication and data persistence

## Dashboard Architecture

### Dashboard Data Contract

The dashboard uses a unified data service that returns a flattened structure for component compatibility:

```javascript
{
  // Flattened properties for direct component access
  statistics: { totalSolved, mastered, inProgress, new },
  averageTime: { overall, Easy, Medium, Hard },
  successRate: { overall, Easy, Medium, Hard },
  allSessions: [...],
  
  // Structured data sections
  sessions: { allSessions, sessionAnalytics, productivityMetrics },
  // No currentTier -- the tier system was deleted (tag_taxonomy removal).
  // masteredTags/focusTags/mastery.tag are legacy field names that now hold
  // DS/technique node ids, not LeetCode tags -- see dashboardMasteryHelpers.js.
  mastery: { masteredTags, focusTags, unmasteredTags, masteryData, allTagsData, learningState },
  goals: { learningPlan: { cadence, focus, guardrails, missions } }
}
```

### Background Script Endpoints

Dashboard pages communicate with the background script via Chrome messaging. Current handlers live in `dashboardHandlers.js` -- confirm against that file before relying on a name here, several of the ones this doc used to list (`getTagMasteryData`, `getLearningPathData`, `getMistakeAnalysisData`) no longer exist:

- `getStatsData`: Overview page statistics and metrics
- `getLearningProgressData`: Progress tracking and box level data
- `getGoalsData`: Learning plan configuration and missions
- `getSessionHistoryData`: Session history and analytics
- `getProductivityInsightsData`: Productivity metrics and insights
- `getLearningEfficiencyData`: Learning efficiency analytics
- `getFocusAreaAnalytics` / `getAvailableTagsForFocus`: Focus-area selection data
- `getInterviewAnalytics`: Interview-mode transfer/readiness analytics
- `getLearningStatus`: Onboarding/practice-history status (used to gate the Reminders UI)

### Dashboard Pages

**usePageData Hook**: All dashboard pages use this hook for data fetching:
```javascript
const { data, loading, error, refresh } = usePageData('page-type');
```

**Mock vs Real Data**: Controlled by `.env` file setting `USE_MOCK_SERVICE=false`

### Error Handling

- Chrome messaging failures are handled gracefully with error states
- Loading states prevent UI flashing during data fetch
- Retry functionality available on all pages
- Fallback to empty states when no data available

### Testing Strategy

- **Unit Tests**: `src/app/services/__tests__/` - Test service functions in isolation
- **Integration Tests**: `src/app/__tests__/integration/` - Test page data flow
- **Mock Data**: Development mock service for UI testing without database

### Troubleshooting Dashboard Issues

1. **No Data Showing**: Check `.env` file - set `USE_MOCK_SERVICE=true` for development
2. **Chrome Messaging Errors**: Verify background script is loaded and handlers are registered
3. **Performance Issues**: Check console for timing logs and database query performance
4. **Mock Data Issues**: Use browser console: `enableMockMode()` and reload

## Performance Guidelines

### Import Strategy
- **NEVER use dynamic imports** (`await import()`) in performance-critical paths
- Dynamic imports add 2-3ms overhead per call and should be avoided in:
  - Background script message handlers
  - Hint interaction systems
  - Real-time UI operations
- **Use static imports** at the top of files for all production code
- Reserve dynamic imports only for code-splitting large components that aren't performance-critical

### Chrome Extension Performance
- **Cache module references** in background script on startup
- **Avoid repeated IndexedDB queries** - cache frequently accessed data
- **Minimize Chrome messaging round trips** - batch operations when possible
- **Avoid excessive console.log** in performance-critical paths during development
- Keep hint interactions and UI operations under 5ms target

### Database Operations
- **Batch IndexedDB operations** when possible
- **Cache problem/session context** rather than querying per interaction
- **Use efficient IndexedDB indexes** for frequent queries
- **Avoid blocking the main thread** with large database operations

## Database Access Rules

**CRITICAL**: All UI component database access MUST go through the background script using Chrome messaging. Services may access the database directly for business logic operations.

### Database Access Policy

#### ✅ ALLOWED Direct Database Access:
- **Services**: `src/shared/services/` and `src/app/services/` (business logic layer)
- **Background Script**: `src/background/` (Chrome messaging handlers)
- **Test Files**: Direct access for test setup and assertions
- **Migration/Utility Scripts**: Backup, restore, and maintenance operations

#### ❌ PROHIBITED Direct Database Access:
- **All UI Components**: Content scripts and dashboard pages
- **All React Components**: Must use Chrome messaging instead

### Required Architecture Flow
```
UI Components/Pages → useChromeMessage/ChromeAPIErrorHandler → Background Script → Services → Database
                                                                    ↑
                                                                Services can access DB directly
```

### How to Add New Database Operations
1. Create the function in `src/app/services/dashboard/` (for example `dashboardService.js`) and export it
2. Import it in `src/background/handlers/dashboardHandlers.js` and add an entry to `dashboardHandlers`, keyed by the message type. `getStatsData` is the pattern to copy:
   ```javascript
   getStatsData: (request, _dependencies, sendResponse, finishRequest) => {
     getStatsData(request.options || {})
       .then((result) => sendResponse({ result }))
       .catch((error) => sendResponse({ error: error.message }))
       .finally(finishRequest);
     return true;
   },
   ```
3. `src/background/messageRouter.js` already spreads every handler map into one registry, so there is nothing else to register. A handler for a different domain goes in the matching file (`problemHandlers.js`, `sessionHandlers.js`, and so on)
4. UI calls via: `ChromeAPIErrorHandler.sendMessageWithRetry({ type: 'getStatsData', options })`

### Examples of Correct Usage
```javascript
// ✅ CORRECT - Dashboard page
const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
  type: 'getHintAnalyticsData',
  filters: { startDate, endDate }
});

// ❌ INCORRECT - Dashboard page  
const analytics = await HintInteractionService.getSystemAnalytics(); // NEVER DO THIS
```

This architecture ensures:
- Consistent error handling and retry logic
- Proper Chrome extension security model
- Centralized database access control
- Better performance through background script caching

### ESLint Enforcement

The codebase uses ESLint rules to enforce this architecture:

#### Database Access Restrictions:
- UI components are prevented from importing database or service modules directly
- ESLint errors will occur if components try to bypass Chrome messaging
- Services are allowed direct database access as they are the business logic layer

#### Chrome Extension Compatibility:
- **No Dynamic Imports**: Dynamic imports (`await import()`) are prohibited as they don't work reliably in Chrome extensions
- **Static Imports Only**: All imports must be at the top of files using static import syntax
- **Context-Aware Function Limits**: Different complexity limits for different file types:
  - Components/Pages: 130 lines max
  - Services: 130 lines max, complexity 30
  - Database operations: 150 lines max
  - Algorithm files: 150 lines max, complexity 35

## Development Notes

- Uses Webpack for bundling with separate dev/prod configurations
- React 18 with functional components and hooks
- IndexedDB for persistent local storage without backend dependency
- Chrome extension manifest v3 architecture
- ESLint and Prettier for code quality

## Theming Guidelines

### CSS Variable System (CSS-First Theming)

All colors in the dashboard should use CSS variables from `src/content/css/theme.css`. This ensures proper dark mode support and maintainability.

#### ✅ DO: Use CSS Variables
```jsx
// Modal backgrounds
backgroundColor: 'var(--cm-modal-bg)'
color: 'var(--cm-modal-text)'

// Tooltips
backgroundColor: 'var(--cm-tooltip-bg)'
border: '1px solid var(--cm-tooltip-border)'
color: 'var(--cm-tooltip-text)'

// Accent/info cards
backgroundColor: 'var(--cm-accent-bg)'
color: 'var(--cm-accent-text)'

// Status indicators (difficulty levels)
color: 'var(--cm-status-easy)'   // Green
color: 'var(--cm-status-medium)' // Yellow/Orange
color: 'var(--cm-status-hard)'   // Red

// Charts
stroke: 'var(--cm-chart-primary)'
stroke: 'var(--cm-chart-success)'
stroke: 'var(--cm-chart-warning)'

// General theming
backgroundColor: 'var(--cm-card-bg)'
backgroundColor: 'var(--cm-bg-secondary)'
color: 'var(--cm-text-dimmed)'
color: 'var(--cm-text-secondary)'
```

#### ❌ DON'T: Use Hardcoded Hex Colors
```jsx
// These will break in dark mode!
backgroundColor: '#ffffff'     // Use var(--cm-modal-bg)
backgroundColor: '#1a1b1e'     // Use var(--cm-modal-bg)
backgroundColor: '#f8fafc'     // Use var(--cm-bg-secondary)
color: '#1a202c'               // Use var(--cm-tooltip-text)
color: isDark ? '#fff' : '#000' // Use var(--cm-modal-text)
```

#### ❌ DON'T: Use Mantine Color Variables Directly
```jsx
// These don't adapt to dark mode properly
backgroundColor: 'var(--mantine-color-blue-0)'  // Use var(--cm-accent-bg)
backgroundColor: 'var(--mantine-color-green-0)' // Use var(--cm-card-bg)
```

#### Adding New Theme Variables
1. Add variable to `:root` section in `theme.css` (light mode value)
2. Add corresponding override in `body[data-theme="dark"]` section
3. Use the variable in components via `var(--cm-new-variable)`

#### CSS File Organization
- `src/content/css/theme.css` - CSS variables (scoped to `.cm-extension` for content scripts)
- `src/app/css/dashboard.css` - Dashboard-specific styles (unscoped)
- Dashboard app loads both files; content scripts only load theme.css

### Dark Mode Badge Text Color Fix

When badges appear with poor contrast in dark mode, use Mantine's official approaches instead of direct CSS overrides:

#### ✅ PREFERRED: Mantine Styles API
```javascript
// In theme configuration
Badge: {
  styles: (theme) => {
    const isDarkMode = document.body?.getAttribute('data-theme') === 'dark';
    return {
      root: isDarkMode ? {
        color: '#ffffff !important',
        '&:hover': {
          color: '#ffffff !important',
        }
      } : {}
    };
  }
}
```

#### ✅ PREFERRED: Variant Color Resolver
```javascript
const variantColorResolver = (input) => {
  const isDarkMode = document.body?.getAttribute('data-theme') === 'dark';
  
  if (isDarkMode && input.variant === 'light') {
    const result = defaultVariantColorsResolver(input);
    return {
      ...result,
      color: '#ffffff',
      hoverColor: '#ffffff',
    };
  }
  
  return defaultVariantColorsResolver(input);
};
```

#### ❌ AVOID: Direct CSS Overrides
- Do not add CSS rules like `[data-theme="dark"] .mantine-Badge-root { color: #ffffff !important; }`
- Direct overrides bypass Mantine's design system and can cause maintenance issues
- Use Mantine's official theming APIs for better integration and maintainability

#### ❌ PROHIBITED: SegmentedControl CSS Overrides
Never add direct CSS overrides for SegmentedControl components like:
```css
/* Fix SegmentedControl in dark mode */
body[data-theme="dark"] .mantine-SegmentedControl-root {
  background-color: #1f2a38;
}

body[data-theme="dark"] .mantine-SegmentedControl-label {
  color: #ffffff !important;
}

body[data-theme="dark"] .mantine-SegmentedControl-control[data-active] {
  background-color: #1e3a8a !important;
}

body[data-theme="dark"] .mantine-SegmentedControl-control[data-active] .mantine-SegmentedControl-label {
  color: #ffffff !important;
}
```
- These overrides break Mantine's component architecture
- Use component styles in the theme provider instead