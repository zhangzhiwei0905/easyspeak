# EasySpeak / Playful Paper

**Selected direction:** The user chose the original `concept.png` artwork.
Use [concept-selected/index.html](concept-selected/index.html) and its SVG assets.
The manually drawn proposal documented below is superseded.

A vector asset proposal based on the current Playful Geometric interface.
This folder is a standalone design delivery; production assets and application
behavior are unchanged.

## Design

- Palette comes from `web/src/styles/tokens.css`: graphite `#252B3A`,
  violet `#6434DF`, mint `#9BF1CD`, yellow `#FFD05B`, pink `#FF78C5`,
  paper `#FFFDF5`, white and pale lilac.
- Flat, rounded vector shapes with consistent graphite outlines and small,
  solid offset shadows. No gradients, textures, raster embeds or 3D materials.
- Five existing achievement families retain their names, IDs and thresholds.
  Progression changes objects and composition, rather than recoloring one badge.
- The accuracy achievement has its own target illustration. Its description
  preserves both conditions: at least 20 answers and at least 80% accuracy.
- Comeback is an extra illustration, not a new production award.
- The app symbol combines a speech bubble, lowercase e and a yellow spark.
  Mint connects it to the progress color; the ink silhouette stays legible small.

## Deliverables

- `collection-board.svg` / `.png`: complete labeled presentation sheet.
- `badges/`: 17 production-mapped badge designs plus one comeback illustration.
- `png/`: transparent 480px renderings of every badge.
- `icons/app-icon.svg`: opaque square vector master with no baked-in OS mask.
- `icons/brand-mark.svg`: transparent full-color mark.
- `icons/brand-mark-mono.svg`: black/white mark.
- `icons/app-icon-{size}.png`: opaque 1024, 512, 192, 180, 96, 64, 48 and 32px exports.
- `manifest.json`: exact achievement IDs, names, target values and asset paths.
- `index.html`: local preview with dark-background and locked-state toggles.
- `concept.png`: AI-generated raster art-direction reference, not an SVG source.

All badges have a 240×240 viewBox and transparent backgrounds. They contain
editable paths and primitives; badge letterforms are paths and have no font
dependency. Import individual SVGs into Figma, Illustrator or a browser.
The presentation sheet's labels remain editable text and use system fonts.

## Generation and Reproduction

The concept reference uses the authorized CLI route with requested model
`gpt-image-2.5-sunburst`. Final SVGs are authored paths, not automated bitmap
traces or raster images wrapped in SVG. `build-assets.mjs` is the editable
source of the vector family and uses the existing repository's `sharp`.

Run from the repository:

```sh
node design/achievement-redesign/vector-20261106/build-assets.mjs
```

The script verifies the 17 achievement IDs against the existing backend
catalog. It writes only this proposal directory. The production category
fallback mappings in `manifest.json` intentionally reuse a representative
stage, and do not claim to be additional distinct artworks.

## Integration Notes

No backend changes are needed to adopt these assets. A later application
integration can use the manifest to update image references while preserving
current unlock and progress logic. Brand asset changes should receive new
cache-busted URLs. Native launcher icons require platform-specific packaging
and a new native build; the PNG sizes here are design exports, not installed
Android or iOS assets.
