# Conversation Quota System And Library Badge Removal 20261108-1747

Date: November 8, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.4.0` (work commits `5bb63b4` quota system,
`5ffdaac` library badge, `1ba3ec2` version bump). **Schema change: 4 new
tables** (`user_quota`, `quota_transactions`, `conversation_sessions`,
`redeem_codes`), created by `create_all` at startup; no existing table altered.

## Released

- Per-second conversation quota: new users lazily receive a one-time 15-minute
  beta gift (AppSetting `conversation_gift_minutes` overrides
  `CONVERSATION_GIFT_MINUTES`); every balance movement writes a
  `quota_transactions` row (grant/consume/redeem/adjust).
- `GET /conversation/token` pre-checks balance ≥ 60s (else 402
  `{code:"quota_exhausted", balance_seconds}`, no upstream call), rate-limits
  10/min/user, records a pending `conversation_sessions` row with the upstream
  conversation_id, and returns `balance_seconds` + `session_limit_seconds`
  (= min(600, max(60, balance))).
- `POST /conversation/session-end` settles idempotently from server-verified
  ElevenLabs `call_duration_secs`; client-reported duration is a clamped
  fallback (`settled_unverified`), corrected later by
  `backend/scripts/reconcile_conversation_usage.py` (`--dry-run` available).
- Redeem codes: admin generation (plaintext shown once, `ES-` + 10 unambiguous
  chars, masked `ES-****-last4` in lists), user redemption rate-limited 5/min
  with a single identical error for invalid/used codes, row-locked
  (`with_for_update`) against double-spend.
- Web: quota card + dynamic session limit + end-of-call consumption notice on
  `/conversation`; new `/recharge` page (balance, redeem, static packages with
  contact-CS copy, transaction history); Profile entry shows remaining quota;
  Admin gains a 兑换码 tab. SW keeps `/api/v1/quota/` NetworkOnly before the
  general api-cache rule.
- Library cards no longer render the 已发布 badge (admin publication state
  labels untouched).

Live evidence:

- `GET /api/v1/health` → `{"status":"ok","version":"0.4.0"}`.
- `\dt` shows all four new tables; api container logs clean (no
  error/exception/traceback lines after startup).
- In-container authenticated smoke (temp user `smoke:quota-20261108`, deleted
  afterwards, verified 0 remaining rows): `GET /quota/me` → 200
  `{balance_seconds:900, gifted_seconds:900, gift_minutes:15}` with exactly one
  `grant` transaction — **the PostgreSQL upsert branch of the lazy grant works
  in production** (local tests only exercised SQLite); second call idempotent
  (still 900, no duplicate grant); `POST /quota/redeem` invalid code → 400
  `兑换码无效或已被使用`; with balance forced to 0, `GET /conversation/token` →
  402 `{code:"quota_exhausted", balance_seconds:0}` without any ElevenLabs
  request. No paid provider calls were made.
- Deployed bundle (`index-ChQ8C_PL.js`) contains `recharge`, `兑换码`,
  `剩余对话额度`, `quota_exhausted`; `lib-card__done` absent; single remaining
  `已发布` occurrence is the admin `publicationState` label (expected).
- Live `sw.js` rule order verified: conversation → quota → api-cache.

## Safety And Artifacts

- PostgreSQL backup before deploy:
  `~/backups/easyspeak-pre-quota-20261108-174539.sql.gz` (133,293 bytes;
  sha256 `1d86baa60047b4bb4e830c69ea447bcf5b90e77a6350dfead5ccb86ec91369d4`;
  `gunzip -t` verified).
- Deployed via `./deploy.sh --backend` (tar excludes `.venv`/`.env`/caches;
  production `.env` untouched; compose recreated only `easyspeak-api-1`,
  `easyspeak-db-1` stayed healthy).
- Backend 266 tests green pre-deploy; web lint/build green, Playwright 252
  passed (+2 known load-flaky, green in isolation; quota specs 36/36).

## Rollback

- Code: `git revert 5bb63b4 5ffdaac 1ba3ec2` + `./deploy.sh --backend`. The
  four new tables are purely additive — leftover tables are inert for the old
  code; no data hazard. Granted balances simply stop being enforced.
- Database restore only for unrelated incidents:
  `gunzip -c easyspeak-pre-quota-20261108-174539.sql.gz | docker compose exec -T db psql -U easyspeak easyspeak`.

## Follow-ups

- First real voice conversation should be followed by
  `reconcile_conversation_usage.py --dry-run` to confirm server-verified
  settlement end-to-end (billing truth cannot be mocked).
- Generate the first beta redeem-code batch via Admin → 兑换码.
- `deploy/release_conversation.py` layer list predates quota imports in
  `conversation.py`; voice-only layered releases must extend it or use full
  `deploy.sh --backend` (noted in spec §3).
- ElevenLabs plan headroom: Creator ≈ 275 min/month covers ~18 gifted users;
  watch usage before scaling the beta (Pro ≈ 1238 min/month).
