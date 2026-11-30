# v0.23.0 - admin console redesign, batch content review, and hidden voice provider - 20261130-210000

Date: 2026-11-30 21:00:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.22.2 -> 0.23.0** (MINOR, admin UX overhaul + batch content review + server-enforced voice provider).
- Work commit: `45e00b0`.
- Release metadata commit: `0285d53`.
- Web release identity: `20261130-210000`; changelog label
  `2026-11-30 21:00:00` Asia/Shanghai.
- Public health after activation:
  `{"status":"ok","version":"0.23.0"}`.

## Shipped behavior

1. **Batch content revision review**:
   - Added `POST /api/v1/admin/content/revisions/batch-review` supporting batch `publish` and `reject` (with per-item error isolation and automatic distractor prewarm on newly published lessons).
   - Enriched revision list payloads with `theme_en`, `category_zh`, `phrase_count`, and `word_count`.
   - Upgraded `ContentReviewQueue.tsx` with select-all pending toolbar, batch approve/reject, cover thumbnails, inline quick approve, and "approve & next" modal workflow.
2. **Voice provider hidden from users & enforced by admin**:
   - Removed user-facing provider picker, provider badges, model attribution (`ModelAttribution`), and internal provider terminology across `Conversation.tsx` and `ConversationHistory.tsx`.
   - Enforced admin's active provider in `POST /api/v1/conversation/sessions` (ignoring client-supplied `provider` overrides) and returned only the active provider from `GET /api/v1/conversation/providers`.
   - Simplified `ConversationSettingsPanel.tsx` into single-select status cards.
3. **Admin console redesign**:
   - Replaced nested 3-layer tabs with a grouped sticky sidebar (`内容运营`, `用户与服务`, `系统配置`) and responsive mobile top nav.
   - Streamlined `UsersPanel` (search + 6-column table + full KPI detail dialog), collapsible prompt editors, focused category covers, redeem status filters, and standalone changelog tab.

## Guarded deployment

`deploy/release_admin_ux.py` deployed a scoped 5-file backend patch
(`app/config.py`, `app/routers/admin.py`, `app/routers/conversation.py`,
`app/utils/conversation_provider.py`, `app/utils/publication.py`) alongside the
rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261130-210000`
- Release state: `releases/achievement-20261130-210000/state.json`
- Previous backend/Web: `backend-20261130-194500` / `web-20261130-194500`
- Current backend/Web: `backend-20261130-210000` / `web-20261130-210000`
- Candidate image:
  `sha256:7d2f82fdfb59c55d2586e4901dd3db710fd5fe82ee8fdad0ac90e0af49d90f7a`
- Previous/rollback image:
  `sha256:eac567c57c4c2294fff3b141941243bfd2c24408873ced79f7b4e590a3fc973b`
- Rollback tag: `easyspeak-api:rollback-20261130-210000`

## Artifact hashes

- Backend archive SHA-256:
  `15a995a0673dfccfe67af9c26dee3f4e29927dbf3a401ae199d273886d029c97`
- Web archive SHA-256:
  `a9f7f8b32f660b0430674cea1ec757690fd8c0577acf6a289748f9dcf52470d4`
- Public index SHA-256:
  `32ff8bb18f04daad2f33725fcf88393fb7566debb343dd57167aacf3cbface27`
- Public service worker SHA-256:
  `8116cb86ff72e73eca0022ba84d149fcbcc7db6e03a061ad8d98087bcd656015`
- Public main JS (`assets/index-DcV-dx8-.js`) SHA-256:
  `3797e5a6af377afc42ce6b36a91f72ec342faab6bb50e9f4d0705c48d415731c`
- Database backup: `database.dump`, 673176 bytes, SHA-256
  `588342bcfafb3f338d887a752aae475f0d29b58acb7b57d9cd16b8e224b3c2fd`.

## Verification

- Backend pytest (`tests/test_batch_revision_review.py`, `tests/test_qwen_realtime.py`): 55/55 passed.
- Playwright admin, conversation, feedback & changelog suites: 127/127 passed + 23/23 changelog passed.
- Isolated candidate-image smoke passed with production database untouched.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` → `{"status":"ok","version":"0.23.0"}`.
  - Public `/`, `/sw.js`, and `/assets/index-DcV-dx8-.js` matched release manifest SHA-256 byte-for-byte.
  - `POST /api/v1/admin/content/revisions/batch-review` verified live.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261130-210000
umask 022
python3 release_admin_ux.py rollback \
  --release 20261130-210000 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
