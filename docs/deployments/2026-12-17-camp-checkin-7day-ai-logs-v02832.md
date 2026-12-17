# v0.28.32 - Camp Check-in AI Evaluation, 7-Day Window & Admin AI Call Logs - 20261217-190224

Date: 2026-12-17 19:02:24 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.31"}`
- Version: **0.28.31 -> 0.28.32** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `4798c02` (`feat(camp,admin): add AI check-in scoring & summary, 7-day camp window, and global AI call logs`)
- Release commit: `09ba0e4` (`feat(release): ship v0.28.32 camp check-in AI eval, 7-day window & global AI call logs`)
- Web release identity: `20261217-190224`; changelog label `2026-12-17 19:02:24` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T11:24:29.629691846Z` (`2026-12-17 19:24:29` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.32"}`

## Shipped changes

- **Camp Step 6 AI check-in evaluation, celebration effects & daily summary (`backend/app/utils/camp_ai.py`, `app/routers/camp.py`, `web/src/components/camp/CheckinStep.tsx`, `web/src/pages/CampDay.tsx`, `web/src/types/api.ts`, `web/src/styles/camp.css`)**:
  - Added `evaluate_checkin` under `ai_call_scene("camp_checkin_eval")` returning score, corrected expression, natural model expression, Chinese comment, and highlights.
  - Updated `POST /api/v1/camp/travel/speak` (`step="checkin"`) for complete sentence evaluation (>=4 chars, >=600ms voice) and `POST /api/v1/camp/travel/days/{day}/checkin` (`1 <= day <= 6`) to return `day_summary`, `checkin_feedback`, and `checkin_transcript`.
  - Implemented 3-stage check-in UI: sentence input/recording -> AI score + corrected/model expression preview (with TTS & retry) -> celebration effects (`Confetti` + `playSfx('completion')`, `prefers-reduced-motion` compliant), share poster, and `今日内容总结`.
- **7-day camp window & automatic normalization (`backend/app/camp/travel_content.py`, `app/routers/camp.py`, `app/utils/camp.py`, `app/main.py`, `web/src/pages/CampHome.tsx`)**:
  - Aligned `TRAVEL_CAMP["window_days"]` to `7` (`start_date + 6` days inclusive) across backend calculation and frontend copy.
  - Added `normalize_legacy_camp_window` to backend startup `lifespan`, migrating unextended `start_date + 9` rows to `start_date + 6` while preserving `makeup_used=True` rows.
- **System-wide AI call logging & Admin observability (`backend/app/models/ai_call_log.py`, `app/models/__init__.py`, `app/utils/ai_call_log.py`, `app/utils/provider.py`, `app/utils/image_gen.py`, `app/routers/admin_ai_logs.py`, caller scene tags, `web/src/components/AdminAICallLogs.tsx`, `web/src/pages/Admin.tsx`, `web/src/types/admin.ts`, `web/src/styles/admin.css`)**:
  - Created `AICallLog` (`ai_call_logs` table) and fail-safe redacted audit hooks across `chat_completion`, `chat_completion_stream`, and `generate_image`, enforcing `error_log=None` on `status="success"` and retaining sanitized error logs, model, protocol, stream flag, duration, and redacted prompt text on calls, plus 30-day startup cleanup.
  - Exposed `/api/v1/admin/ai/call-logs`, `/api/v1/admin/ai/call-logs/{log_id}`, and `DELETE /api/v1/admin/ai/call-logs`, surfaced in Admin「系统配置 → AI 调用记录」.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02832.py`, `deploy/release_v02832_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.32`, added user-facing changelog entry and tests, and added the 21-file guarded release wrapper and isolated SQLite smoke script.

## Guarded Web + Backend deployment

`deploy/release_v02832.py` deployed the 21-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving live `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-190224`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-172237` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-172237`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-190224` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-190224`
- Candidate image: `sha256:7a3262d9235f3999c9ad92a97ffc849e53fafb30d3c0957a8cad6fb6b8fde802` (`easyspeak-api:achievements-20261217-190224`)
- Rollback image: `sha256:0389fb72adef74f7be5d898b9ae2408b4753d04c0b1adfa65c4901c6936d17b6` (`easyspeak-api:rollback-20261217-190224`)
- Database backup: `6102377` bytes, SHA-256 `57b225e6ad9bf215db4fbf32ae6334bfc1c8bf66a45fc117ebb9d8242651eaa1`
- Startup schema & data verification:
  - `public.ai_call_logs` table confirmed present in `easyspeak` PostgreSQL database.
  - `camp_enrollments` rows `1`, `2`, `3` (`start_date = 2026-12-17`, `makeup_used = f`) automatically normalized to `expires_on = 2026-12-23`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.31`, published at `2026-12-17T09:31:01.712690+00:00`, until the administrator fills user-facing release notes and publishes `0.28.32` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.32.zip`
- Upload via `EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ota --version 0.28.32 --min-native-version 0.28.2 --min-native-build 8`
- Size: `4681150` bytes
- SHA-256: `a0423eb026cfea14d2397cb868543fcafd5b90de5803d45b41879e66c1e023b6`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.31` (`pending_ota.version = "0.28.32"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`205` precache entries, `7003.88 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `179689` bytes) SHA-256: `bfa31573b98703d62334e724eac513696d859a1fb07b5a2ee118e40db690937b`
- Web archive (`web.tar.gz`, `4646116` bytes) SHA-256: `cb5cfbf70db25a2f0baeb22abcfadd80a29fb81137a2dbe189a4d68a093f2419`
- Release `manifest.json` (`25012` bytes) SHA-256: `bb65b08d1560c848d7407953e91affb87bdaf5cb816b6a85ebf4921c3c51016f`
- Public `index.html` (`3052` bytes) SHA-256: `253a97565434c30956429600b731f79b11080afb71ec06092913fb7e95565d31`
- Public `sw.js` (`16364` bytes) SHA-256: `e8978754a804a60ab2043929f11fb37693ada59d7573d25527ab1fbe14fd19c9`
- Staged OTA archive (`easyspeak-ota-0.28.32.zip`, `4681150` bytes) SHA-256: `a0423eb026cfea14d2397cb868543fcafd5b90de5803d45b41879e66c1e023b6`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.653s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02832_smoke.py`): passed (`{"status": "ok", "version": "0.28.32", "camp_gate": "allowlist-8678", "window_days": 7, "ai_call_logs": "verified", "production_database_touched": false}`).
- Pre-release backend unit tests (`tests.test_camp`, `tests.test_speaking`, `tests.test_admin_ai_call_logs`, `tests.test_admin_ai_providers_and_day_audit`): **45 passed** (`5.485s`, `0` failed).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): **0 errors** (9 warnings); built in `394ms` (`205` precache entries, `7003.88 KiB`); restored post-OTA in `410ms` (`205` precache entries, `7003.88 KiB`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/camp.spec.ts`): **84 passed** (`15.3s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.32"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`16364` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /api/v1/camp/me` -> `422` without `Authorization` header, `401` with `Authorization: Bearer invalid`
  - `GET /api/v1/admin/ai/call-logs` -> `422` without `X-API-Key`, `200` with admin key
  - `GET /downloads/ota/easyspeak-ota-0.28.32.zip` -> `200`, `4681150` bytes, SHA-256 `a0423eb026cfea14d2397cb868543fcafd5b90de5803d45b41879e66c1e023b6` verified in `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.31"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes for `0.28.32`, preview the update dialog, and click **正式发布热更新** so mobile App users receive the check-in AI evaluation, 7-day camp window, and AI call observability release.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-190224
umask 022
python3 release_v02832.py rollback \
  --release 20261217-190224 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
