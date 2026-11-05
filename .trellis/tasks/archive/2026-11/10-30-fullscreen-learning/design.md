# Design

Use the current React/Vite/TypeScript/plain-CSS/Lucide stack. Colors: #FFFFFF, #F5F6F5, #202623, #24664F. Fixed font steps, zero letter spacing, 6-8px surfaces, compact image-led theme bands, accessible 44px icon targets.

AppShell uses a 216px desktop sidebar at 1200+, a 72px rail at 768-1199, and bottom navigation below 768. Standard routes share this shell; learning and quiz routes use a full-height focus layout. Review sessions tell the shell to hide navigation. Existing /review and /quiz redirect to practice routes. Vocabulary uses query state for selected entries so mobile browser Back works.

Home chooses an available unexpired draft before incomplete learning, then due reviews. Complete saved results retain progress and report payloads with separate acknowledgement flags so a normal partial failure retries only outstanding requests. Results remain recoverable in local storage until both requests succeed. API does not support idempotency keys, so a lost response after server commit remains a documented limitation.

Favorites load all pages before client-side search and ignore stale requests. All visible UI controls use real server capabilities. Scene photography is locally generated and category-mapped. No arbitrary preview mode in production; browser tests mock network APIs in an isolated context.

PWA retains standalone display, safe areas, user zoom and read-only offline cache behavior. Service worker updates require user acceptance and are not offered during practice.
