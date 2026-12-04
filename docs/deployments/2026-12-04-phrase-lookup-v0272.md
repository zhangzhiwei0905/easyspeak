# v0.27.2 - Multi-word phrase & hyphenated lookup + Mobile OTA - 20261204-114550

Date: 2026-12-04 11:45:50 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.1"}`.
- Version: **0.27.1 -> 0.27.2** (PATCH +1 under the updated default-PATCH versioning contract in `.trellis/spec/backend/release-versioning.md`: support 1–6 word English phrases, conjunctions, and hyphenated words across dictionary lookup, favorites, Web drag-selection/double-click, and mobile touch/popup word expansion, plus matching mobile OTA `v0.27.2`).
- Work commit: `6628282`.
- Release metadata commit: `673ae7f`.
- Web release identity: `20261204-114550`; changelog label `2026-12-04 11:45:50` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 11:50:41` Asia/Shanghai (`2026-12-04T03:50:41.566967017Z`).
- Public health after activation: `{"status":"ok","version":"0.27.2"}`.

## Shipped changes

- **Versioning contract (`.trellis/spec/backend/release-versioning.md`)**: updated per-release default bump policy to PATCH +1 (`X.Y.Z → X.Y.(Z+1)`) unless MINOR/MAJOR upgrade is explicitly requested by the user.
- **Backend (`backend/app/routers/dictionary.py`, `backend/app/routers/favorites.py`)**:
  - Expanded dictionary lookup and dict-favorite validation (`is_valid_lookup_query`) to support 1–6 English words/phrases with apostrophes/hyphens (`<= 64` chars matching `dict_words.word`), collapsing extra internal spaces via `normalize_word`.
  - Upgraded `_parse_youdao()` fallback pipeline (`ec` → duplicate POS prefix cleanup → exact `phrs` match → exact `web_trans` key match → `fanyi.tran` → generic `web_trans`).
- **Frontend (`web/src/lib/lookupSelection.ts`, `SelectionLookupBubble.tsx`, `DictPopup.tsx`, `DoubleClickLookupText.tsx`, `WordLookupText.tsx`, `PhraseCard.tsx`, `WordRow.tsx`)**:
  - Desktop double-click now snaps hyphenated words (e.g., `check-in`) to the full token; desktop mouse drag-selection and mobile touch `selectionchange` render a viewport-clamped floating 「查释义」 bubble below selection.
  - Added one-tap left/right adjacent-word expansion pills (`← + <word>`, `+ <word> →`, `还原`) inside `DictPopup`, and wired expanded `WordRow` examples with lookup/expansion.

## Guarded Web + Backend deployment

`deploy/release_phrase_lookup_v0272.py` deployed the scoped 3-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-114550`
- Release state: `releases/achievement-20261204-114550/state.json`
- Previous backend/Web: `backend-20261204-103952` / `web-20261204-103952`
- Current backend/Web: `backend-20261204-114550` / `web-20261204-114550`
- Candidate image: `sha256:7d8e8937f783337ee258e12dcf397123edf3fc609fb2408660312100447e5636` (`easyspeak-api:achievements-20261204-114550`)
- Previous/rollback image: `sha256:7560a2212004d6c3337f2e34f54c420db33e22ca1fa5063032af4af7282675e7` (`easyspeak-api:rollback-20261204-114550`)
- Database backup: `database.dump`, `1209897` bytes, SHA-256 `9b5cb55165a236c4015362bae54d5c4f4f7641cf0f4c3c53f6909d0fc45ac6ba`

## Self-hosted Mobile OTA (`v0.27.2`)

- Built via `npm run build:mobile` and published after live Web/API verification:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.2.zip`
  - Bundle size: `3589480` bytes
  - Bundle SHA-256: `1755eae4aa88327a5c4b35a46e702ff6771dafda5279c595b6f013f75f5f2074`
  - Gate: `min_native_version = 0.26.1`, `min_native_build = 4`
  - Published timestamp: `2026-12-04T03:52:39.354677+00:00`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `7ba4d807f81f9038d07a4bbac7ad2da49b50088a5a907651503567e60cfd92ef`
- Web archive (`web.tar.gz`) SHA-256: `f97b13495a3ef6855cf0a60b859ee5b354a515a59024940916adbde752266a2e`
- Public `index.html` SHA-256: `102eaecc8086a1a6670a611ca4fc3f479bb9856d21e3f2cb91c0147a1d62e80a`
- Public `sw.js` SHA-256: `5d8f1da79f739bf4c743dc52d9498dc1b3f7f4578182ea4313e7336637b070c7`
- Public main JS (`assets/index-DhABbBJx.js`) SHA-256: `8dc2a118d7fcd5773d628894521fef79e41183f18da5e8e091223af87efcf9c8`
- Public main CSS (`assets/index-yXwz9lX2.css`) SHA-256: `d9683da7205eeb512815cee7399b9300bd3b3bdef186cb4e66cf1c433445ec82`

## Verification

- Backend unit tests (`test_dictionary`): 8/8 OK.
- Web lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Playwright (`tests/changelog.spec.ts`, `tests/phrase-lookup.spec.ts`, `tests/search-mobile-quality.spec.ts`): 41/41 passed (`tests/vocabulary-cards.spec.ts` also passed 12/12 alongside `phrase-lookup` prior to metadata bump).
- Isolated candidate-image smoke (`phrase_lookup_v0272_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.27.2"}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.2"}`.
  - Public `/`, `/sw.js`, `/assets/index-DhABbBJx.js`, and `/assets/index-yXwz9lX2.css` returned `200` and matched manifest SHA-256 byte-for-byte.
  - `GET /api/v1/dict/lookup?word=as%20soon%20as` -> `200 {"word": "as soon as", "phonetic": "/æz suːn æz/", "translation": ["一……就……"], "favorited": false}`.
  - `GET /api/v1/dict/lookup?word=check-in` -> `200 {"word": "check-in", ...}`.
  - `GET /downloads/ota/easyspeak-ota-0.27.2.zip` -> `200` matching SHA-256 `1755eae4aa88327a5c4b35a46e702ff6771dafda5279c595b6f013f75f5f2074`.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=4` -> `200` returning `action: "ota_update"` for `version: "0.27.2"`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-114550
umask 022
python3 release_phrase_lookup_v0272.py rollback \
  --release 20261204-114550 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
