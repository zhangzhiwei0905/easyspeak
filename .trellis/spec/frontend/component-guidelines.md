# Component Guidelines

> How components are built in this project.

---

## Overview

This is a WeChat Mini Program: vanilla WXML/WXSS/JS, no build step, no React/hooks/CSS-in-JS. `lazyCodeLoading: requiredComponents` is enabled — components must be declared in each page's `.json` `usingComponents`.

Pages live under `pages/`, reusable components under `components/` (currently: `quiz-option`, `calendar`, `word-card`, `phrase-card`, `progress-bar`).

---

## Component Structure

<!-- Standard structure of a component file -->

(To be filled by the team)

---

## Props Conventions

<!-- How props should be defined and typed -->

(To be filled by the team)

---

## Styling Patterns

### Design tokens live in `app.wxss`, but don't cover everything

Global design tokens (`--color-*`, `--font-size-*`, `--spacing-*`, `--radius-*`, `--shadow-*`) are defined once as CSS custom properties on the `page` selector in `miniprogram/app.wxss`, with a `page.dark` override block for dark/"evening" mode (toggled via `pages/settings/settings.js` `applyDarkMode`, driven by a user-facing settings switch — not `prefers-color-scheme`).

**These tokens only cover what people remembered to use them for.** As of the 2026-07 "coral minimal" → "natural organic" re-skin (see `.trellis/tasks/07-08-natural-organic-redesign/`), a full-repo grep found 174 literal `border-radius` declarations and 105 literal hex colors across the 16 page/component `.wxss` files, plus hardcoded colors leaking into `.wxml` (e.g. `<switch color="#F4502E">`, `<progress-bar color="#F4502E">`), `.js` (component default prop values, `wx.setNavigationBarColor` calls, canvas-drawn conic-gradient colors), and per-page `.json` (`navigationBarBackgroundColor` overrides) and the root `app.json` (`window.*`, `tabBar.*`).

**When re-theming or changing brand colors, do both of these — neither alone is sufficient:**
1. **Token layer (cheap, global)**: redefine the `--color-*`/`--radius-*`/`--shadow-*` values in `app.wxss` (light block) and `page.dark` (dark block). Anything that already does `var(--color-primary)` etc. updates for free.
2. **Literal sweep (expensive, exhaustive)**: grep the *entire* `miniprogram/` tree — not just `.wxss` — for the old hex/rgba values: `.wxss`, `.wxml` (inline component color attrs), `.js` (default prop values, `wx.setNavigationBarColor`/`wx.setTabBarStyle` calls, canvas/gradient color strings), and `.json` (`app.json` `window`/`tabBar` blocks, per-page `navigationBarBackgroundColor`). A file-list scoped to `.wxss` alone will systematically miss `.wxml`/`.js`/`.json` leakage.

### Brand-color tokens referenced by name, not value, absorb full re-skins for free

`--color-primary-gradient` is referenced by 30+ `background: var(--color-primary-gradient)` call sites across pages (hero blocks, CTA buttons, progress bar fills). When a style system forbids gradients, flattening this one token's *value* to a flat color (keeping the variable name) fixes every call site with zero per-file edits. Prefer this over hunting down and rewriting each `linear-gradient(...)` usage individually — only rewrite a call site directly if it hardcodes a `linear-gradient(...)` inline instead of referencing the token.

### TabBar icons are static pre-colored images, not tintable by config

`app.json`'s `tabBar.color`/`tabBar.selectedColor` only style the *text label*; WeChat does **not** recolor `iconPath`/`selectedIconPath` PNGs to match. The 10 icons under `static/icons/{home,library,review,quiz,profile}{,-active}.png` (81×81px) are static art — changing the brand palette requires regenerating or recoloring these image files directly, not just updating the tabBar color config.

### Chinese headings: skip serif fonts

Don't apply `Songti SC`/serif fonts to Chinese heading text — Android system font support for CJK serif faces is inconsistent and silently falls back to the default sans (Android manufacturers vary in which serif faces ship). Use font-weight/size/letter-spacing contrast for heading hierarchy instead. A serif face (e.g. `Georgia`) is fine for English/numeric-only content (phonetics, percentages) since Latin serif fallback is reliable across platforms.

---

## Accessibility

<!-- A11y requirements and patterns -->

(To be filled by the team)

---

## Common Mistakes

<!-- Component-related mistakes your team has made -->

(To be filled by the team)
