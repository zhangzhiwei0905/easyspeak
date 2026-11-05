# Design System: EasySpeak Playful Geometric

Approved by the user on 2026-11-04 for an independent demo only.

## 1. Visual Theme & Atmosphere

A grown-up English practice activity book: friendly geometric composition,
crisp ink outlines, tactile hard offsets, abundant white reading space, and
purposeful colored details. The product is a real learning application, not a
marketing page. Keep headings compact, controls ergonomic, and Chinese and
English content equally legible. No childish clip art, glass, blurred shadows,
gradients, background orbs, or giant display headlines.

## 2. Color Palette & Roles

- Paper White (#FFFDF5): restrained canvas around the white reading areas.
- Reading White (#FFFFFF): dominant reading surfaces and navigation.
- Graphite Ink (#253044): primary text.
- Outline Ink (#252B3A): crisp borders and hard offset shadows.
- Action Violet (#6434DF): primary action and selected navigation only.
- Soft Selection (#F1EBFF): selected answer or quiet secondary action.
- Pink (#FF78C5): sparse geometric paper tabs and decorative accents.
- Amber (#FFD05B): today's date tile, streak, and small highlights.
- Mint (#9BF1CD): progress and success details.
- Quiet Mint (#E9FFF5): success reading area.
- Muted Rule (#B8B6C5): inactive separators and control boundaries.

Never spread every color equally. White dominates; violet and paper are not
full-page saturated treatments. Error/success use text and icons in addition
to color. Do not put small white text on light mint, pink, or amber.

## 3. Typography Rules

Host Grotesk for headings, bound to PlayfulGeometricDisplay.
Instrument Sans for reading and controls, bound to PlayfulGeometricReading.
Use PingFang SC, Microsoft YaHei, or a readable system CJK fallback.
Headings are 24-32px, key learning expressions 28-40px, body 16px,
labels 14px, and metadata 13px. Use explicit responsive type steps, never
viewport-scaled text. Letter spacing is zero. Body line height is 1.65.
Numbers use tabular figures. Keep headings left aligned except focused
exercise content. No 62-102px marketing headlines.

## 4. Component Stylings

- Buttons: gently rounded 8px corners, 2px ink outline, 3px hard offset.
  Primary actions use Action Violet with white text. Hover lifts slightly;
  press reduces the offset. Focus is visible outside the shadow. Touch targets
  are at least 44px, primary actions 48-52px.
- Theme tiles and exercise tools: white reading surfaces with compact 8px
  corners and 2px ink outlines. Use hard offsets selectively. No cards inside
  cards; normal page sections are unframed.
- Book layers: a sparse offset tab or static geometric backing may suggest the
  source reference's broader 17px silhouette. Never frame every page section.
- Progress: readable short labels, stable tracks, explicit current/total values.
- Options: outlined rows, clear radio selection, checks/crosses plus explanation
  after submission. Avoid layout shifts between selected and submitted states.
- Navigation: icon-label pairs, compact active marker, clear location.
- Imagery: natural-color relevant scene photos, reserved dimensions, no dark
  overlays or shapes over meaningful image details.

## 5. Layout Principles

Mobile-first usable app. Today should expose its learning action without a
long scroll. A compact heading, daily theme, progress and one primary action
lead; review and expression previews follow.

Desktop has a quiet navigation column, a generous main reading area and a
smaller progress column. Do not create a landing-page split hero.
Mobile uses compact navigation and a stable bottom action area. Focused
learning hides primary app navigation, shows the four stages, and gives the
expression, context or answer options the central reading area.

Use a 4/8px spacing rhythm, 20px mobile gutters, comfortable desktop gutters,
12px compact gaps and clear section separation. Reserve image and control
dimensions. Keep weekly statistics in readable columns instead of shrinking
the last label into a vertical stack.

Decorative shapes and confetti are static, sparse, and inaccessible to screen
readers. No continuous motion. Reduced motion removes hover/press transforms.
