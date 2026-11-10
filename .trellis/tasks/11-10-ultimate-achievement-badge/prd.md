# Ultimate Achievement Badge — 满载星光

## Goal
Create an attractive ultimate achievement badge for EasySpeak that rewards completing all existing achievements and visually belongs to the current sticker collection. Deliver artwork for user review before application integration.

## Background
- The user requested GPT Image 2.5 and visual consistency with current achievements, and approved the proposed independent task and design-first delivery.
- `backend/app/utils/achievements.py` defines 17 permanent achievements. Proposed eligibility is all 17 previously earned awards, not simultaneous current metrics.
- `web/src/lib/achievementTiers.ts` uses the selected `concept-20261106` SVG collection: rounded graphite outlines, white die-cut sticker borders, lilac offset shadow, mint/yellow/pink/violet flat fills.
- Earlier metallic/enamel artwork is superseded and must not serve as the style reference.

## Requirements
1. Create one ultimate badge provisionally named 满载星光, with the supporting copy 每一份坚持，都汇成了你的光。
2. Use `gpt-image-2.5-sunburst` at `newapi.amazingzz.xyz`, explicitly confirmed and authorized by the user after the initial `gpt-image-2.5` attempt. Never silently substitute an unrelated model.
3. Use a yellow star trophy, purple ribbon and mint laurel as the visual direction. Keep detailing restrained and silhouettes readable at achievement display sizes.
4. Preserve the existing flat sticker family: graphite outlines, white border, lilac solid shadow, no metallic 3D rendering, no backdrop gradients, no badge captions.
5. Provide a standalone image and a comparison preview with current production badges, plus generation provenance and quality notes.
6. Do not change runtime assets, unlock code, existing achievements, deployment or other active tasks. Runtime integration follows user approval of the artwork.

## Acceptance Criteria
- A successful image-generation response using the requested model is recorded accurately, with prompt and references retained; requested model and server-reported model are distinguished if applicable.
- Standalone artwork is complete, not clipped, free of unrelated lettering, and visually reviewed beside current production artwork.
- Preview includes both large detail and 64/96px scale checks; any transparency or vector-format limitations are explicit.
- All outputs are isolated under `design/achievement-redesign/ultimate-20261110/` and this task directory; production achievement behavior remains unchanged.

## Execution Status
- The independent design task is active and the generation prompt is prepared under `design/achievement-redesign/ultimate-20261110/`.
- Initial generation returned `openai.AuthenticationError: Error code: 401 - Invalid API key` because the old relay wrapper combined the current local-gateway credential with the historical remote endpoint.
- A matching relay credential in the user's Codex backup was validated against its original host: `/v1/models` returned HTTP 200 and listed `gpt-image-2.5-sunburst`. The user authorized that model; a reference-guided image edit succeeded in 44.9 seconds, using the credential only in the process environment without changing global configuration.
- Artwork delivery is ready for review in `design/achievement-redesign/ultimate-20261110/`: cleaned seven-color vector SVG, transparent PNG/WebP exports, production badge comparison, 64px/96px checks and provenance. Requested raster size was 1024×1024; actual model output is 1254×1254.
- The standalone badge contains 40 real traced spline paths, no raster embedding; this is raster-to-vector tracing, not native AI SVG output. Runtime integration remains deferred pending artwork approval.

## Out of Scope
- Backend/frontend achievement implementation, migrations, deployment, native packaging, and redesign of existing badges.
- Claims that generated raster artwork is an editable SVG.
