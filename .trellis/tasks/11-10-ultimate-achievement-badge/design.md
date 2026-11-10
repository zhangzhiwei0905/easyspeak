# Ultimate Achievement Integration

## Contract
- Add `ultimate_all`, name 满载星光, category `ultimate`, category label 终极成就, description 解锁其余全部成就.
- Preserve the seventeen original IDs, thresholds, names and persistent records. Define their catalog separately as `STANDARD_ACHIEVEMENTS`; `ACHIEVEMENTS` appends the ultimate entry. Derive prerequisite IDs from the standard catalog, not a row count or client state.
- Evaluate and stage standard awards first. The final catalog entry counts distinct known IDs from the persisted map, which already includes standard awards staged in this call. Grant when all prerequisites are present. Never use simultaneous current metrics for the ultimate condition.
- Ultimate progress is completed prerequisites / prerequisite count, suffix 枚. A persisted ultimate remains permanently unlocked and returns full progress just like other permanent awards.

## Transaction and Compatibility
- Reuse `collect_achievements`, the existing per-user lock, and caller-owned transactions. The last prerequisite and ultimate share `now`, commit/rollback together, and both enter `newly_unlocked` in catalog order.
- `AchievementEvent.begin` quietly backfills historical completion; `finish` emits only awards caused by the successful activity. GET also backfills existing full collectors idempotently. Do not invent historical earning dates.
- No schema or migration: `achievement_id` and category are strings. No new API fields or client-side award inference. The legacy miniprogram dynamically groups categories and uses the supplied trophy emoji fallback.

## Presentation
- Copy approved vector unchanged to `/achievements/concept-20261106/ultimate.svg`; extend the centralized badge mapping. Shared `AchievementVisual` then covers Profile, wall, completion summaries and dialogs without new celebration code.
- Add the approved message 每一份坚持，都汇成了你的光。 for ultimate details. Show a separate 终极成就 wall group so it is not hidden under 更多足迹. Keep existing fixed art slots, locked grayscale, keyboard dialogs, theme tokens and reduced-motion rules.
- Current Profile uses a compact wall-entry preview rather than the old full Achievements module. Prioritize an earned ultimate in its six preview slots and show the approved copy. Older servers without it keep the existing preview ordering. The shared old module remains unchanged except for the ultimate dialog message.

## Rollout / Rollback
- The user approved production deployment, the v0.11.0 commit plan and Trellis archiving on 2026-11-10. Use the narrow versioned release flow: patch only `app/config.py` and `app/utils/achievements.py`, preserve the server environment except APP_VERSION, smoke-test the new image with no network/production database, then activate backend and Web with rollback inputs retained.
- Existing clients accept the additive catalog entry. Removing new catalog/mapping code rolls back presentation while leaving permanent rows intact. No destructive data action is necessary.

## Verification
- Extend existing isolated API transaction tests for missing and complete history, final prerequisite via each activity path, one-event bulk unlock, permanence, duplicates/unknown IDs, timestamps and commit failure.
- Add browser tests for wall, Profile and earned feedback. Compare production SVG checksum with approved design source. Check mobile/desktop, dark/light, reduced motion, no overflow, and server flag authority.
