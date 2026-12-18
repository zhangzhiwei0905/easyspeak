# v0.28.35 - 8-Episode Speaking Camps, Coming-Soon Preview, Admin Pricing & Content Review UI Polish - 20261218-124308

Date: 2026-12-18 12:43:08 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.34"}`
- Version: **0.28.34 -> 0.28.35** (`PATCH +1`)
- Work commit: `c208028` (`feat(camp): add episodes 2-8, coming-soon preview, admin pricing & review UI polish`)
- Release commit: `52b5d25` (`feat(release): ship v0.28.35 8-episode camps, coming-soon pricing & review UI`)
- Web release identity: `20261218-124308`; changelog label `2026-12-18 12:43:08` Asia/Shanghai
- Public health after activation: `{"status":"ok","version":"0.28.35"}`

## Shipped changes

- **Episodes 2–8 complete 7-day curricula & registry (`backend/app/camp/{living,social,interview,meeting,medical,study,business,travel}_content.py`, `backend/app/camp/registry.py`)**:
  - Added full 7-day speaking camp content for Episode 2 (`living`, 海外生活安家), Episode 3 (`social`, 日常社交破冰), Episode 4 (`interview`, 英文面试), Episode 5 (`meeting`, 职场会议与汇报), Episode 6 (`medical`, 海外就医), Episode 7 (`study`, 留学课堂), and Episode 8 (`business`, 商务接待与谈判).
  - Unified all 8 camps in `registry.py` (`CAMP_LIST`, `get_camp_day`, `get_camp_rendered`, `all_camp_expressions`, `camp_highlights`, `display_context_zh`) with safe `{ctx}/{ctx_zh}/{city}/{city_zh}` template substitution and 100% aligned EN/ZH `[[slot]]` brackets across 48 expressions per camp.
- **Coming-soon preview gating, multi-camp enrollment & Admin pricing controls (`backend/app/routers/{camp,admin_camp,quota}.py`, `backend/app/schemas/camp.py`, `backend/app/utils/{camp,camp_ai}.py`)**:
  - Added per-camp `app_settings` persistence (`release_status` across `hidden`/`coming_soon`/`allowlist`/`public`, `price_cents`, `original_price_cents`, `price_configured`, `allowlist`) requiring zero DB schema migration.
  - Exposed Episodes 2–8 as `coming_soon` preview syllabi in `/api/v1/camp/me` and `/api/v1/camp/{slug}` for users with camp access, while rejecting un-allowlisted enrollment (`403 camp_coming_soon`) and cross-camp `coming_soon` code redemption (`400`).
  - Generalized all `/api/v1/camp/{slug}/...` routes, `POST /api/v1/quota/redeem` cross-camp `CAMP-` code routing, `camp_ai.py` prompts/station counts, and fixed unfinished report badges (`level="in_progress"`).
  - Added `GET /api/v1/admin/camp/catalog` and `?slug=` scoping across `settings`, `overview` (funnel metadata filtered per camp), `orders`, `students`, `actions`, and `redeem-codes`.
- **Frontend multi-camp UI & Admin Content Review UI polish (`web/src/...`)**:
  - Upgraded `CampList`, `CampLanding`, `CampEntryCard`, `CampOnboarding`, `CampHome`, `CampDay`, `CampPhrasebook`, `CampReport`, and step components (`ReviewStep`, `ExpressionStep`, `ListeningStep`, `SpeakStep`, `RoleplayStep`, `CheckinStep`) for dynamic `:slug` routing,「敬请期待」syllabus cards, compliance disclaimers, cultural tips, and Admin pricing/release selector tabs (`AdminCampPanel.tsx`).
  - Simplified daily AI review entry point, added full cover preview modal (`AdminCoverPreviewModal.tsx`), and refined Admin content review toolbar/layout (`ContentReviewQueue.tsx`, `DayReviewFocusModal.tsx`, `AdminContentLibrary.tsx`, `AdminContentWorkspace.tsx`, `admin.css`).

## Guarded Web + Backend deployment

- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-104454` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-104454`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-124308` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-124308`
- Previous image: `sha256:fd5df90bfa23dbf03c3b0596bc24eb8c30ea8341a0bb028d9c1344a9291c9b72`
- Candidate image: `sha256:fe69760819b77a1b6fc7bbe5cb9fd8849ca84e336c0d8e047e738259b65b383d` (`easyspeak-api:achievements-20261218-124308`)
- Rollback image: `easyspeak-api:rollback-20261218-124308`
- Database backup: `6445850` bytes, SHA-256 `033cd4808b4e33ec4bf8750dc37048a73609b20664c6f585fc5f15d5917b204f`
- Restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA draft staging (`pending_ota` only)

Live mobile OTA remains at `0.28.34`; `0.28.35` is staged in `pending_ota` awaiting Admin note entry and publication:

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.35.zip`
- Size: `4687829` bytes
- SHA-256: `0422ab876aa29bef26144f7b0b51a84ffed5f87afd40f44b9bb0be66e45b78ea`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`

## Live production verification

- Backend health: `GET /api/v1/health` -> `{"status":"ok","version":"0.28.35"}`.
- Public PWA verification: `index.html` (`2970` bytes, SHA-256 `c35314268844f06a2e30002415a2be01080c18a8ed5b72b6f18e703b625ebfc2`) and `sw.js` (`16311` bytes, SHA-256 `9a6401e21cb0b2c597f106a36cb04aba96a8998d0f7f2efe0ef921e9f6c9ce8f`) match `manifest.json`.
- Camp catalog check (`GET /api/v1/admin/camp/catalog`): 8 episodes active in catalog; Episode 1 (`travel`) preserves live settings (`release_status="public"`, `enabled=true`, `public=true`, `price_cents=0`, `original_price_cents=990`, `students_total=5`); Episodes 2–8 default to `release_status="coming_soon"`, `price_configured=false`.

## Artifact hashes

- `backend-patch.tar.gz` (`382833` bytes): `a3fe9ed9b4668122ddc7d5f2d06ded7e270c9fda1f45f8883ccff11816f16bc1`
- `web.tar.gz` (`4653264` bytes): `3062effce29c88cad45a61f10ed4485fddffec0fd25640b64b00ce81d7118a6f`
- `manifest.json` (`24392` bytes): `115080e4d730d5d20dc16dd747da2ad1cc00ccab1613397825654d7c3d4dcaa6`
