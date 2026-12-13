# Installation

Build CodeMaster from source and load it into Chrome. The full contributor setup (hooks, commands, code layout) is in [CONTRIBUTING.md](../../CONTRIBUTING.md#-development-setup). Configuration and debugging are in [environment-setup](../environment-setup.md).

## Prerequisites

- **Node.js 18 or newer** and npm (CI runs 18 and 20)
- **Google Chrome**
- **Git**

## Build and load

```bash
git clone https://github.com/smithrashell/CodeMaster.git
cd CodeMaster/chrome-extension-app
npm install
npm run dev        # watch mode, writes to dist/
```

Use `npm run build` instead for a one-off production build.

Then in Chrome:

1. Open `chrome://extensions/` and turn on **Developer mode**.
2. Choose **Load unpacked** and select `chrome-extension-app/dist/`.
3. Open a problem on [leetcode.com](https://leetcode.com/problemset/). The CodeMaster overlay loads on LeetCode pages.
4. Click the toolbar button to open the dashboard. There is no popup; the button opens the dashboard in a tab.

On first install the background worker seeds the bundled problem data. The toolbar badge shows `...` while it does. See [onboarding](../features/onboarding-system.md#install-setup).

After a rebuild, press the reload button on the extension card and refresh any open LeetCode tab. `dist/` is wiped on every build, so keep nothing in it.

## If it doesn't work

| Symptom | Fix |
|---|---|
| `Module not found` during build | Delete `node_modules` and run `npm install` again |
| "Manifest file is missing or unreadable" on load | You selected the wrong folder. Pick `chrome-extension-app/dist/`, and run a build first so it exists |
| Nothing appears on LeetCode | Refresh the tab after loading or reloading the extension. Check the card on `chrome://extensions/` for errors |
| Badge stuck on `...` | Open the service worker console from the extension card. See [troubleshooting](../troubleshooting.md) |

## Next

- [Architecture overview](../architecture/overview.md)
- [Environment setup and debugging](../environment-setup.md)
- [Contributing](../../CONTRIBUTING.md)
