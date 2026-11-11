# Local verification — 2026-11-11

## Scope and result

Core only: additive models/schema startup, deterministic reducer, contexts/evidence/receipts, explicit migration and private projection; no business route/page/scheduler/award-query activation. All databases were disposable local fixtures. No production/SSH/provider calls, .env inspection/mounts, git staging/commit, task completion/archive, release version or native sync.

Initial implementation results (before the independent P1 finding; current follow-up evidence below supersedes these totals):

| Command / proof | Actual result |
| --- | --- |
| `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_memory_state.py' -v` | Ran 61 tests in 0.325s; OK (28 PG opt-in skipped); 33 actual SQLite/pure tests passed. |
| Isolated PG command below | Ran 28 tests in 3.165s; OK (1 skipped); 27 actual PG tests passed, only historical corrupt-FK fixture intentionally SQLite-only. |
| `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v` | Ran 407 tests in 47.198s; OK (28 PG opt-in skipped); 379 passed. Earlier full run before final additions: 391 tests in 47.005s, OK (20 skipped). |
| `(cd web && npm run lint)` | Passed (oxlint exit0). |
| `(cd web && ./node_modules/.bin/tsc -b --pretty false)` | Passed, no diagnostics. No build/deploy/native sync. |
| `backend/.venv/bin/python -m compileall -q backend/app/models/memory.py backend/app/utils/memory.py backend/app/utils/memory_migration.py backend/app/utils/memory_schema.py backend/scripts/migrate_memory.py backend/tests/test_memory_state.py` | Passed on host Python3.9.6. |
| `git diff --check` | Passed. |
| `git diff --cached --quiet` | Exit0; no staged changes. |
| Disposable SQLite migration CLI | Dry-run created ZERO memory tables; apply + later-date rerun retained checkpoint2026-11-11, retained mastered due2026-11-01, fallback2026-11-12, version1, no policy row; final reconciliation eligible1/preserved1/losses0/would_seed0/skipped2. |

There is no configured backend ruff/mypy executable in the host venv; no tooling/dependency configuration was added. Backend validation used actual unittest and Python compilation; existing frontend lint/typecheck were also run.

## P1 freeze-fence correction — current evidence (2026-11-11)

Independent inspection `/tmp/easyspeak-memory-state-review.md` blocked the initial delivery: policy admission was an unlocked cached read, so a freeze could commit before an admitted writer. Corrected locally; independent re-check is STILL REQUIRED and the final checklist gate remains unchecked. No adapters started and no activation/task completion/commit occurred.

### Exact boundary and implementation

- All new assessment/open, unsealed outcome and activity-part admissions acquire the SAME user lock first, then read fresh policy with `populate_existing().with_for_update(read=True)` (PostgreSQL `FOR SHARE`), held until caller commit/rollback. Existing assessment reopening also requires admission. No helper commits.
- SQLite ignores `FOR SHARE`; admission first executes a no-op `UPDATE memory_policy SET mode=mode WHERE id=1`, establishing its transaction-held database write reservation BEFORE reading policy or writing memory rows.
- Freeze uses an exclusive `FOR UPDATE` policy fence and never user locks. Conflict-safe singleton insertion handles absent-policy concurrent first freezes. Run freeze in a dedicated transaction; NEVER acquire user locks after its policy lock.
- Helper return means flush only. ONLY successful caller COMMIT establishes a drained freeze: every previously admitted writer has committed or rolled back, including its attached histories/awards. A timeout/exception/rollback establishes no freeze. Preserve all state/history and never resume the old scheduler.
- Exact sealed outcome retries/references and identical claimed activity parts are read-only and remain permitted; duplicate claim False must not append history. New contexts/unsealed outcomes/new parts reject. Changed sealed payloads still conflict. Caller must roll back all attached writes on rejection.

### New executable interleavings

`MemoryPostgresTests` observes real `pg_stat_activity.wait_event_type = 'Lock'`, not merely a sleep or SQLite simulation:

1. `test_freeze_drains_assessment_writer_commit_and_rollback`
2. `test_freeze_drains_outcome_writer_commit_and_rollback`
3. `test_freeze_drains_activity_writer_commit_and_rollback`
   Each admits the writer and flushes its own memory changes plus QuizRecord/permanent award; freezer must block at the policy fence until writer COMMIT or ROLLBACK. Commit retains the complete attached transaction; rollback restores baseline. Subsequent new admission rejects.
4. `test_freeze_first_rejects_all_waiting_paths_without_partial_history`: all three paths wait behind an uncommitted freeze, then observe frozen and roll back attached records/awards; no partial state/context/item/final receipt/history remains.
5. `test_preloaded_active_policy_cannot_bypass_committed_freeze_any_path`: hold a cached active policy in each Session across another Session's committed freeze; every path refreshes to frozen and rejects without writing.
6. `test_absent_policy_denies_all_paths_and_concurrent_first_freezes`: every path rejects absent policy; two first freezes serialize safely whether the first commits OR rolls back, yielding exactly one frozen singleton.
7. Expanded common `test_freeze_preserves_receipts_denies_new_writes` verifies exact outcome replay/reference/claimed retry AFTER committed freeze, payload conflicts, denied reopen/unsealed outcome/new claim, and unchanged row counts.
8. Separate `MemorySQLiteFenceTests.test_sqlite_admission_fence_precedes_any_assessment_write` uses a unique temporary file DB, pauses immediately after admission but before assessment writes, and verifies freeze waits for the admission reservation. TemporaryDirectory cleans its file; it is not PostgreSQL proof.

### Final commands/results

| Exact command | Actual result |
| --- | --- |
| `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p test_memory_state.py -v` | 68 tests in0.712s; OK(skipped=34);34 actual SQLite/pure passes. |
| PG exec command below | 34 tests in3.921s; OK(skipped=1);33 actual PG passes; corrupt historical FK fixture remains SQLite-only. |
| `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v` | Final:414 tests in47.497s; OK(skipped=34);380 passes. |
| `(cd web && npm run lint)` | oxlint passed, exit0. |
| `(cd web && ./node_modules/.bin/tsc -b --pretty false)` | Passed, no diagnostics. |
| `backend/.venv/bin/python -m compileall -q backend/app/utils/memory.py backend/tests/test_memory_state.py` | Passed. |
| `git diff --check` / `git diff --cached --quiet` | Passed; no staged files. |

Two earlier full-suite attempts on final source failed in unrelated concurrent SQLite fixtures, retained rather than hidden:
-414 tests in47.753s, one error `tests.test_admin_content_ai.AdminContentAiTest.test_same_day_job_is_deduplicated_while_running`: `sqlite3.DatabaseError: database disk image is malformed` (in-memory StaticPool shared connection); log `/tmp/easyspeak-memory-freeze-backend-initial-failure.log`.
-414 tests in47.279s, one error `tests.test_user_exceptions.UserExceptionsTest.test_browser_batch_is_fixed_code_private_and_idempotent`: `sqlite3.OperationalError: cannot rollback - no transaction is active`; log `/tmp/easyspeak-memory-freeze-backend-second-failure.log`.
Both had34 PG skips. The next exact full command passed all380 non-opt-in tests. No unrelated source/test changes were made; these observations remain a test-suite stability limitation, not a claim to have fixed the underlying fixture races.

### Actual approved disposable PostgreSQL rerun

Same local endpoint/server29.5.3, PostgreSQL16.15 image ID and official Python3.11.18 image as the initial approved run. No pulls/global installs/requirements edits. Python tag-name inspect again returned `Error response from daemon: No such image: python:3.11-slim`; immutable digest inspect succeeded, so ran the already-local image ID. Declared dependencies installed only inside disposable Python container; SQLAlchemy2.0.35, psycopg2-binary2.9.10. PG `SELECT version()` again returned `PostgreSQL 16.15 on aarch64-unknown-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit`.

Exact executed setup/test/cleanup (temporary fixture credentials only):

```bash
D='/usr/local/bin/docker --host unix:///Users/zhang/.docker/run/docker.sock'
$D version --format '{{.Server.Version}}'
$D inspect --type=image 44c4ee9810ef --format '{{.Id}}'
$D inspect --type=image python@sha256:07d4824036af339fa1b6ef769cc99d9c10a141769538b52b3b597c84f7a7b535 --format '{{.Id}}'
$D run --pull=never --name easyspeak-memory-freeze-f1143922 --rm -d \
  -e POSTGRES_USER=memory_test -e POSTGRES_PASSWORD=disposable_memory_test \
  -e POSTGRES_DB=easyspeak_memory_f1143922 --tmpfs /var/lib/postgresql/data 44c4ee9810ef
$D run --pull=never --name easyspeak-memory-python-f1143922 --rm -d --workdir /work \
  --mount type=bind,src="$PWD/backend/app",dst=/work/app,readonly \
  --mount type=bind,src="$PWD/backend/tests",dst=/work/tests,readonly \
  --mount type=bind,src="$PWD/backend/requirements.txt",dst=/work/requirements.txt,readonly \
  --mount type=bind,src="$PWD/backend/scripts",dst=/work/scripts,readonly \
  --tmpfs /tmp -e PYTHONDONTWRITEBYTECODE=1 07d4824036af sleep 3600
$D exec easyspeak-memory-python-f1143922 python -m pip install -r /work/requirements.txt \
  > /tmp/easyspeak-memory-freeze-container-deps.log 2>&1
$D network create --internal easyspeak-memory-net-f1143922
$D network disconnect bridge easyspeak-memory-python-f1143922
$D network connect easyspeak-memory-net-f1143922 easyspeak-memory-python-f1143922
$D network disconnect bridge easyspeak-memory-freeze-f1143922
$D network connect easyspeak-memory-net-f1143922 easyspeak-memory-freeze-f1143922
$D exec easyspeak-memory-freeze-f1143922 pg_isready -U memory_test -d easyspeak_memory_f1143922
$D exec easyspeak-memory-freeze-f1143922 psql -U memory_test -d easyspeak_memory_f1143922 -Atc 'SELECT version();'
$D exec -e MEMORY_TEST_PRIVATE_DOCKER_HOST=easyspeak-memory-freeze-f1143922 \
  -e MEMORY_TEST_POSTGRES_URL=postgresql://memory_test:disposable_memory_test@easyspeak-memory-freeze-f1143922/easyspeak_memory_f1143922 \
  easyspeak-memory-python-f1143922 python -m unittest tests.test_memory_state.MemoryPostgresTests -v \
  > /tmp/easyspeak-memory-freeze-postgres.log 2>&1
$D exec easyspeak-memory-python-f1143922 python -c \
  'import sys,sqlalchemy,psycopg2; print("Python",sys.version.split()[0],"SQLAlchemy",sqlalchemy.__version__,"psycopg2",psycopg2.__version__)'
$D inspect --format '{{.Name}} networks={{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}} mounts={{range .Mounts}}{{.Destination}}:rw={{.RW}} {{end}}' \
  easyspeak-memory-python-f1143922 easyspeak-memory-freeze-f1143922
$D network inspect easyspeak-memory-net-f1143922 --format 'internal={{.Internal}}'
$D stop easyspeak-memory-python-f1143922 easyspeak-memory-freeze-f1143922
$D network rm easyspeak-memory-net-f1143922
$D ps -a --filter name=easyspeak-memory-python-f1143922 --filter name=easyspeak-memory-freeze-f1143922 --format '{{.Names}}'
$D network ls --filter name=easyspeak-memory-net-f1143922 --format '{{.Name}}'
```

Verified before cleanup: BOTH containers connected ONLY to the unique internal network (`internal=true`); Python mounts ONLY /work/app, /work/tests, /work/requirements.txt and /work/scripts, ALL `rw=false`; PG no mounts/volumes and tmpfs data. No backend/.env/secrets/socket/repo mounts, no host port publication. Both --rm containers and network verified absent after cleanup, tmpfs data gone. No existing/shared containers/volumes touched. Existing ordinary image cache retained.

Current logs retained: `/tmp/easyspeak-memory-freeze-sqlite.log`, `/tmp/easyspeak-memory-freeze-postgres.log`, `/tmp/easyspeak-memory-freeze-backend.log`, both full failure logs above, `/tmp/easyspeak-memory-freeze-lint.log`, `/tmp/easyspeak-memory-freeze-types.log`, `/tmp/easyspeak-memory-freeze-container-deps.log`. Authoritative follow-up report: `/tmp/easyspeak-memory-state-implementation.e024e0c2.f1143922.md`.

## PostgreSQL infrastructure and approved dependency fallback

Verified only local endpoint `unix:///Users/zhang/.docker/run/docker.sock`, Docker server29.5.3. Existing PostgreSQL image listed as postgres:16-alpine; tag-name inspect returned `Error response from daemon: No such image: postgres:16-alpine`, but immutable local image ID inspection succeeded. Used existing image ID, no PG image pull:

- Image SHA256 `44c4ee9810eff91f7eab4d822642e01115b1a9eccce4bcbdde7604752d68eac6`.
- Actual `SELECT version()`: `PostgreSQL 16.15 on aarch64-unknown-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit`.
- Container `easyspeak-memory-e024e0c2`, DB `easyspeak_memory_e024e0c2`, temporary test user/password only; tmpfs database, no volumes, initial port127.0.0.1:57605.

Host test first failed `ModuleNotFoundError: No module named 'psycopg2'`. Supervisor approved installing only the already-declared dependency. Exact attempt:

```bash
backend/.venv/bin/python -m pip install psycopg2-binary==2.9.10
```

It downloaded the source tarball on arm64 Python3.9.6, then failed safely: `Error: pg_config executable not found.` / `ERROR: Failed to build 'psycopg2-binary' when getting requirements to build wheel`. No global/system PG tools, requirements changes or unrelated upgrades were made. The supervisor explicitly approved a disposable Python Docker test container instead; this was test execution, not another agent/model/provider/account. No system-environment expansion was attempted.

Official image `python:3.11-slim` was pulled after explicit approval (not previously local), digest `sha256:07d4824036af339fa1b6ef769cc99d9c10a141769538b52b3b597c84f7a7b535`. Actual Python3.11.18, SQLAlchemy2.0.35, psycopg2-binary2.9.10. Only backend/app, backend/tests, backend/scripts and requirements.txt were bind-mounted read-only individually, NOT the whole repo/backend, so no backend/.env or secret mounts existed. No Docker socket mounted inside. Container writable layer/`/tmp` were disposable. Requirements installed only inside that container. First install command timed out at120s without completing; reran with600s timeout and succeeded using the same approved path.

## Exact Docker commands

All commands used `/usr/local/bin/docker --host unix:///Users/zhang/.docker/run/docker.sock` (abbreviated as `$D` below solely to make this reproducible block readable).

```bash
D='/usr/local/bin/docker --host unix:///Users/zhang/.docker/run/docker.sock'
$D version --format '{{.Server.Version}}'
$D inspect --type=image 44c4ee9810ef --format '{{.Id}}'
$D run --pull=never --name easyspeak-memory-e024e0c2 --rm -d \
  -e POSTGRES_USER=memory_test -e POSTGRES_PASSWORD=disposable_memory_test \
  -e POSTGRES_DB=easyspeak_memory_e024e0c2 -p 127.0.0.1::5432 \
  --tmpfs /var/lib/postgresql/data 44c4ee9810ef
$D port easyspeak-memory-e024e0c2 5432
$D exec easyspeak-memory-e024e0c2 pg_isready -U memory_test -d easyspeak_memory_e024e0c2
$D exec easyspeak-memory-e024e0c2 psql -U memory_test -d easyspeak_memory_e024e0c2 -Atc 'SELECT version();'
$D pull python:3.11-slim
$D network create --internal easyspeak-memory-net-e024e0c2
$D network connect easyspeak-memory-net-e024e0c2 easyspeak-memory-e024e0c2
$D run --pull=never --name easyspeak-memory-python-e024e0c2 --rm -d --workdir /work \
  --mount type=bind,src="$PWD/backend/app",dst=/work/app,readonly \
  --mount type=bind,src="$PWD/backend/tests",dst=/work/tests,readonly \
  --mount type=bind,src="$PWD/backend/requirements.txt",dst=/work/requirements.txt,readonly \
  --mount type=bind,src="$PWD/backend/scripts",dst=/work/scripts,readonly \
  --tmpfs /tmp -e PYTHONDONTWRITEBYTECODE=1 python:3.11-slim sleep 3600
$D exec easyspeak-memory-python-e024e0c2 python -m pip install -r /work/requirements.txt
$D network disconnect bridge easyspeak-memory-python-e024e0c2
$D network connect easyspeak-memory-net-e024e0c2 easyspeak-memory-python-e024e0c2
$D network disconnect bridge easyspeak-memory-e024e0c2
$D exec -e MEMORY_TEST_PRIVATE_DOCKER_HOST=easyspeak-memory-e024e0c2 \
  -e MEMORY_TEST_POSTGRES_URL=postgresql://memory_test:disposable_memory_test@easyspeak-memory-e024e0c2/easyspeak_memory_e024e0c2 \
  easyspeak-memory-python-e024e0c2 python -m unittest tests.test_memory_state.MemoryPostgresTests -v
$D exec easyspeak-memory-python-e024e0c2 python -c \
  'import sys,sqlalchemy,psycopg2; print("Python",sys.version.split()[0],"SQLAlchemy",sqlalchemy.__version__,"psycopg2",psycopg2.__version__)'
```

No remote context, existing user volume or shared database was used. Python's network was disconnected from bridge after installing declared packages; tests ran only on the private internal network. The first PG run with private hostname correctly failed the original localhost-only test guard; added explicit matching `MEMORY_TEST_PRIVATE_DOCKER_HOST` opt-in restricted to unique `easyspeak-memory-*` hosts. This does not relax application/migration CLI production guards.

## Actual concurrency/rollback assertions

`MemoryPostgresTests` uses distinct SQLAlchemy sessions and real concurrent Python threads, no SQLite lock simulation:

- `test_concurrency_pass_then_failure`: first due pass transaction holds User row lock; second failure begins and must remain blocked for0.2s until release/commit. Final step0, pending true, tomorrow due; checked today persists, passed today absent.
- `test_concurrency_failure_then_stale_positive`: reversed order has same final classification; stale positive never clears failure.
- `test_concurrency_first_write_uniqueness`: two distinct contexts with no state race; User lock serializes, exactly one MemoryState (step0/version1) and two item receipts.
- `test_concurrency_same_receipt_replay_is_exactly_once`: same failure receipt races; exactly one state/version1/event, no second reset.
- `test_concurrent_additive_schema_first_creation`: drops ONLY memory tables in this disposable fixture then concurrently ensures schema; advisory lock permits both initializers without duplicate DDL failure.
- `test_activity_final_receipt_and_rollback_are_atomic`: flushes state, context, item receipt, final activity receipt, QuizRecord and permanent award in one caller transaction, then rolls back; every corresponding row count is zero. Helpers do not commit.
- Additional PG cases exercise original accepted result vs current version, next-day replay, immutable conflicts, hidden/future/user/type isolation, migration date/mastery preservation/restart and frozen policy.

## CLI fixture commands and observations

Created disposable legacy-only DB `/tmp/easyspeak_memory_e024e0c2.db` via temporary local Python fixture, refusing preexisting path. Fixture:1 user, visible content,2 word IDs, old mastery5 due naive UTC2026-10-31T16:00:00, old mastery2 with null date. Base metadata created only legacy tables, not memory tables. No source data outside this fixture was read.

```bash
PYTHONPATH=backend DATABASE_URL=sqlite:////tmp/easyspeak_memory_e024e0c2.db \
  backend/.venv/bin/python /tmp/easyspeak-memory-cli-fixture.e024e0c2.py
backend/.venv/bin/python backend/scripts/migrate_memory.py \
  --database-url sqlite:////tmp/easyspeak_memory_e024e0c2.db --checkpoint-date 2026-11-11
# sqlite_master memory table count after read-only dry-run:0
backend/.venv/bin/python backend/scripts/migrate_memory.py \
  --database-url sqlite:////tmp/easyspeak_memory_e024e0c2.db --checkpoint-date 2026-11-11 \
  --apply --legacy-writers-stopped
backend/.venv/bin/python backend/scripts/migrate_memory.py \
  --database-url sqlite:////tmp/easyspeak_memory_e024e0c2.db --checkpoint-date 2026-12-11 \
  --apply --legacy-writers-stopped
```

Final direct disposable sqlite3 checks: checkpoint `[('2026-11-11',1)]`; states `[('word',1,4,'2026-11-01',1),('word',2,0,'2026-11-12',1)]`; policy row count0. Five aggregate reports emitted (dry-run, apply's dry-run+applied, rerun's dry-run+applied). Last report: eligible distinct mastered1, preserved1, mastered losses0, would_seed0, skipped_existing2. All legacy sources preserved. Temporary fixture script/database were removed after observation.

## Cleanup completed

```bash
$D stop easyspeak-memory-python-e024e0c2 easyspeak-memory-e024e0c2
$D network rm easyspeak-memory-net-e024e0c2
rm -f /tmp/easyspeak_memory_e024e0c2.db /tmp/easyspeak-memory-cli-fixture.e024e0c2.py
$D ps -a --filter name=easyspeak-memory-e024e0c2 --filter name=easyspeak-memory-python-e024e0c2 --format '{{.Names}}'
$D network ls --filter name=easyspeak-memory-net-e024e0c2 --format '{{.Name}}'
test ! -e /tmp/easyspeak_memory_e024e0c2.db
```

Both `--rm` containers and the private network are absent; tmpfs PG data removed; no user/shared volumes touched. Official Python image remains as ordinary local Docker cache; no shared image deletion/pruning was attempted. Evidence logs intentionally retained in /tmp, not staged:

- `/tmp/easyspeak-memory-core-sqlite.log`
- `/tmp/easyspeak-memory-core-postgres.log`
- `/tmp/easyspeak-memory-full-backend.log`
- `/tmp/easyspeak-memory-lint.log`
- `/tmp/easyspeak-memory-types.log`
- `/tmp/easyspeak-memory-cli.log`
- `/tmp/easyspeak-memory-driver-install.log`
- `/tmp/easyspeak-memory-python-pull.log`
- `/tmp/easyspeak-memory-container-deps.log`

## Remaining gates/limitations

Independent reviewer acceptance is pending; task stays in_progress. Adapters, public queues/counts, client persistence/evidence/compatibility and all legacy mastery consumers remain intentionally unchanged for subsequent children. Core has no activation/production migration or release commands. Migration CLI assumes one operator and verified quiescent legacy writers; its confirmation flag is not an online traffic fence. Host psycopg2 remains unavailable, but actual isolated PG proof completed using the explicitly approved container path. No production-shaped real data was inspected or claimed validated.
