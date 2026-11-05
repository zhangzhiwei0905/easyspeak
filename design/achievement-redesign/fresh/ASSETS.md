# Fresh Achievement Artwork

## Provenance

- CLI mode: `bash ~/.codex/imagegen-relay.sh generate|edit`.
- Requested model: `gpt-image-2.5-sunburst`.
- Quality: high. Requested size: 1536x1024.
- All five progression sheets were edited from `families-source.png` to retain
  the same materials, light, silhouettes and palette.
- Base output: `families-source.png`.
- Progression outputs: `{streak,learning,word,phrase,quiz}-source.png`.
- Runtime: `web/public/achievements/fresh/`, six bases and sixteen tiers.
- Processing: run `python3 design/achievement-redesign/fresh/prepare_assets.py`.
  Trim near-white whitespace, preserve complete silhouettes, fit into 352x352,
  center on 384x384 white canvases, WebP quality 91.
- The streak edit returned RGBA despite the white-backdrop request. Alpha was
  composited onto white rather than converted directly to RGB, preserving edges
  and avoiding black backgrounds. `streak-preview.png` is that white composite.
- `collection-board.png` is assembled from the actual runtime assets.

## Prompt Set

All prompts use this shared material specification:

```text
Fresh, heartwarming achievement icon families for EasySpeak, a gentle adult
daily language-learning app, not a competitive game. Beautiful softly sculpted
matte porcelain miniatures with handmade paper-like softness, delicate tactile
edges, soft upper-left daylight and small contact shadows. Fresh, clean, light,
quietly delightful, not infantile. Pine-green, fresh mint, clean white, soft sky
blue, warm light coral and small butter-yellow accents. Pure-white backdrop.
Readable at 64-80px and beautiful at 160px. No frames, metallic materials,
bronze/silver/gold, jewels, diamonds, crowns, royal wings, trophies, game badge
borders, shiny enamel, plastic gloss, glows, backdrop gradients, confetti,
labels, numbers, Roman numerals or watermark.
```

The base generation uses a 3x2 grid with six complete subjects in 512x512 cells:

```text
Top left: small open white-and-mint book, pale green bookmark, tiny leaf
emerging from the central fold.
Top middle: softly rounded warm coral little flame, peach inner flame,
resting beside two small mint leaves.
Top right: rounded sky-blue and pale mint letter tiles with embossed A/a,
one tiny pale-blue bud.
Bottom left: overlapping butter-yellow and peach speech bubbles, three
relief dots, one mint leaf.
Bottom middle: folded white note card, pine-green checkmark, mint back
layer, one pale-blue petal.
Bottom right: open mint window, apricot sunrise, fresh leaf at the sill.
```

Each edit preserves the matching base subject, texture and light, replaces the
sheet with its family progression and explicitly requests complete silhouettes
inside cells. Streak uses a 2x2 layout; the other families use one row of three
subjects centered vertically in equal thirds.

```text
Streak, 3 days: simple coral flame with peach center and one mint leaf.
7 days: same slightly fuller flame, two mint leaves cradling the base,
one tiny ivory bud.
14 days: same flame, heart-shaped peach inner flame, curved four-leaf mint
branch on one side, two open white blossoms at the base.
30 days: familiar flame in an airy heart-shaped botanical cradle of mint
and pine leaves, three tiny ivory daisies with butter-yellow centers.
Progress by meaningful botanical detail and compositional completeness,
not metallic rarity; retain compact clear silhouettes.

Learning, first session: original mint-backed open book, bookmark, leaf.
10 sessions: same book with fanned pages, pair of leaves, peach flower bud.
30 sessions: richly layered spreading pages, leafy stem from the central
fold and three white blossoms; patient accumulation, not a trophy.

Words, 10: sky-blue A tile with a mint leaf.
50: same A tile paired with pale-mint lowercase a tile and blue bud.
100: same A/a plus smaller white-blue B tile, curved sprig and two blue
blossoms. Only A/a/B may appear as text.

Phrases, 10: peach speech bubble, three embossed dots, mint leaf.
30: same peach bubble paired with butter-yellow bubble, mint sprig and
ivory bud.
50: same bubbles plus small mint bubble, tender coral heart relief,
two ivory blossoms on a sprig; increasingly natural dialogue.

Practice, 20: folded ivory note with green check and pale-blue petal.
100: same card with overlapping mint-backed card, sprig and peach bud.
500: three white/mint cards, readable check, teal bookmark, branch with
two white blossoms; patient progress made tangible.
```

Exact expanded prompts and invocation parameters are also retained in this
chat's generation tool calls. Historical metallic concept assets remain
archived in the parent directory; no current image mapping references them.
