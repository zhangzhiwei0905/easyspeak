# v0.28.20 - Late-Night 04:00 Streak Cutoff Alignment - 20261215-092200

Date: 2026-12-15 09:22:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.19"}`
- Version: **0.28.19 -> 0.28.20** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `2354769` (`23547693e3fedc5f497be6f8b66b204643456b8e`)
- Web release identity: `20261215-092200`; changelog label `2026-12-15 09:22:00` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-15T01:28:27.493279916Z` (`2026-12-15 09:28:27` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.20"}`

## Shipped changes

- **Canonical 04:00 business-day activity & streak helpers (`backend/app/utils/activity.py`, `backend/app/utils/publication.py`, `backend/app/utils/achievements.py`)**:
  - Defined `LATE_NIGHT_CUTOFF_HOUR = 4`, `study_business_date`, and `_study_business_day_range` in `activity.py`, and shared `study_business_date` cleanly into `publication.py` without introducing circular imports or breaking `publication.datetime` test patches.
  - Updated `activity_snapshot`, `_calculate_active_streak_days`, `ActivitySnapshot.current_streak`, and `update_legacy_study_day` to use the `04:00` Asia/Shanghai study business day cutoff (`00:00–03:59` belongs to the previous business day), with a monotonic `today <= user.last_study_date` guard so pre-fix records never roll backwards.
  - Aligned `_achievement_metrics` `correct_quiz` upper bound to `_study_business_day_range(activity.today)` so `00:00–03:59` quiz accuracy matches `activity_snapshot`.
- **Admin analytics, quiz streak & review calendar alignment (`backend/app/routers/admin.py`, `backend/app/routers/quiz.py`, `backend/app/routers/review.py`)**:
  - Added `_pg_study_business_day_col` (`INTERVAL '4 hours'` offset in `Asia/Shanghai`) and updated `_load_activity_aggregates`, `_build_admin_users_snapshot`, and `AdminUserOut.total_study_days` auto-healing (`max(user.total_study_days or 0, len(user_active_dates))`) so live streaks, active flags, and daily trends match check-in business dates across PostgreSQL and SQLite.
  - Aligned `_quiz_record_shanghai_date`, `_weekly_quiz_range`, and `_calculate_quiz_streak_days` in `quiz.py` to the `04:00` cutoff.
  - Updated `review.py` `get_review_overview` (`_business_month_range` + `study_business_date`) and `get_progress_summary` (`total_study_days` auto-heal via `max(user.total_study_days or 0, len(snapshot.active_dates))`).
- **Release changelog, guarded deploy tooling & tests (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `backend/tests/*`, `deploy/release_v02820.py`, `deploy/release_v02820_smoke.py`, `.trellis/spec/backend/*`)**:
  - Bumped `APP_VERSION` to `0.28.20`, prepended the `v0.28.20` changelog entry, added regression tests for late-night continuity / `03:59` vs `04:00` boundaries / PostgreSQL compilation / cross-month review calendar, updated backend specs, and shipped guarded 7-file release + isolated `--network none` smoke scripts.

## Guarded Web + Backend deployment

`deploy/release_v02820.py` deployed the 7-file backend patch (`app/config.py`, `app/utils/activity.py`, `app/utils/publication.py`, `app/utils/achievements.py`, `app/routers/admin.py`, `app/routers/quiz.py`, `app/routers/review.py`) alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server environment configuration and database state.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261215-092200`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261214-140650` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261214-140650`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261215-092200` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261215-092200`
- Candidate image: `sha256:da72d0ac7420e9e9d80e746cf01b4e1606f44682f8d1919832aae1fe111277d1` (`easyspeak-api:achievements-20261215-092200`)
- Rollback image: `sha256:bc839170c1b74021ae964a4cde32f13a9c703cfdacd5beced0baa3a17c8ffe4c` (`easyspeak-api:rollback-20261215-092200`)
- Database backup: `5089506` bytes, SHA-256 `77196e77ff1e66b27a8af9273f0d63c3c2515dfe80964d0718900725ffc35037`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty -> `WEB_PERMS_OK`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.19` until the administrator fills user-facing release notes and publishes in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.20.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.20.zip` (`chmod 644`)
- Size: `4598259` bytes
- SHA-256: `46f4adbf00fc2093950e3b544dae2c9dece44cc310b2044c2c454e7eeda804bc`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.19` (`pending_ota.version = "0.28.20"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`184` Workbox precache entries, `6734.37 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `74663` bytes) SHA-256: `7ff13f8bc738e44ddbf801e4dfe00f7e29bdcf2a188aa05fd6ba158283c639a3`
- Web archive (`web.tar.gz`, `4573548` bytes) SHA-256: `ca3d9f82594259bc5ed0681c9a6d2b415d8a484b30993f76818759c4b98f89a4`
- Release `manifest.json` (`21339` bytes) SHA-256: `b21092bf8c26ad655cf218ee4c6159b628a19e47347e208162a07be5ac9bfbfd`
- Public `index.html` (`3044` bytes) SHA-256: `426bdd36bfca915ec8bce57d85d48fd8f9cc75acf3549f9e5e82ac6f39818304`
- Public `sw.js` (`15226` bytes) SHA-256: `52e65527a389506bc1e891be4118f54ee5fe93a4fb79f4446326c07ef68db152`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02820_smoke.py`): passed (`{"status": "ok", "version": "0.28.20", "health": {"status": "ok", "version": "0.28.20"}, "late_night_streak_verified": true, "cutoff_0359_vs_0400_verified": true, "admin_dashboard_and_pg_sql_verified": true, "quiz_and_review_calendar_verified": true}`).
- Backend unittest suite (14 affected modules, pre-bump run of 254 tests / 34 PG skipped; post-bump sanity subset `test_achievement_feedback`, `test_checkin`, `test_admin_users`, `test_admin_users_dashboard`, `test_admin_users_analytics`, `test_review_quiz`, `test_publication_quality`): **125/125 passed**.
- Web lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors, `7` warnings; `184` precache entries, `6734.37 KiB`).
- Playwright E2E (`npm --prefix web test -- tests/changelog.spec.ts`): **66/66 passed** (`6.7s`).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.20"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15226` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.20.zip` -> `200`, `4598259` bytes, SHA-256 `46f4adbf00fc2093950e3b544dae2c9dece44cc310b2044c2c454e7eeda804bc` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, live OTA preserved untouched at `0.28.19` until admin publishes draft.

## Follow-up Admin Console action

1. Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.20`, preview the update dialog, and click **正式发布热更新** when ready.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261215-092200
umask 022
python3 release_v02820.py rollback \
  --release 20261215-092200 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
