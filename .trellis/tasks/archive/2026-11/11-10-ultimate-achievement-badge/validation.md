# Ultimate Achievement — Validation (2026-11-10)

## Delivered
- `ultimate_all` / 满载星光 is the eighteenth award. Original seventeen IDs and thresholds are unchanged.
- Qualification counts distinct known permanent prerequisite IDs for the same user, including standard awards staged in the current event. Unknown/duplicate rows and other users do not contribute.
- The last prerequisite(s) and ultimate share an event timestamp, commit/rollback atomically, and appear together in `newly_unlocked`.
- Full historical collectors receive a quiet discovery-time backfill on GET or event begin. Permanent awards do not re-lock after streak, mastery or accuracy regressions.
- Production SVG exactly matches approved art; shared visuals cover collection, earned ceremony, summary and dialog. Wall has a dedicated ultimate section; Profile prioritizes an earned ultimate in its six preview slots.
- Updated backend and web executable specs. No schema migration, API field, runtime dependency or extra award-fetch request was added.

## Checks
| Check | Result |
| --- | --- |
| Focused backend achievement tests | 31 passed |
| Full backend discovery (`-s backend/tests -t backend`) | 344 passed |
| Full Playwright first run | 393 passed; one obsolete category-art count expected 7 rather than the new 8 |
| Fix/recheck | Updated that explicit count and asserted ultimate presence; all five achievement suites passed, 45 tests |
| Final ultimate-only rerun after screenshot settling assertion | 5 passed |
| Final release full frontend run | 395 passed; includes one added historical changelog check |
| Release helper tests | 24 passed |
| Published-bundle ultimate/changelog suites | 13 passed |
| Public resource/hash and version smoke | 93 resources matched; health v0.11.0; Settings/admin 390/1440px passed |
| Isolated candidate image smoke | 18 awards, 16/17 locked, same-event ultimate, repeat idempotency passed; network none / SQLite |
| Frontend oxlint | Passed |
| Frontend TypeScript/Vite/PWA build | Passed; existing-style >500 kB chunk advisory only |
| `git diff --check` | Passed |
| SVG checksum/source integrity | Passed: 40 paths, 240-square viewBox, no embedded image/filter/gradient |
| Responsive/theme checks | 360/390/768/1024/1440/1920 px, light/dark, no horizontal overflow |
| Interaction checks | Escape/focus restoration, locked/full-bar API authority, reduced motion, two-save gate, no extra achievement GET |

## Review Notes
- Initial Profile test targeted the legacy full Achievements module. Corrected implementation/test to the actual current compact Profile wall-entry UI; unrelated legacy presentation remains unchanged.
- Earned dialog screenshot now waits for final opacity and the image to load rather than capturing the initial fade frame.
- Manually reviewed mobile light wall, desktop dark wall, and settled earned detail. Approved art remains consistent with the sticker collection.
- Screenshots are temporary, not repository outputs: `/tmp/easyspeak-ultimate-screenshots/` (`wall-light/dark-390/1440.png`, `wall-unlocked.png`, `ultimate-earned-detail.png`).
- Logs are temporary: `/tmp/easyspeak-ultimate-backend-all.log`, `/tmp/easyspeak-ultimate-browser-all.log`, `/tmp/easyspeak-ultimate-browser-achievements.log`, `/tmp/easyspeak-ultimate-browser-focused.log`.

## Limits / Handoff
- The initial full frontend failure was a test-count-only issue; after focused rechecks the final release repeated the entire suite successfully (395/395). No runtime fix was required for that failure.
- SQLite tests verify transaction semantics, not production PostgreSQL concurrency. Existing per-user `FOR UPDATE` locking is retained.
- Browser emulation does not claim physical-device/PWA/audio-policy validation. Native miniprogram receives the additive API record with its trophy emoji fallback; no native artwork rollout was requested.
- The user subsequently authorized commit, deployment and archive. Feature `fc84f94` and release `d9fed66` are committed; v0.11.0 is live. API StartedAt is 2026-11-10 19:06:24 Asia/Shanghai; versioned Web/changelog identifier is 20261110-185416. Only the two approved runtime backend files changed; environment contents except APP_VERSION and previous hashed assets are preserved. Backup and rollback inputs remain available. See `docs/deployments/2026-11-10-ultimate-achievement.md`.
- Published UI tests use isolated mocked business APIs; no production test-user writes or paid calls. No Git push. Deployment evidence is the final work commit before Trellis archive/journal auto-commits; only this task is in scope.
