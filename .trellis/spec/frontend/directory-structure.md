# Directory Structure

> How frontend code is organized in this project.

---

## Overview

<!--
Document your project's frontend directory structure here.

Questions to answer:
- Where do components live?
- How are features/modules organized?
- Where are shared utilities?
- How are assets organized?
-->

(To be filled by the team)

---

## Directory Layout

```
<!-- Replace with your actual structure -->
src/
├── ...
└── ...
```

---

## Module Organization

<!-- How should new features be organized? -->

(To be filled by the team)

---

## Naming Conventions

<!-- File and folder naming rules -->

(To be filled by the team)

---

## Examples

<!-- Link to well-organized modules as examples -->

(To be filled by the team)

---

## Web App (`web/`, active frontend)

Vite + React 19 + TypeScript PWA. The mini-program (`miniprogram/`) is frozen.

```
web/
├── src/
│   ├── lib/          # api.ts (fetch + Bearer + 401 replay), auth.ts (access-code gate),
│   │                 # audio.ts (Youdao TTS + Baidu fallback + SFX), format.ts
│   ├── hooks/        # useApi.ts (loading/error/refresh; '__AUTH__' sentinel re-gates)
│   ├── types/api.ts  # mirror backend Pydantic schemas — update together
│   ├── components/   # TabBar, Navbar, PhraseCard, WordRow, SpeakButton, CalendarSheet, ...
│   ├── pages/        # one file per route, 1:1 with mini-program pages (13 routes)
│   └── styles/       # tokens.css (= app.wxss ÷2rpx), base.css, components.css, pages.css
└── public/           # icons/, audio/ (correct.wav, wrong.wav)
```

**Rules**
- Design tokens live only in `tokens.css`; never hardcode colors/sizes in pages.
- No UI framework; atoms in base.css/components.css, page styles in pages.css.
- Auth-required data flows through `useApi`; the learn-session draft persists to
  localStorage (`easyspeak_learn_draft:<contentId>:<type>`), cleared on completion.
- Learn/review grading rules must stay aligned with backend
  (`learn` mastery 0/1/3/4; review accuracy→{0,1,2,3,4}; see `pages/LearnSession.tsx`, `pages/Review.tsx`).
