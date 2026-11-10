# Execution Plan

- [x] Read achievement/backend and web/frontend contracts, inspect collectors, event routes and reusable visual paths.
- [x] Update PRD after explicit artwork approval and implementation authorization.
- [x] Add standard/ultimate catalog separation and transactional prerequisite-based award/progress.
- [x] Publish approved SVG and add shared image/message mapping, dedicated wall group and earned-ultimate Profile preview priority.
- [x] Extend backend regressions for all activity paths, history, permanence, duplicates/isolation and rollback.
- [x] Add browser artwork, locked/earned/profile, accessibility/theme/viewport and reduced-motion checks.
- [x] Run focused backend tests, full backend discovery with `-t backend`, frontend lint/build and browser suites.
- [x] Review diff and update achievement specs with the verified contract; record validation results and remaining limits in `validation.md`.

## Commands
- `cd backend && .venv/bin/python -m unittest tests.test_user_achievements tests.test_achievement_feedback -v`
- `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v`
- `cd web && npm run lint && npm run build`
- `cd web && npm test -- tests/ultimate-achievement.spec.ts tests/achievements.spec.ts tests/achievement-tiers.spec.ts tests/achievement-vector-assets.spec.ts tests/achievement-feedback.spec.ts`
- `cd web && npm test`

## Authorized Release Follow-up
The user approved the commit/deploy/archive plan on 2026-11-10.
- [ ] Commit feature and verified specs/artwork.
- [ ] Prepare v0.11.0 version/changelog and narrow release smoke checks; commit release inputs.
- [ ] Build/prepare a versioned release, preserve rollback inputs and check for active conversations.
- [ ] Activate and verify health, immutable static resources and published browser surfaces.
- [ ] Commit deployment evidence, archive only this task and record the Trellis journal.
No Git push, global auth changes or destructive database actions.
