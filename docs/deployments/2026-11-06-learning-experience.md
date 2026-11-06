# Learning Experience Release 0.3.4

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.

## Scope

- Explicit Shanghai 09:00 unlock/check-in notice, automatic boundary refresh,
  and one immediate refresh when a pre-release response arrives after 09:00.
- Quiz targets, AI/cache distractors and submissions restricted to published
  content. Word grading selects the correct model despite overlapping IDs.
- Default light appearance and quieter dark surfaces/outlines.
- Fixed conversation header/actions, user and AI transcripts, contained
  automatic scrolling including font/viewport/content resize.
- One bordered phrase/word detail shell: title, meaning, explanation/usage,
  examples collapsed by default. Shared by lesson details and vocabulary.
- Settings changelog and backend version both `0.3.4`.

The user explicitly authorized deployment, commits and task archival.
The standalone demonstration remains development-only.

## Artifacts And Safety

Server root: `/home/zhangzhiwei/apps/easyspeak`.

- Combined release: `20261106-152605`.
- API: `releases/backend-20261106-152605`.
- Final frontend: `releases/web-20261106-154123`.
- The latter is a static-only follow-up for a slow-response unlock boundary
  discovered during live-bundle acceptance. It did not restart API or database.
- Previous v0.3.3 API/web: `releases/backend-20261106-115332` and
  `releases/web-20261106-115332`.
- Combined release upload/record: `releases/upload-learning-20261106-152605`
  and `releases/learning-20261106-152605/state.json`.
- Final web upload/state: `releases/upload-web-20261106-154123` and
  `releases/web-deployment-20261106-154123.json`.
- Private PostgreSQL dump: `releases/learning-20261106-152605/database.dump`,
  148321 bytes, mode 0600. Restore listing passed.
- Backup SHA256:
  `e7d9c48fe2844e0efc56610eb07d1df0d1a805c0500b5de8d0499e9328b38c36`.
- API image: `easyspeak-api:learning-20261106-152605`,
  `sha256:d2a1594a0bf020839ebc193380c84d4ba63261f3890553385aab8874338e48e1`.
- Guarded compatibility image: `easyspeak-api:learning-compat-20261106-152605`,
  `sha256:2f37bf7580463adfcff8d67f6539073f4d38847aad140596630011a137951b44`.
- Final public index SHA256:
  `b2cfbdbcdfab0773b21ef8a6b50ce7598007872db38280b9c36d348111114d33`.
- Final main JS: `/assets/index-DH5_K8cS.js`; CSS: `/assets/index-C8vs0pLk.css`.

The existing live backend was copied and patched through the established
17-file manifest. Exactly five files differed: config, daily router, quiz
router, daily schemas and distractors. Dependencies, Dockerfile, credentials
and server configuration were preserved. Only API was recreated for the
combined release; PostgreSQL was not restarted. Old hashed resources were
retained across both atomic frontend switches.

No lesson was generated, approved or rejected; no real voice call or paid
provider request was made for acceptance. No learning/favorite writes were
sent to production by browser verification.

## Verification

- Backend full suite: 206 passed on isolated SQLite.
- Release helper suite: 16 passed. Lint, build and whitespace checks passed.
- Frontend broad suite: 212 passed with one port-hardcoded demo-isolation test
  failure. That test was fixed to derive its allowed origin from `baseURL`;
  all 14 demo/changelog rechecks then passed. This was not an application
  regression.
- Slow-response unlock fix: three focused boundary tests passed locally.
- New and guarded rollback images passed tests on a private restored
  PostgreSQL clone on an internal network. Reports include preservation of
  counts/progress, publication/approval concurrency, exact release boundary,
  public quiz targets/options, word grading and today's availability schema.
- Before/after live read-only checks show 18 lessons, 180 phrases, 360 words,
  four users, 148 progress rows, 55 quiz records, 17 review logs, nine learning
  sessions, nine favorites and seven achievement records. Eleven lessons are
  public, one approved for November 7, six pending. Progress fingerprint was
  unchanged during the read-only checks.
- Initial public-bundle check validated 64 resources and visible Settings
  version/date/summary at 390/1440px. Its boundary test exposed the slow-response
  case, which was fixed in the static follow-up.
- Final public-bundle regression: 17 passed, including both release-boundary
  cases, appearance defaults/switching and phrase/word cards across all six
  widths in both themes. API fixtures and blocked service workers prevented
  production writes.
- Final static/browser acceptance revalidated all 64 resources against the
  latest manifest, API v0.3.4, invalid voice-token rejection, visible Settings
  version/date/full summary at 390/1440px and no page errors.
- Final evidence directories:
  `/private/tmp/easyspeak-release-20261106-152605/` and
  `/private/tmp/easyspeak-release-20261106-154123/`.

Physical microphone/playback, native safe areas and an installed PWA upgrade
remain device acceptance items; synthetic SDK tests do not establish them.

## Rollback

To undo only the final frontend follow-up while it is current:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261106-154123/release_web.py rollback --release 20261106-154123 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261106-154123 --root /home/zhangzhiwei/apps/easyspeak'
```

This retains API v0.3.4, database state and both generations of static resources.
Do not run the older combined rollback blindly after a later static release:
its concurrency guard deliberately rejects a different live frontend path.
Any full API rollback must coordinate the stored, PostgreSQL-tested
compatibility image and corresponding frontend state as a separate operation.
Never restore the dump for routine rollback because that discards newer activity.

## Working Tree

Design screenshot diffs from the earlier implementation incident are retained
uncommitted and are not part of the deployed artifact or source commit.
