# Selected Concept Vectors

This is the selected design, following the user's choice of `../concept.png`.
The sibling, manually drawn Playful Paper proposal is superseded.

The 21 sticker silhouettes and app mark are extracted directly from the concept,
with transparent-background isolation and spline tracing using VTracer 0.6.15.
They retain the original rounded forms, tilted e, white sticker borders, rays,
flower shapes, card stack and notebook stages. Color shading is flattened into
seven colors for editable vectors; these are not the original AI vector sources,
and minor curve and color differences from the raster image are expected.

## Files

- `svg/`: all 21 original concept stickers, including four stages per family.
- `icons/brand-mark.svg`: transparent original speech-bubble/e mark.
- `icons/app-icon.svg`: opaque mint square master without a baked OS corner mask.
- `icons/app-icon-*.png`: 1024, 512, 192, 180, 96, 64, 48 and 32px exports.
- `png/`: transparent 480px renders of each SVG.
- `collection-board.svg` and `.png`: labeled overview.
- `manifest.json`: measured source crops and mapping to the existing 17 award IDs.
- `index.html`: standalone preview, including dark and locked states.
- `extracted/`: cleaned raster intermediates for tracing reproducibility.

No new achievement thresholds are introduced. Unused stages remain extra design
assets. Website/PWA integration was published in resource release
`20261106-202557`; see `../RELEASE.md`. Native launcher replacement is not included.

## Reproduce

From the repository root:

```sh
uv run --with vtracer==0.6.15 --with pillow --with numpy python design/achievement-redesign/vector-20261106/trace-concept.py
node design/achievement-redesign/vector-20261106/render-concept.mjs
```

The original raster concept was generated through CLI with requested model
`gpt-image-2.5-sunburst`; see `../concept-prompt.txt`. No image regeneration is
used for this selected conversion.
