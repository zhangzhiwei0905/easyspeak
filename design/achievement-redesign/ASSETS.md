# Achievement Icon Concepts

- Generation: CLI mode, `bash ~/.codex/imagegen-relay.sh generate`.
- Requested model: `gpt-image-2.5-sunburst` (relay default).
- Requested size: `1536x1024`; quality: `high`.
- Source: `badges-concept.png`, generated November 2, 2026.
- Crops: six equal 512x512 source cells, resized to 384x384, WebP quality 88.
- Runtime paths: `web/public/achievements/{learning,streak,word,phrase,quiz,comeback}.webp`.
- These are family-level concepts, not final tier-specific production artwork.

## Prompt

```text
Use case: stylized-concept. Asset type: a six-icon achievement collectible enamel-pin concept sheet for EasySpeak, an adult daily English practice app. Exactly six separate premium tactile enamel badges on a perfectly pure white background, arranged in a precise 3 column x 2 row grid with generous equal white gutters. Canvas 1536x1024; center each badge at the center of its 512x512 cell, each badge about 330x330px, isolated and not touching cell edges. Row 1 left: an open book with a tiny emerging green sprout, polished pine-green enamel and brushed silver edging, first learning. Row 1 middle: a joyful sculptural coral-red flame inside a scalloped medal, 7-day consistency. Row 1 right: a rich cobalt-blue enamel letter A on a small layered vocabulary block, words. Row 2 left: overlapping sunflower yellow and ivory speech bubbles, natural speaking. Row 2 middle: a soft mint and dark-green bullseye target with one coral arrow perfectly centered, practice. Row 2 right: a rounded mint enamel sunrise above a curved silver horizon, coming back after a break. Consistent friendly grown-up collectible object style, thick softly rounded enamel forms, subtle embossed sculptural depth, fine silver bevels, realistic glazed highlights, soft high-key studio light from upper left, very subtle contact shadow only. Front-facing with minimal 3D tilt, crisp readable silhouettes at 72px. Tiny four-point sparkle detail on each badge allowed but no floating decoration. Restrained pine, coral, cobalt and sunflower colors. No captions, no numbers, no branding, no text except a single capital A on the vocabulary badge. Not interface screenshots, not game coins, no gold laurel crowns, no gradients in backdrop, no beige background, no watermarks. Each object entirely contained in its respective cell.
```

## Second Iteration: Four Streak Ranks

- Generation: the same CLI and requested model, `gpt-image-2.5-sunburst`.
- Source: `streak-ranks-concept.png`, 1536x1024.
- Runtime: `web/public/achievements/streak-{bronze,gold,diamond,royal}.webp`.
- Crops were visually checked rather than blindly dividing cells: the diamond
  tip crossed the nominal row boundary. Complete silhouettes were fitted into
  352x352 and centered on 384x384 white canvases, WebP quality 90.

```text
Use case: stylized-concept. Asset type: four distinct progression emblems for EasySpeak English-learning daily streak achievements. Create one professional asset sheet on pure white background, EXACT 2 columns by 2 rows, canvas 1536x1024. Every cell is 768x512; one complete isolated badge centered in each cell, no cropping, badge approx 370px tall, equal generous white gutters. Same recognizable central coral-red flame silhouette throughout, but an unmistakable increase in rarity, craftsmanship and silhouette, not just recoloring. Top-left BRONZE: a small simple copper-bronze circular enamel pin with a single warm red flame, modest dark copper edging, no crown, no wings. Top-right GOLD: a refined bright pale-gold pentagonal medal with a thicker double gold rim, two tiny symmetrical laurel sprigs, vivid coral flame, small ruby accent. Bottom-left DIAMOND: an exquisite icy pale-cyan faceted crystal diamond-shaped medal with clean silver geometry, an inner coral flame, two short elegant crystal side fins, sharp luminous beveled facets, visibly more dimensional and valuable than gold. Bottom-right ROYAL: an exceptionally beautiful regal collector crest, ruby-red enamel central flame, a tasteful small gold crown above it, layered platinum and gold side wings, a vivid ruby jewel at the base; the highest tier has the richest sculptural detailing but remains clean and legible at 80px. Premium mature friendly game-achievement enamel pin design, front-facing minimal tilt, beautiful material realism, polished enamel and brushed metal, uniform studio key light upper-left and soft small contact shadows. Use bronze/coral, pale gold/coral, crystal cyan/coral, and regal ruby/gold/platinum; no dominant purple, no black backgrounds. Equal overall bounding heights so later UI can size consistently. NO words, NO lettering, NO numbers, NO labels, NO UI, NO floating confetti or decorative particles, NO background gradients, NO watermark. Each complete emblem must stay within its own cell with clear white space around all edges.
```
