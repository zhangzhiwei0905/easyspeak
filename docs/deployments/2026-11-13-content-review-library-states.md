# v0.16.1 content review/library state release - 20261113-160521

Date: 2026-11-13 16:05:21 Asia/Shanghai

## Authorization and identity

The user explicitly authorized production deployment after the feature commit.
No Git push, task archive, historical content rewrite or unrelated learning
change was included.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.16.0 -> 0.16.1** (PATCH optimization).
- Feature commit: `3d29217` (`fix: simplify content review and library states`).
- Release preparation: `d07eb22` (`chore(release): prepare v0.16.1 content workspace`).
- Web release and changelog identity: `20261113-160521` /
  **2026-11-13 16:05:21 Asia/Shanghai**.
- API container started: `2026-11-13T08:08:25.488092042Z` =
  **2026-11-13 16:08:25.488092 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health both return
  `{"status":"ok","version":"0.16.1"}`.

## Shipped behavior

Content Review defaults to `status=active`, which includes both pending and
approved revisions. Exact lifecycle filters remain available. Approved lessons
therefore stay visible between approval and their scheduled release.

Content Library no longer displays or requests approval state. Search,
major-theme filtering, pagination and management remain. The single-day editor
retains approval state and release time, and legacy library API parameters stay
compatible for other callers.

## Guarded deployment

Used `deploy/release_content_workspace.py` around the reviewed versioned
feedback flow. The exact backend patch contained only `app/config.py` and
`app/routers/admin.py`; the staging audit rejected every other code or
environment change except `APP_VERSION`. In particular, dirty Learn/memory
files were not packed or activated.

Production sequence: **pack -> upload -> prepare/backup -> build ->
network-disabled candidate smoke -> idle-guarded backend activation -> 0.16.1
health verification -> full static verification -> atomic Web activation**.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-content-workspace-release-20261113-160521`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-160521`
- Previous backend/Web: `backend-20261113-153316` / `web-20261113-153316`
- Current backend/Web: `backend-20261113-160521` / `web-20261113-160521`
- Candidate image: `sha256:d057ae7a798927b94d617db48a28dbfd5038a04fa5d88a352c9230215ee1f212`
- Previous image: `sha256:ca85a1e5684b271b78aa447e7e6b7dd6dd45658b97642faa7ef1a27dfcd915ae`
- Rollback tag: `easyspeak-api:rollback-20261113-160521`
- Backend archive SHA256: `ba8db6fe3d64ac9df7fac2b8e2583b82c65a2ca6095d939180fd458c1807bcf2`
- Web archive SHA256: `98bf92563ae36d71055c5e7e87b83fd41dd64798eaa581b50d47eb837e6d5220`
- Web index SHA256: `b1c8c7162f07c0e1095525a6910c74a62fa1f598bfa76524c7d32009f63dbd6e`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-160521/database.dump`,
**341,859 bytes**, mode `0600`, SHA256
`e82eded45ab49366dc81b4b15e2878424902208a8eb27d1c3b4e5d5c6747717c`.
`pg_restore --list` passed during preparation. No database restore or schema
migration was performed.

If rollback is required, confirm this release remains active and all
admission/transport leases are idle, then run on the server:

```sh
python3 /tmp/easyspeak-content-workspace-release-20261113-160521/release_content_workspace.py rollback \
  --release 20261113-160521 \
  --folder /tmp/easyspeak-content-workspace-release-20261113-160521 \
  --root /home/zhangzhiwei/apps/easyspeak
```

The guarded rollback restores the previous backend/image/environment and Web
entry while retaining both asset generations. It refuses stale targets and does
not restore the database dump over newer user data.

## Verification and live evidence

- Pre-deploy live version: **0.16.0**; post-deploy live version: **0.16.1**.
  The new container is running the recorded candidate image and startup logs
  contain no traceback or application error.
- Pre-release backend suite: **485 run, 34 opt-in PostgreSQL tests skipped**;
  focused publication suite: **37 passed**. Release tooling: **89 passed**.
  Frontend lint/build passed; the existing large-chunk advisory remains.
- Local and published-bundle admin/review/changelog suites each passed
  **36/36**. Published tests used the real public static bundle with isolated
  browser API mocks; no production mutation or paid provider call was made.
- The candidate image passed network-disabled SQLite smoke for the active
  filter, exact-state compatibility and invalid-state rejection.
- All **97/97** live static resources matched the committed manifest. The
  public index references the new `index-CbVLLvdY.js` bundle.
- The real read-only `status=active` response contains **7** rows: **6 pending**
  and **1 approved**. The November 14 lesson **音乐演出** remains `approved`
  with `release_at=2026-11-14T01:00:00+00:00`, which is 09:00 Shanghai time.
- No content, review status, release time, learning record or database schema
  was changed by this deployment.
