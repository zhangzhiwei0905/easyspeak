# v0.28.28 - Mobile Feedback Banner Safe-Area & Keyboard Scroll Fixes - 20261217-140328

Date: 2026-12-17 14:03:28 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.27"}`
- Version: **0.28.27 -> 0.28.28** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `3242e76` (`3242e7603b1401640f217430b77b2d521a1d20d7`)
- Web release identity: `20261217-140328`; changelog label `2026-12-17 14:03:28` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T06:08:51.743966031Z` (`2026-12-17 14:08:51` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.28"}`

## Shipped changes

- **Admin feedback reply banner safe-area & narrow-screen overflow fix (`web/src/components/FeedbackReplyBanner.tsx`, `web/src/styles/experience.css`)**:
  - Wrapped `FeedbackReplyBanner` in `.feedback-reply-banner-wrap` carrying `padding: calc(var(--sat) + 10px) max(16px, env(safe-area-inset-right, 0px)) 0 max(16px, env(safe-area-inset-left, 0px))` so the top banner clears the phone's status bar / battery row under `viewport-fit=cover` while keeping `.feedback-reply-banner-wrap + .page` top spacing compact (`padding-top: 12px`; desktop `min-width: 768px` keeps `padding: 20px 32px 0`).
  - Bounded banner width (`width: 100%; max-width: 100%; overflow: hidden`), constrained title to 2 lines with safe wrapping, prevented CTA wrapping (`white-space: nowrap`), sized close button cleanly, and added `--sat` / right-inset clearance to `.feedback-lightbox__close`.
- **Feedback modal mobile zoom & soft-keyboard scroll recovery (`web/src/components/UserFeedbackSheet.tsx`, `web/src/styles/experience.css`, `web/src/styles/base.css`)**:
  - Portaled `UserFeedbackSheet` directly into `document.body`, set mobile `.feedback-sheet__textarea` (draft + follow-up reply) to `font-size: 16px` with `resize: none` (preventing iOS Safari / WKWebView focus auto-zoom), and kept `font-size: 14px; resize: vertical` on desktop (`min-width: 768px`).
  - Locked `html` / `body` scrolling cleanly while open (preserving/restoring original inline styles and scroll offsets), tracked `window.visualViewport` (`resize` / `scroll`) and `focusout` into `.sheet-mask--feedback` (`--feedback-vv-height`, `--feedback-vv-top`, `.is-keyboard-open`), blurred active input on close, and snapped scroll back to original `(savedScrollX, savedScrollY)` synchronously + in `requestAnimationFrame` on unmount.
  - Added `overflow-x: clip` on `.app-shell`.
- **Release metadata, tests & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `web/tests/feedback-and-nav.spec.ts`, `deploy/release_v02828.py`, `deploy/release_v02828_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.28`, updated changelog & specs, added 2 mobile regression Playwright tests, and created the 1-file guarded release wrapper and `--network none` offline SQLite smoke check.

## Guarded Web + Backend deployment

`deploy/release_v02828.py` deployed the 1-file backend version patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-140328`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-114342` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-114342`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-140328` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-140328`
- Candidate image: `sha256:232b0537832ae5756964f7293624c3a2be172f0a8a3b9821dd7c52b9e6a33515` (`easyspeak-api:achievements-20261217-140328`)
- Rollback image: `sha256:ac8ebb09fbabc7be92466499f8958f0097b997fc36cefbab83a91e3e2b083c58` (`easyspeak-api:rollback-20261217-140328`)
- Database backup: `5835763` bytes, SHA-256 `b4837e6d12c290cc6d4781881e3589d0d36b725849161f4d462a415c1b7513e3`
- Verified staged Web permissions (`BAD_DIRS=0`, `BAD_FILES=0`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.27`, published by admin at `2026-12-17T03:58:35.704472+00:00`, until the administrator fills user-facing release notes and publishes `0.28.28` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.28.zip`
- Upload via `python3 deploy/publish_ota.py ota --version 0.28.28 --min-native-version 0.28.2 --min-native-build 8 --skip-build`
- Size: `4635014` bytes
- SHA-256: `d36a960c61b4e639fff1058ee558e3e0ecf56c35c9881555641b41ae48e738fe`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.27` (`pending_ota.version = "0.28.28"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`187` precache entries, `6866.73 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `3774` bytes) SHA-256: `a874d77fbee62e0730b8644b42dfe43a7d5468f1331b620cc2cc3daf5d2336b8`
- Web archive (`web.tar.gz`, `4610613` bytes) SHA-256: `dbd4656ca128eed4bcac6bf2e2a84f5f12816435104bcedc961a91a50648732b`
- Release `manifest.json` (`21107` bytes) SHA-256: `e72582c9609cca1830f8508b099122e1752fe0b04abc9fa4b9550e2589a672b`
- Public `index.html` (`3052` bytes) SHA-256: `2cc7019a8ebc8181b901d59233a29c5efccd07843e0b50e8c98066977b807f41`
- Public `sw.js` (`15421` bytes) SHA-256: `2a9615365558f591829d8edfe1f9b3576d2308e096ed33a62a6ba1e950236e55`
- Staged OTA archive (`easyspeak-ota-0.28.28.zip`, `4635014` bytes) SHA-256: `d36a960c61b4e639fff1058ee558e3e0ecf56c35c9881555641b41ae48e738fe`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.393s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02828_smoke.py`): passed (`{"status": "ok", "version": "0.28.28", "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors; built in `364ms`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/feedback-and-nav.spec.ts`, `tests/feedback.spec.ts`): **86 passed** (`24.8s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.28"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15421` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /downloads/ota/easyspeak-ota-0.28.28.zip` -> `200`, `4635014` bytes, SHA-256 `d36a960c61b4e639fff1058ee558e3e0ecf56c35c9881555641b41ae48e738fe` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.27"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

Since both fixes directly improve mobile App users' experience, open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill in user-facing release notes for `0.28.28`, preview the update dialog, and click **正式发布热更新** so mobile clients receive `0.28.28`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-140328
umask 022
python3 release_v02828.py rollback \
  --release 20261217-140328 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
