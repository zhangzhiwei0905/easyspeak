# v0.12.0 — learning feedback and cumulative study release

## Authorization and identity

User explicitly requested deployment, commits and archival, then confirmed the three work-commit groups (feature, release preparation, online evidence), followed by archival of this parent and its three children and a journal entry. No Git push or native sync was authorized or performed. The separate Qwen task remains untouched. No further paid/provider request was made.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.11.1 → 0.12.0** (MINOR for the new cumulative-study presentation and feedback capabilities).
- Committed feature: `366d7272490354e4df61b6d0bebd197743f87496` — `feat(learning): polish answer and completion feedback`.
- Committed release preparation / packaged source: `bc1e464ddb8ab9097b163766d6a53720dcb75893` — `chore(release): prepare v0.12.0 learning feedback update`.
- Versioned Web release identifier: `20261110-234040`; changelog timestamp **2026-11-10 23:40:40 Asia/Shanghai**, identifying this prepared Web release, not the later API restart.
- **Actual API container start:** `2026-11-10T16:07:11.605892952Z` = **2026-11-11 00:07:11 Asia/Shanghai**.
- Web activation command completed / was observed by **2026-11-11 00:07:27 Asia/Shanghai**. This is an observation timestamp, not a fabricated exact symlink-swap instant.
- Final release phase: **live**, public health `{"status":"ok","version":"0.12.0"}`.

## Shipped behavior

1. Multiple earned achievements use equal adjacent slots and wrap on small screens; single-art details and one all-awards summary remain available.
2. Enter mirrors the current primary exercise operation, including spelling submit versus completed-feedback Continue. IME/repeat/modifier/editable/dialog/native-button ownership guards and narration queuing remain intact; recall mastery still requires an explicit choice.
3. Successfully persisted learning, review and quiz completions play the static victory SFX once per live scope. Failed saves, stale callbacks, repeated rendering and historical results remain silent; denied/error/timed-out playback fails open.
4. All nine quiz builders supply optional canonical target meanings; learning/review/quiz feedback shows meanings after answers with distinct explanation/hints and exact-line dedup. Old nullable/omitted payloads remain compatible.
5. Review completion uses a centered fixed Lucide Check box rather than a baseline-sensitive text glyph.
6. Quiz progress removes redundant cumulative correct count while preserving position, progress, current streak and scoring.
7. Profile groups 连续学习 / 累计学习 / 已掌握 / 累计答题 in two columns below768px and four at/above768px. Existing `total_study_days` semantics and explicit zero/exact large values are unchanged; quiz-only activity is not newly counted as study days.

No database model/migration, dependency, provider configuration, achievement eligibility, legacy mini-program or native project change is part of this release.

## Guarded deployment

Used the reviewed `deploy/release_feedback.py` wrapper, not an in-place full backend deploy. The exact backend patch is:

- `app/config.py`
- `app/routers/quiz.py`
- `app/schemas/quiz.py`

Read-only preflight compared71 unchanged runtime source/dependency/Dockerfile files to the prior Git HEAD with zero mismatches. Prepare validated archive hashes/membership/regular-file safety, all static hashes and version identity; cloned the actual live runtime; audited unchanged file membership/content; and permitted only APP_VERSION in the environment. Environment values were never printed or persisted in release records. Both copied `.env` and DB dump retain mode0600. No database migration was run.

Production sequence: **prepare → build → network-disabled candidate-image nine-builder smoke → idle-guarded backend activation → actual0.12.0 health → full static verification → atomic Web activation**. The inherited admission/transport lease guard passed without bypass; wrong-version restoration and stale rollback guards remain active.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-feedback-release-20261110-234040`
- Release state/backup directory: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261110-234040`
- Current backend: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-234040`
- Current Web: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-234040`
- Candidate tag: `easyspeak-api:achievements-20261110-234040`
- Running candidate image: `sha256:bbed03a31a0e9a5eedf58cbfc0bafe8503fb5a8ae118893bc9880767d9830427`
- Patch archive SHA256: `8f51e6ba8f6d324f679a2e23a85fb445f1f1be7a466a28936e426040592ee92d`
- Web archive SHA256: `1d70d481bb766b8fbd2b72e13170537f71e36bc04bcb18fdeb39ccf295b3a7f3`

The shared flow retains historical `achievement-*` state/image names; this does not widen the three-file feedback patch.

## Backup and rollback

- Previous backend: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-194159`
- Previous Web: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-194159`
- Previous image: `sha256:7ef8203ba50ff7dd219dcbb579614e551a16911a5c4121cff6b90b358df3afff`
- Retained rollback tag: `easyspeak-api:rollback-20261110-234040`
- Validated `pg_dump -Fc`: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261110-234040/database.dump`, **227,658bytes**, mode0600.
- Dump SHA256: `6b6b5b0de025c0bc926194c29aa92866824f606f979c7dddd1ecc45e6956af60`; `pg_restore --list` and post-activation digest verification passed.

If rollback is required, first inspect that this release remains the active target and all admission/transport leases are idle, then run on the server:

```sh
python3 /tmp/easyspeak-feedback-release-20261110-234040/release_feedback.py rollback \
  --release 20261110-234040 \
  --folder /tmp/easyspeak-feedback-release-20261110-234040 \
  --root /home/zhangzhiwei/apps/easyspeak
```

Verify actual0.11.1 health and restored entry afterward. The rollback command refuses stale targets, restores the prior backend/image/environment, and restores the prior Web entry while retaining both old/new asset generations. It **does not restore the DB dump**; do not replay that dump casually over later user data. The `/tmp` helper upload may be ephemeral; if removed, re-upload the same committed scripts to a private directory and use it as `--folder` while retaining the durable release state. No production rollback drill was performed because it would intentionally interrupt the accepted release; offline rollback tests passed.

## Verification

### Before activation

- Independent release safety review: **PASS, no issues** (`/tmp/easyspeak-feedback-release-review.md`). Earlier answer/integration/final-audio reviews also passed.
- Entire Web suite: **468 passed (11.2m)**.
- Full backend suite: **346 passed (47.358s)**.
- Release-tool suite: **45 passed**, including21 feedback safety tests.
- Offline sound helper suite: **six passed**, no provider calls.
- Fresh parent lint and production build from clean committed source: passed;92 PWA precache entries. Existing nonblocking chunk-size advisory only.
- Local and actual production candidate-image smoke: **all nine real builders**, canonical/context distinction, schema roundtrip and legacy nullable compatibility passed. Production smoke used `--network none`, explicit SQLite, no production mounts/env-file and no provider credentials.

### After activation

- Public health: **0.12.0**; API running and PostgreSQL healthy.
- **95/95 published static files** match the committed build manifest, including root/index, JS/CSS, service worker and all five audio assets.
- Public root index matches its expected SHA256; root/index and service worker return `Cache-Control: no-cache`.
- Five audio URLs return `audio/mpeg`; completion audio is25,121bytes. Its SHA256 remains `6b112125332bf6a8aa7283e9f4d618765c7a31ea0f44bbedb56b272d44a8cc93`.
- **19 previous hashed/workbox assets** remain byte-identical in the live Web release. Previous JS/CSS entry URLs return200, preserving already-open clients.
- Runtime audit changed exactly the three approved backend files, plus the permitted APP_VERSION environment value. No other runtime/environment change was accepted.
- Actual live OpenAPI `QuizQuestion.meaning` is an optional string-or-null property.
- **90 published-bundle browser regressions passed (2.6m)** across responsive awards/details, guarded Enter/meanings/streak, Profile stats, completion audio/save/cancellation/history and release presentation. These ran against production static assets with **all business API calls intercepted/mocked**, not production writes or real provider sessions; service workers were blocked in browser tests. Real public health/static/headers and server schema checks were separate read-only requests.

Human listening/perceived character and physical iOS/Android IME/autoplay/PWA lifecycle remain **unverified**; browser emulation, native Chromium audio decoding/ended and precache checks do not establish physical-device acceptance. No quality, billing or device claim beyond the evidence above is made.

## Evidence and closeout

Local operational logs: `/tmp/easyspeak-feedback-{full-browser,full-backend,full-helpers,release-final-lint,release-final-build,pack,remote-prepare,remote-build,remote-smoke,remote-activate-backend,remote-activate-web,live-browser}.log`; audit JSONs `/tmp/easyspeak-feedback-{public-audit,remote-audit,api-activation,web-activation}.json`. Full-suite generated screenshots were preserved outside Git at `/tmp/easyspeak-feedback-full-screenshots`; published-bundle screenshots are under `/tmp/easyspeak-feedback-live-screenshots`. Temporary files are not the only record: essential versions, hashes, paths, results and limitations are captured here and in the parent verification document.

After this evidence commit, archive only `11-10-answer-feedback-consistency`, `11-10-completion-feedback-polish`, `11-10-profile-study-total` and `11-10-learning-feedback-polish`, then record the three work-commit hashes in the developer journal. Archival/journal commits are separate bookkeeping, not new deploys. Do not archive the Qwen task or push Git.
