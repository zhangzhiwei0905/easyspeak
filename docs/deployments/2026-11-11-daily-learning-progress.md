# v0.13.1 daily learning progress release - 20261111-201650

Date: 2026-11-11 20:16:50 Asia/Shanghai

## Authorization and identity

The user explicitly authorized this patch deployment, local work commits and final
task archival. No Git push, native sync, paid provider call or Qwen task change was
authorized or performed.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.13.0 -> 0.13.1**.
- Business fix: `91732ee`; release preparation: `5ee07c7`.
- Release-tool corrections: `c3711f7`, `5dd4839`, `82d81e8`.
- Web release and changelog identity: `20261111-200643` /
  **2026-11-11 20:06:43 Asia/Shanghai**.
- API container started: **2026-11-11 20:16:50.839833 Asia/Shanghai**.
- Web live state recorded: **2026-11-11 20:17:22.182956 Asia/Shanghai**.
- Final release phase: **live**; public health is
  `{"status":"ok","version":"0.13.1"}`.

## Shipped behavior

An accepted active-policy Learn progress save now atomically upserts the formal
`UserProgress` compatibility projection counted by Home's 今天的节奏. It uses the
CURRENT unified-memory `step` and `due_on`, never the submitted mastery or legacy
scheduler. Exact v2 replay cannot increment completion twice; the active legacy
compatibility path is covered, and Quiz still cannot fabricate formal Learn completion.

Only `app/routers/learn.py` and `app/config.py` differ from the previous backend runtime.
There is no database migration or memory-policy change.

## Guarded deployment

The versioned learning flow preserved the live runtime and environment except
APP_VERSION. Conversation admission/transport leases were `0|0` immediately before API
recreation. Both backend and Web use versioned symlinks:

- Previous backend/Web: `20261111-184800`.
- Current backend/Web: `20261111-200643`.
- Candidate image:
  `sha256:6db9ad01cb13152b655acf6ab662b85dbaf3cf7eaea8c9c6d158e0354b627ae0`.
- Verified compatible 0.13.0 rollback image:
  `sha256:2fbc0e347dd7fb22ddb4f97ce3909c8b61689c27e5e86e04148413123df41b3d`.
- Release state/private backup:
  `/home/zhangzhiwei/apps/easyspeak/releases/learning-20261111-200643`.
- Backup: 283850 bytes, mode0600, SHA256
  `821bd663d06dad4ff0c68f54199d6f3f09cb84ff0b799de15a989bc2b8761b61`.

The first isolated restore attempt showed that `pg_isready` did not guarantee the target
database existed; the readiness probe now executes `SELECT 1` against that database.
Later smoke attempts exposed two fixture-only quiz assumptions: public fallback
distractors may come from other public lessons, and creative AI distractors may be
outside the course inventory. The final fixture marks mocked unreleased/future words as
genuinely hidden, asserts correct answers and rejects only actual nonpublic values.
These corrections did not change business code or require an image rebuild. Production
stayed on healthy 0.13.0 until both final isolated image checks passed.

The final new-image and guarded-compatibility smoke passed on the restored PostgreSQL16
clone, including public gates, concurrent publication, legacy row-count/progress
preservation and administrative write blocking. The internal isolated network has no
external provider route; no paid provider was reached. Do not restore the backup over
newer answers. The verified compatible rollback retains the active memory schema,
receipts and policy.

## Verification

- Focused Learn/activity regression: **20 passed**, including authenticated phrase
  learning 0/1 -> 1/1, exact replay and no legacy scheduler call.
- Related review/publication/achievement/projection suites: **87 passed**.
- Fresh full backend run: **445 collected = 411 passed + 34 opt-in PostgreSQL skipped**.
  The earlier native SQLite exit139 remains documented; no root-cause fix is claimed.
- Web lint/build passed. Release tooling after all smoke corrections: **71 passed**.
- Public and server-local health both return exactly 0.13.1; the candidate image,
  versioned links, startup logs and release phase were checked.
- **95/95 current public resources** and **24/24 previous hashed/workbox resources**
  match their expected SHA-256 bytes. Root and Service Worker return no-cache.
- Real published-bundle checks passed at 390px and 1440px with no page errors. The
  visible changelog is 0.13.1; business APIs were mocked. Published changelog suite:
  **12 passed**.
- Memory policy remains `active`, with one completed migration out of one. Before and
  after published-browser verification, counts remained: 174 states, 30 assessments,
  10 memory events, 2 final activity receipts and 157 UserProgress rows. Verification
  created no production exercise/history write.
- Runtime environment and database backup remain mode0600. Published verification
  evidence is under `/tmp/easyspeak-learning-release-20261111-200643`.

Physical-device audio/PWA behavior, a user-driven production Learn completion and
large-dataset performance remain outside this evidence; no synthetic production Learn
was submitted merely to demonstrate the fix.
