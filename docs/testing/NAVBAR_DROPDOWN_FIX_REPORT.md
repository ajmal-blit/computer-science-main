# Navbar Dropdown Fix Report

## Root cause

The shared `nav-upgrade.js` click handler closed the open dropdown and removed the mobile navigation's `.active` class synchronously while the same click event was bubbling from a menu anchor. That hid the anchor before the browser completed its native link activation, making navigation unreliable, particularly in the mobile menu.

There were two CSS reliability issues as well:

- `phase4.css` sets closed menus to `pointer-events: none`, while earlier CSS can expose a menu through hover/focus states. Hit testing was not consistently enabled for every visible state.
- The sticky header stacking level was `8500`, below the announcement strip's `8501`. The dropdown's own z-index could not escape the header's stacking context.

The menu destinations are native anchors and were preserved. Dropdown toggles are native `type="button"` controls.

## Files modified

| File | Change |
|---|---|
| `nav-upgrade.js` | Defers closing after anchor clicks until the browser's native navigation has run. Adds reusable close helpers, arrow-key link navigation, Home/End support, and Escape focus restoration. Existing outside-click and login/logout behavior is preserved. |
| `phase6.css` | Raises the shared sticky header above page content and the ticker (z-index 9500), keeps it beneath the department drawer/modal layers, gives dropdown menus z-index 9600, and enables pointer events for open, hovered, or focused visible menus while keeping closed menus non-interactive. No palette declarations were changed. |
| `tests/navbar.test.cjs` | Adds six Node tests using a mocked DOM to verify shared-page wiring, destinations, native anchor activation, toggles, outside click, Escape, keyboard navigation, login/logout, and CSS responsive/hit-testing rules. |
| `NAVBAR_DROPDOWN_FIX_REPORT.md` | Records cause and verification. |

## Regression results

Command:

```text
node --test tests/navbar.test.cjs
```

**6 passed, 0 failed.** Coverage includes:

- Department → About (`index.html#about-section`), Faculty Board (`index.html#faculties-section`), Student Community (`index.html#students-section`), and Developers (`about-developers.html`).
- Explore → Learning Resources (`resources.html`) and Events & Activities (`events.html`).
- Portals → Student Insights, Dashboard, Discussion Forum, Department Memories, and Get the App, with their existing destinations.
- Toggle clicks prevent default button behavior; anchor clicks remain uncancelled, navigate before the deferred close, and then close the menu.
- Outside click and Escape close the dropdown and mobile navigation. Escape restores focus to its trigger.
- Arrow Down/Up and Home/End keyboard navigation through dropdown links.
- Login routes to `login.html`; logout calls the existing `CSAuth.logout(true)` path.
- Shared-navbar HTML pages load `nav-upgrade.js`; CSS assertions cover desktop/mobile breakpoints, pointer handling, and stacking order.

Also passed:

- `node --check nav-upgrade.js`
- `node --check tests/navbar.test.cjs`
- `git diff --check -- nav-upgrade.js phase6.css`

The existing app pages with `.site-nav` markup were checked by the shared-navbar test. `login.html` uses a separate login header rather than the shared navbar; the login destination from the shared navbar was tested.

## Runtime-test limitation

No Chrome, Edge, Chromium, or Firefox executable was available on PATH, so desktop and physical/mobile browser clicks were not run. Desktop hover/click and mobile touch behavior were exercised in a mocked DOM interaction test, and the responsive CSS rules were inspected statically. A real-browser smoke test remains advisable.

No authentication implementation, Firebase rules/configuration, PWA configuration, palette, destinations, or page structure was changed. No deployment, commit, or push occurred.
