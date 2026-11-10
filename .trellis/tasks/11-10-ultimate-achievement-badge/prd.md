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
2. Use the requested `gpt-image-2.5` model, or a verified corresponding 2.5 variant only after transparent confirmation; never silently substitute an unrelated model.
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
- Generation is blocked: the configured relay returns `openai.AuthenticationError: Error code: 401 - Invalid API key` for the explicit `gpt-image-2.5` request. No artwork has been generated and no runtime files were changed.
- Resume after the relay credentials are updated locally; the model must not be silently changed.

## Out of Scope
- Backend/frontend achievement implementation, migrations, deployment, native packaging, and redesign of existing badges.
- Claims that generated raster artwork is an editable SVG.
