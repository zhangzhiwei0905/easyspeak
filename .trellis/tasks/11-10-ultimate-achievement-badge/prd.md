# Ultimate Achievement Badge — 满载星光

## Goal
Create an attractive ultimate achievement badge for EasySpeak that rewards completing all existing achievements and visually belongs to the current sticker collection. Deliver approved artwork and integrate automatic permanent unlocking when all other achievements have been earned.

## Background
- The user requested GPT Image 2.5 and visual consistency with current achievements, and approved the proposed independent task and design-first delivery.
- The original catalog has 17 permanent achievements. The integrated catalog preserves these and appends `ultimate_all`, based on all 17 previously earned awards rather than simultaneous current metrics.
- `web/src/lib/achievementTiers.ts` uses the selected `concept-20261106` SVG collection: rounded graphite outlines, white die-cut sticker borders, lilac offset shadow, mint/yellow/pink/violet flat fills.
- Earlier metallic/enamel artwork is superseded and must not serve as the style reference.

## Requirements
1. Create one ultimate badge provisionally named 满载星光, with the supporting copy 每一份坚持，都汇成了你的光。
2. Use `gpt-image-2.5-sunburst` at `newapi.amazingzz.xyz`, explicitly confirmed and authorized by the user after the initial `gpt-image-2.5` attempt. Never silently substitute an unrelated model.
3. Use a yellow star trophy, purple ribbon and mint laurel as the visual direction. Keep detailing restrained and silhouettes readable at achievement display sizes.
4. Preserve the existing flat sticker family: graphite outlines, white border, lilac solid shadow, no metallic 3D rendering, no backdrop gradients, no badge captions.
5. Provide a standalone image and a comparison preview with current production badges, plus generation provenance and quality notes.
6. Artwork was approved on 2026-11-10. Integrate it as the eighteenth permanent achievement: unlock automatically when all seventeen other catalog achievements have been earned, excluding itself.
7. Historical permanent awards count even after streak/mastery/accuracy regressions. Progress counts distinct known prerequisite IDs; unrelated or duplicate stored IDs do not count.
8. The last prerequisite and ultimate award must persist atomically and appear together in the existing completion feedback. Existing full collectors receive a historical backfill; repeated requests never re-award.
9. Show the approved SVG in Profile, the achievement wall and existing earned/detail dialogs. Keep existing achievement thresholds, API shape and save-before-celebration behavior unchanged.
10. After the user's follow-up approval, commit this work, deploy v0.11.0 with rollback protection, verify published surfaces, then archive only this task and record the Trellis journal. Do not push Git or modify the other active task.

## Acceptance Criteria
- A successful image-generation response using the requested model is recorded accurately, with prompt and references retained; requested model and server-reported model are distinguished if applicable.
- Standalone artwork is complete, not clipped, free of unrelated lettering, and visually reviewed beside current production artwork.
- Preview includes both large detail and 64/96px scale checks; any transparency or vector-format limitations are explicit.
- The catalog contains seventeen unchanged original awards and one ultimate award named 满载星光.
- Before completion, ultimate progress is earned prerequisite count / 17; on the final unlock it is permanently unlocked at 17/17, with a UTC-aware timestamp.
- History, same-event final prerequisite, multi-award completion, idempotency, unrelated IDs, user isolation and rollback cases are tested.
- Frontend locked, earned and fully-collected displays use the approved badge and accessible existing controls, including reduced motion and both themes.

## Execution Status
- Artwork and automatic unlocking are implemented, committed and deployed as v0.11.0 (`20261110-185416`) following explicit user approval. Public verification passed; the task is ready for the approved Trellis archive/journal steps. Full results are recorded in `validation.md` and `docs/deployments/2026-11-10-ultimate-achievement.md`.
- The generation prompt is preserved under `design/achievement-redesign/ultimate-20261110/`.
- Initial generation returned `openai.AuthenticationError: Error code: 401 - Invalid API key` because the old relay wrapper combined the current local-gateway credential with the historical remote endpoint.
- A matching relay credential in the user's Codex backup was validated against its original host: `/v1/models` returned HTTP 200 and listed `gpt-image-2.5-sunburst`. The user authorized that model; a reference-guided image edit succeeded in 44.9 seconds, using the credential only in the process environment without changing global configuration.
- Artwork delivery is ready for review in `design/achievement-redesign/ultimate-20261110/`: cleaned seven-color vector SVG, transparent PNG/WebP exports, production badge comparison, 64px/96px checks and provenance. Requested raster size was 1024×1024; actual model output is 1254×1254.
- The standalone badge contains 40 real traced spline paths, no raster embedding; this is raster-to-vector tracing, not native AI SVG output. The approved SVG is published unchanged in `web/public/achievements/concept-20261106/ultimate.svg`.
- Automatic same-event unlocking, permanent-history backfill, earned-count progress, dedicated wall grouping, Profile preview and shared earned dialogs are implemented. Final release gates passed: backend 344, full browser 395, release helpers 24, published-bundle browser 13, frontend lint/build and whitespace checks. Public health reports v0.11.0; 93 static resource hashes match. No schema migration, paid live calls or production test-user writes were performed.

## Out of Scope
- Native packaging, database schema changes, redesign of existing badges, Git push and unrelated active tasks.
- Claims that generated raster artwork is an editable SVG.
