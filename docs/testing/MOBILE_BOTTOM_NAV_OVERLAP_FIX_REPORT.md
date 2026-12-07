# Mobile Bottom Navigation Overlap Fix Report

## Root cause

`cjp-exact.js` injects the fixed `.bottom-nav` on ten pages that share the site stylesheet. The nav sat `1.5rem` above the viewport bottom, but its offset did not account for mobile safe-area insets. The existing `body` bottom padding was a global fixed `90px`, independent of the rail's safe-area-adjusted position. This could leave the footer or final controls scrolling underneath the rail and its shadow, especially on devices with a home-indicator inset.

## Files changed

- `style.css` — Adds a mobile-only safe-area offset to the fixed rail and reserves `6rem` plus the safe-area inset after page content. This leaves the nav fixed, retains its current dimensions and appearance, and gives the last page content enough scroll clearance. The rule applies through the existing 768px mobile/tablet breakpoint; desktop nav styling is unchanged.
- `tests/mobile-bottom-nav.test.cjs` — Adds static regression checks for fixed positioning, safe-area handling, content clearance, shared-page stylesheet loading, and the responsive breakpoint.
- `docs/testing/MOBILE_BOTTOM_NAV_OVERLAP_FIX_REPORT.md` — This report.

The shared injector is used by `about-developers.html`, `c-programs.html`, `dashboard.html`, `download.html`, `events.html`, `forum.html`, `hope.html`, `index.html`, `insights.html`, and `resources.html`. Each loads `style.css`, so one shared CSS fix covers all of them.

## CSS/layout solution

At widths up to 768px, the rail's bottom offset is now `1.5rem + env(safe-area-inset-bottom)`. The body reserves `6rem + env(safe-area-inset-bottom)` after its content. This clearance includes the rail's bottom offset and room for its height and shadow, allowing the footer and final controls to scroll above it. The rail retains its existing centered width (`calc(100% - 2rem)`, capped at 480px), so it stays within narrow screens.

## Responsive test results

The automated breakpoint check confirms the expected CSS rule applies at these widths:

| Viewport | Mobile safe-area/scroll-clearance rule | Rendered browser check |
| --- | --- | --- |
| 320px | Applies | Not run |
| 360px | Applies | Not run |
| 390px | Applies | Not run |
| 430px | Applies | Not run |
| 768px | Applies | Not run |
| Desktop (>768px) | Does not apply | Not run |

The static checks also confirm the nav width constraint and that the mobile body padding comes after and overrides the legacy global padding. The full existing offline test suite passed.

These are static stylesheet checks, not rendered browser viewport tests. A browser rendering engine and device emulation were unavailable in this environment, so the hero CTA, footer overlap, actual safe-area rendering, and dialog/menu stacking were not visually verified at those widths. The CSS keeps the existing layer ordering: the bottom rail remains below the mobile menu, dropdowns, and dialogs.

## Verification

- `node --test tests/firebase-safety.test.cjs tests/navbar.test.cjs tests/pwa.test.cjs tests/mobile-bottom-nav.test.cjs` — **36 passed, 0 failed**.
- `node --check final-polish.js` and `node --check tests/mobile-bottom-nav.test.cjs` — passed.
- `git diff --check -- style.css tests/mobile-bottom-nav.test.cjs` — passed.
- Full `git diff --check` reports trailing whitespace in pre-existing working-tree changes to `about-developers.html` (lines 18, 26–27) and `package.json` (lines 2–4). These files are outside this fix and were left untouched.

No Firebase, authentication, database, PWA, desktop navbar, or dropdown behavior was changed. No deploy, commit, or push was performed.
