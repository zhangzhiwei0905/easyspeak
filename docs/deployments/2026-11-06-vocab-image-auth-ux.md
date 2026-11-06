# Vocab Selection, Image Provider + OSS Covers, Login Gate, Card Expansion 20261106-172110

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.3.5`.
Web release: `20261106-172110` (symlink `~/apps/easyspeak/web` → `releases/web-20261106-172110`).

## Released

- `/vocab` no longer auto-selects the first favorite on entry; selection
  appears only after a row click or an explicit `?item=` deep link. The
  desktop detail pane shows an empty placeholder otherwise.
- Login gate hardened: boot validates the long-lived token once via
  `GET /auth/me`; any runtime 401 that cannot be silently recovered reopens the
  gate immediately. `/admin` is exempt from the user gate and remains
  reachable by typing the URL plus the admin key.
- Desktop example expansion is now an overlay in two-column grids
  (`detail-phrases`, `card-grid`, `preview-grid`, `word-list-card.grid-words`);
  sibling cards and later rows no longer shift. Mobile keeps in-flow
  accordion behavior.
- Theme artwork moved from env-only ElevenLabs Flows to a maintainable
  OpenAI-compatible/DashScope provider: `image.*` settings (DB > env >
  inherit `ai.*`), default model `wan2.7-image-pro`, explicit
  `image.enabled` paid switch (default off), admin "test image" button
  and cover management (preview / regenerate / upload custom PNG-JPEG-WebP).
  Wan models use the DashScope native `multimodal-generation` endpoint;
  other base URLs use OpenAI-compatible `/images/generations`.
- Images persist to the shared Aliyun OSS bucket (`forjing`, prefix
  `easyspeak/daily/` and `easyspeak/categories/`) with private reads via
  302 signed URLs; local `daily_images` volume remains the fallback when
  OSS is not configured.
- Category default covers for all 10 categories generated in the app's
  cut-paper style and served through `GET /daily/category-image/{category}`;
  `ThemeCover` chain: lesson image → local manifest → category endpoint →
  legacy cafe/city.
- Today's lesson (2026-11-06, 餐厅用餐 / Dining Out, content 55) received a
  generated cover (`wan2.7-image-pro`, 2048², 37.7s).

Live evidence:

- `GET /api/v1/health` → `{"status":"ok","version":"0.3.5"}`.
- 10/10 category endpoints 302 to signed OSS URLs; CLI `--check` reports
  `ready` for all ten; sample images visually match the app's style.
- Daily image endpoint 302s to OSS after generation; local files still win
  when present.
- Deployed bundle contains `auth/me`, `category-image`, `is-expanded`,
  `vocab-detail-empty`, `wan2.7-image-pro` markers.

## Safety And Artifacts

- PostgreSQL backup before deploy: `~/backups/easyspeak-pre-035-20261106-170407.sql.gz`
  (108,458 bytes; plain dump sha256
  `77ee533a44ba70f4dc2640e052e0c70be331baf7a933c79c7bbb4f838c3305b1`).
- Server `backend/.env` gained the four `OSS_*` vars (same RAM sub-account as
  forjing; bucket `forjing`, endpoint `oss-cn-shenzhen.aliyuncs.com`).
  `image.enabled` lives in `app_settings` (`image.enabled=true`), not env.
- Paid image calls: 1 provider probe (404, not billed) + 1 admin test image +
  10 category images + 1 daily cover = 12 successfully billed images.
- Note: the first deployment used the legacy `deploy.sh --backend`, which
  clears the live release directory; the versioned release
  `20261106-172110` was then created through `deploy/release_web.py`
  (prepare + activate) to restore the manifest/rollback layout. Assets from
  0.3.4 were not retained; rolling back to 0.3.4 requires rebuilding from git
  and preparing a new release.
- Tests: backend 227 passed; web build + oxlint clean; Playwright full suite
  220 passed (two load-related flakes pass in isolation) including 7 new
  regression specs in `web/tests/ux-fixes.spec.ts`.
- No user progress, lesson bodies, publication states or approvals changed.
- Rollback: flip `image.enabled` off to stop paid generation; web rollback via
  `deploy/release_web.py rollback --release 20261106-172110` (rollback tree
  preserves the pre-activation index; note the 0.3.4 caveat above).