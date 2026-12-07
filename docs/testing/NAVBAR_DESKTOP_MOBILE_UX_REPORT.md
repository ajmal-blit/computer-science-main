# Shared Navbar Desktop and Mobile UX Report

## Root cause

The shared navbar had three sources of dropdown state that could disagree:

1. `nav-upgrade.js` only changed `.open` from click handlers, so desktop hover was handled separately by CSS and did not reliably update `aria-expanded`.
2. `style.css` exposed dropdowns through `:hover` and `:focus-within`, while `phase4.css` applied opacity, visibility, and pointer-event rules to those same menus. A dropdown could appear without matching JavaScript/ARIA state or be visible while pointer events were disabled. Touch browsers can also retain hover state after a tap.
3. Link clicks must use native anchor activation. Closing `.open` synchronously during the anchor click can hide the target before the browser finishes that activation, so the existing deferred close behavior had to remain.

## Implementation

- `nav-upgrade.js` now uses `(hover: hover) and (pointer: fine)` plus Pointer Events to identify mouse hover. Mouse entry opens the menu; mouse leave schedules a 180ms close, canceled when the pointer returns. Mouse clicks do not undo hover opening.
- Touch and pen input do not open through hover. Tap toggles the selected menu, and opening another dropdown closes the previous one. Touch focus does not pre-open the menu before its click.
- Keyboard focus opens the menu; Arrow Up/Down and Home/End move through links. Escape closes the dropdown/mobile drawer and restores focus without reopening the menu.
- Link activation remains native. Menu/drawer cleanup is deferred until after the click dispatch.
- `phase6.css` makes closed menus non-interactive even when legacy hover CSS matches, enables hit testing only for open menus, and keeps the header/dropdowns above the ticker and page content. Existing colors and visual styling are preserved.
- The mobile navigation drawer remains in place and closes after a menu link is activated or an outside click occurs.

## Files changed

- `nav-upgrade.js`
- `phase6.css`
- `tests/navbar.test.cjs`
- `docs/testing/NAVBAR_DESKTOP_MOBILE_UX_REPORT.md`

No Firebase, PWA, database rules, page content, or menu destinations were changed.

## Automated tests

Run with:

```text
node --test tests/firebase-safety.test.cjs tests/navbar.test.cjs tests/pwa.test.cjs
```

Result: **33 passed, 0 failed** (15 Firebase safety, 11 navbar, and 7 PWA tests). Navbar regression tests cover:

- All 11 HTML pages with the shared `.site-nav` load `nav-upgrade.js`, `phase4.css`, and `phase6.css`.
- Department, Explore, Portals, authenticated My Card, and admin Manage Student Cards destinations remain native anchors with the same URLs.
- Mouse hover opens; the pointer-leave delay is 180ms; re-entry cancels closing; mouse click keeps the hovered menu open.
- Touch pointer entry does not hover-open; tap opens, toggles closed, and switches between dropdowns with accurate `aria-expanded` values.
- Every default Portal/Department/Explore anchor preserves its destination and is not prevented by the close handler.
- Outside click, Escape, keyboard focus, arrow/Home/End navigation, login, logout, and mobile drawer selection.
- A tap on a navbar item outside the open dropdown closes that dropdown while the mobile drawer stays available until navigation.
- CSS suppresses closed hover-only menus and retains the current responsive menu breakpoints and stacking.

Syntax and whitespace checks:

`node --check nav-upgrade.js`, `node --check tests/navbar.test.cjs`, and `git diff --check -- nav-upgrade.js phase6.css tests/navbar.test.cjs` all completed successfully.

## Actual browser testing and remaining differences

Automated tests use a mocked DOM and simulated Pointer Events; they are not browser tests. Chrome and Edge are installed, but headless attempts in this environment did not produce a rendered DOM (Chrome reported a GPU process startup failure; Edge returned no DOM output). Therefore real mouse timing, touch behavior, layout, and browser accessibility were not verified in an actual browser. A browser smoke test on desktop Chrome/Edge and a touch device remains outstanding.

No deploy, commit, or push was performed.
