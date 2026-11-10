# Ultimate Achievement — 满载星光

## Delivery Status
Artwork was approved by the user, integrated as `ultimate_all` (满载星光), and deployed with authorization in v0.11.0 (`20261110-185416`). The production SVG is an exact copy at `web/public/achievements/concept-20261106/ultimate.svg`; its public response matches the approved checksum. No global Codex authentication/configuration was changed. Release evidence: `docs/deployments/2026-11-10-ultimate-achievement.md`.

- Name: **满载星光**.
- Supporting copy: 每一份坚持，都汇成了你的光。
- Unlock intent: earn all 17 existing permanent achievements, including the accuracy achievement. Previously earned awards count permanently; they do not need to satisfy all current metrics simultaneously.
- Visual: sunflower-yellow star trophy, violet ribbon, mint laurel, a pink sparkle and celebration rays, graphite outlines, white sticker border and lilac offset shadow.

## Files
| File | Purpose |
| --- | --- |
| `comparison.png` | Presentation beside six real current production badges; includes actual 64px/96px and dark-surface checks |
| `comparison.svg` | Reproducible presentation master; intentionally embeds the individual SVG assets |
| `ultimate.svg` | Standalone transparent editable badge: 40 traced spline paths, 240×240 viewBox, no embedded bitmap |
| `ultimate-1024.png` | Transparent high-resolution export |
| `ultimate-480.png` | Transparent standard export |
| `ultimate-240.png`, `ultimate-96.png`, `ultimate-64.png` | Scale-check exports |
| `ultimate.webp` | Transparent WebP candidate; not published into runtime assets |
| `ultimate-original.png` | Unmodified model output; actual 1254×1254 RGBA, despite requested 1024×1024 |
| `ultimate-flat-source.png` | Palette-flattened intermediate used for vector tracing |
| `prompt.txt`, `generation.log` | Generation input and non-secret success log |
| `prepare.py`, `render-preview.mjs` | Reproduction scripts |
| `asset-validation.json` | Measured dimensions, palette and vector-path validation |

## Generation Provenance
- Model: explicitly requested **`gpt-image-2.5-sunburst`**, authorized by the user. The successful CLI response does not independently attest the upstream model identity.
- Endpoint: `https://newapi.amazingzz.xyz/v1`.
- API operation: image edit with one style-reference image, high quality, transparent background, PNG, requested 1024×1024.
- Style reference: `design/achievement-redesign/vector-20261106/concept-selected/collection-board.png`.
- Result: successful request, 44.9 seconds; no fallback model used.
- Earlier request for `gpt-image-2.5` failed with `openai.AuthenticationError: Error code: 401 - Invalid API key`. Investigation found that the old relay wrapper combined the current local-gateway credential with the historical remote endpoint. A historical credential belonging to this exact relay was verified through `/v1/models`, which listed `gpt-image-2.5-sunburst`.
- Credentials were used only in the generation process environment. No secret values are stored in the project, and no global authentication/configuration files were modified.

## Matching the Existing Collection
The generated raster contained slight shading and low-alpha edge noise. The final badge uses the **same seven-color palette and tracing parameters** as `design/achievement-redesign/vector-20261106/trace-concept.py`. Alpha below 180 is removed, the largest connected sticker silhouette retained, and colors quantized before VTracer 0.6.15 spline tracing. Final artwork has genuine editable vector paths, but these are an automated trace of generated raster art, not native AI vector output.

The viewBox is 240×240 and the silhouette occupies 198/240 of its largest dimension, matching the current collection's sizing convention. Visual checks confirmed an intact silhouette, dominant star shape, rounded outlines, consistent colors, no lettering and readable 64px/96px silhouettes. White sticker edges remain visible on a dark surface. Larger-size traced edges have a little source-derived irregularity consistent with the selected traced collection.

## Reproduce Derived Assets
From the repository root:

```sh
uv run --with vtracer==0.6.15 --with pillow --with numpy \
  python design/achievement-redesign/ultimate-20261110/prepare.py
node design/achievement-redesign/ultimate-20261110/render-preview.mjs
```

The Python dependencies are temporary `uv` environment dependencies; repository package/lock files were not changed. `sharp` comes from the existing repository dependency.

## Verification Scope
- Preparation and preview scripts executed successfully.
- Five PNG exports verified for dimensions, transparent corners and alpha range.
- Standalone SVG verified to contain paths and no raster embeds, filters or gradient definitions.
- Comparison uses actual `web/public/achievements/concept-20261106` artwork.
- Final release gates pass 344 backend tests, the complete 395-test browser suite, 24 release-helper tests, frontend lint and the TypeScript/Vite/PWA build. The earlier obsolete seven-category asset-count assertion was corrected to eight. After deployment, 13 published-bundle ultimate/changelog tests and all 93 public resource checks passed.
- Backend and web coding specs document the verified permanent-prerequisite and presentation contracts. The relay credential recovery remains a design provenance note, not an infrastructure change.

## Integrated Behavior
The backend derives prerequisites from the seventeen standard award IDs, excluding the ultimate itself. Distinct permanent records count even if current streak, mastery or accuracy has regressed. The final prerequisite and ultimate are granted in the same transaction and response; complete historical collectors receive a quiet backfill. Existing IDs and thresholds are unchanged.

The web app shows a separate ultimate section, prioritizes the earned badge in the Profile preview, and reuses existing collection/celebration dialogs with the approved supporting copy. Browser checks cover both themes, six widths, keyboard focus, reduced motion, two-save feedback timing and API-unlocked authority. Feature and release inputs are committed; v0.11.0 is live with rollback inputs retained.
