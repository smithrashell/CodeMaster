# Component Development Guide

How to add a React component, where it goes, and the rules ESLint enforces. Examples are from the current code.

## Where it goes

There are two UIs, and they do not share a component library.

| UI | Location | Look |
|---|---|---|
| Dashboard (`app.js`) | `src/app/components/<feature>/` for components, `src/app/pages/<area>/` for routed pages | Mantine (`@mantine/core`) |
| LeetCode overlay (`content.js`) | `src/content/components/<feature>/` | Small hand-built primitives in `content/components/ui/` (`Button`, `Badge`, `Alert`, `Tooltip` and others). No Mantine |
| Used by both | `src/shared/components/<category>/` | Theme toggles, error boundaries, the timer. Keep these free of dashboard-only or overlay-only assumptions |

Hooks go in `app/hooks/`, `content/hooks/` or `shared/hooks/` by the same rule. Put a component in `shared/` only when both UIs actually use it.

## Structure

Functional components with hooks, a named export plus a default export where the file already does that, and no prop-types (the codebase does not use `PropTypes`). Document props in a JSDoc comment instead.

```jsx
import { Card, Text } from "@mantine/core";

/**
 * Shows one focus node with its mastery progress.
 * @param {{ node: object, onSelect?: (id: string) => void }} props
 */
export function FocusNodeRow({ node, onSelect }) {
  return (
    <Card withBorder onClick={() => onSelect?.(node.id)}>
      <Text fw={600}>{node.label}</Text>
    </Card>
  );
}

export default FocusNodeRow;
```

File names are PascalCase and match the main export (`FocusNodeRow.jsx`). Helpers extracted from a component sit beside it as camelCase `.js` files (`cellTraversalHelpers.js`).

Keep components short. ESLint warns above 130 lines per function and complexity 30 in `components/` and `pages/`. Pull data loading into a hook and sub-views into sibling files when you hit that.

## Getting data

UI code never reads IndexedDB or imports services. It asks the background worker. ESLint makes this an **error** in `components/**`, `pages/**` and `content/**`: imports from `shared/db/*` and from the service folders (`problem`, `schedule`, `session`, `hints`, `attempts`, `monitoring`, `storage`, `tags`, `cells`) are rejected.

- Loading state for a render: `useChromeMessage(request, deps, options)` returns `{ data, loading, error, retry }`.
- From an event handler: `ChromeAPIErrorHandler.sendMessageWithRetry(message)`.
- New data needs a new message. See the [messaging guide](chrome-messaging.md#adding-a-message) and the [message reference](../api/messages-api.md).

Always render the three states: loading, error and empty. New installs have no attempts, so most dashboard views start empty.

Dynamic `import()` is banned by ESLint (Chrome extension bundles do not load it reliably). Use static imports.

## Styling and theme

Use theme variables, not hex colors, so dark mode works. The variables are in `src/content/css/theme.css` (`--cm-modal-bg`, `--cm-tooltip-bg`, `--cm-accent-bg`, `--cm-status-easy`, `--cm-status-medium`, `--cm-status-hard` and others). ESLint carries this as a guideline comment, not a rule, so reviewers catch it.

```jsx
<div style={{ backgroundColor: "var(--cm-modal-bg)", color: "var(--cm-modal-text)" }} />
```

Plain `.css` files and a few `.module.css` files exist (`Layout.module.css`, `SegmentedControl.module.css`, `Help.module.css`). Use a CSS module when a component needs its own classes. In the overlay, scope class names so LeetCode's own styles don't collide. The overlay is injected into someone else's page.

## Tests

Put tests in a `__tests__/` folder beside the component, named `<Component>.test.jsx`, using React Testing Library and Jest (jsdom):

```jsx
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { FocusNodeRow } from "../FocusNodeRow";

it("shows the node label", () => {
  render(<MantineProvider><FocusNodeRow node={{ id: "a", label: "Arrays" }} /></MantineProvider>);
  expect(screen.getByText("Arrays")).toBeInTheDocument();
});
```

Mock `useChromeMessage` or `ChromeAPIErrorHandler` rather than the background worker. Run `npm test -- FocusNodeRow` from `chrome-extension-app/`. See [testing](../development/testing-framework.md).

## Checklist

1. Right folder for the UI it belongs to
2. Data through a message, never a service or DB import
3. Loading, error and empty states
4. Theme variables, no hex colors
5. A test, and `npm run lint` clean

Related: [project structure](../architecture/project-structure.md) · [coding standards](../development/coding-standards.md) · [hooks reference](../api/hooks-api.md) · [component refactoring](../development/component-refactoring.md)
