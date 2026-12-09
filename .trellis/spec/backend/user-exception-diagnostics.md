# User Exception Diagnostics

## 1. Scope / Trigger

Read before changing ordinary-user failure collection, browser exception
reporting, Qwen relay diagnostics, the admin "用户异常" view, or the retention
of `user_exception_logs`.

This is cross-layer infrastructure:

- HTTP failures and unhandled exceptions are classified by server middleware.
- Browser failures use a fixed-code allowlist and an authenticated batch API.
- Qwen relay failures use stable codes rather than exception messages.
- The admin API is read-only and protected by `X-API-Key`.
- Collection is fail-open; diagnostics must never change the original business
  result or add a synchronous database write to the request path.

Do not add admin audit events to this table. The current product has one
administrator and this timeline is only for ordinary-user failures.

## 2. Signatures

### Database

Table: `user_exception_logs`

Required columns:

```text
event_id VARCHAR(64) UNIQUE
occurred_at DATETIME
received_at DATETIME
user_id VARCHAR(64) NULL
authenticated BOOLEAN
account_type VARCHAR(16)
account_label VARCHAR(100)
phone VARCHAR(20) NULL
source VARCHAR(16)              -- server | browser
module VARCHAR(32)
kind VARCHAR(16)                -- system | business
severity VARCHAR(16)            -- error | warning | info
error_code VARCHAR(120)
reason VARCHAR(240)
request_id, session_id, method, route, status_code,
app_version, client_build, metadata_json
```

`user_id` is an identity snapshot and deliberately has no foreign key to
`users.openid`. Deleting a test user must not delete retained diagnostics.

### HTTP APIs

```http
POST /api/v1/user-exceptions/client
Authorization: Bearer <user JWT>
```

```json
{
  "events": [{
    "event_id": "uuid",
    "code": "browser.audio.playback_failed",
    "page": "/settings",
    "error_name": "NotAllowedError",
    "frames": [{"file": "/assets/index.js", "line": 12, "column": 4}],
    "details": {"stage": "tts_play", "audio_kind": "tts"}
  }]
}
```

The batch accepts at most 20 events. The endpoint returns
`202 {"accepted": n}`. The browser-generated UUID is the idempotency key.

```http
GET /api/v1/admin/user-exceptions
X-API-Key: <admin key>
```

Query fields: `days=1..30`, `kind=system|business|all`,
`severity`, `source`, `module`, `q`, `page`, `size=1..100`.
Defaults are `days=7`, `kind=system`, `page=1`, `size=20`, newest first.

```http
GET /api/v1/admin/user-exceptions/health
GET /api/v1/admin/user-exceptions/summary?days=7&kind=system
GET /api/v1/admin/user-exceptions/{event_id}
```

The literal `/health` and `/summary` routes must be declared before `/{event_id}`.

## 3. Contracts

### Collection

- Middleware records responses with status `>= 400`, excluding `/api/v1/admin`,
  `/api/v1/health`, and `/api/v1/user-exceptions/client`.
- `400/401/403/404/409/422` are `business/info`; `429` is
  `business/warning`; `5xx` and unhandled exceptions are `system/error`.
- `402` maps to `quota.exhausted`. Route-specific rules must be added to the
  central event catalog instead of hard-coding reasons in routers.
- Request paths are route templates or sanitized paths. Query strings,
  fragments, exception text, Pydantic input values, and upstream response
  bodies are never persisted.
- Successful authenticated requests set `request.state.identity` from the
  loaded user. SMS pre-auth failures may set only a masked pre-auth snapshot.

### Browser reporting

- Only codes present in `BROWSER_EVENTS` are accepted (including
  `browser.audio.device_muted`, `browser.learn.session_load_failed`,
  `browser.learn.report_save_failed`, and `browser.learn.draft_sync_failed`).
  Unknown codes or detail keys return `422`; `details` accepts at most 24
  whitelisted keys (`online`, `connection_type`, `device_muted`,
  `audio_ctx_state`, `visibility`, `native_platform`, `client_version`,
  `sfx_name`, `media_error_code`, `media_network_state`, `media_ready_state`,
  `error_hint`, `elapsed_ms`, `learn_type`, `content_id`, plus earlier context
  keys). A per-user budget exceeding 30 events/minute returns `429`, and that
  report-route failure is excluded from collection.
- The reporter uses a fixed-code union, same-code/page 60-second dedupe,
  page-error budget of 10/minute, bounded queue of 50 persisted in
  `localStorage` (`easyspeak_exception_queue_v1`) so offline failures enqueue
  and flush once online, 5-second batches of 20, up to 3 retry attempts on
  network/5xx failure (discarding 4xx batches), and `keepalive`.
- No token, `4xx`, network failure, or reporting API failure must never
  trigger another report.
- Browser payloads contain no `Error.message`, console text, query/hash,
  credential, ticket, audio, or transcript. Stack data keeps at most eight
  same-origin file paths with line/column.
- A server-reported relay error must not be reported again as a browser
  WebSocket failure.

### Persistence and health

- `enqueue_user_exception()` is O(1), bounded at 1,000 rows, and never raises
  into business code.
- An async writer drains up to 100 rows every 0.5 seconds. A failed batch is
  re-queued with exponential backoff capped at 30 seconds; a full queue drops
  rows and increments health counters.
- Health exposes `status`, `queued`, `dropped_count`, `failed_batches`,
  `persisted_count`, last success/error timestamps, and retained-window counts.
- Cleanup runs at startup and every six hours. All list, detail, health, and
  count queries also apply the 30-day cutoff so delayed cleanup cannot expose
  expired rows.

### Admin response

- SMS accounts expose the full phone only through the admin diagnostics API.
  SMS pre-auth snapshots remain masked and have `authenticated=false`,
  `user_id=null`, and `phone=null`.
- Non-SMS accounts retain the internal `user_id` for lookup/copy but must not
  persist browser-supplied identity fields.
- Metadata is recursively restricted by `sanitize_metadata()` and capped at
  4 KiB. Corrupt metadata reads as `{}` instead of returning `500`.
- The UI is read-only: no delete, read/unread, handling, or resolution state.

### Release surface

- `web/src/lib/changelog.ts` remains the only changelog source.
- Ordinary Settings displays only `LATEST_CHANGELOG.version`.
- The admin "系统设置" tab displays the complete `APP_CHANGELOG` through the
  shared `ChangelogList`.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Invalid or expired ordinary-user JWT | Report endpoint returns `401`; no nested report |
| Unknown browser event code | `422`; no row is written |
| Unsupported detail key | `422`; no row is written |
| Duplicate `event_id` | No duplicate row; request remains idempotent |
| More than 20 events in one batch | Pydantic rejects before enqueue |
| More than 30 events/minute/user | `429`; report route is excluded from middleware |
| Database unavailable during enqueue | Business response unchanged; health may degrade |
| Writer database failure | Batch requeued; `failed_batches` and `last_error_at` update |
| Queue full | New event dropped; `dropped_count` updates |
| Record older than 30 days | Invisible to list/detail/count; cleanup removes it |
| User deleted | Retained logs and identity snapshot remain until expiry |
| Corrupt `metadata_json` | Detail returns `metadata: {}` |
| Missing/wrong admin key | `422`/`403`; no diagnostics data returned |
| Health query fails | Admin list remains usable and shows a non-blocking warning |

## 5. Good / Base / Bad Cases

- Good: a Qwen output-overflow failure stores
  `qwen.relay.output_overload`, the app session ID, user snapshot, provider
  model/region, phase, and response count. It stores no frame, ticket, URL, or
  exception text.
- Good: a deleted SMS test user remains discoverable by full historical phone
  until the 30-day cutoff; their ID can still be copied from the detail view.
- Base: a browser microphone denial stores one fixed warning, deduped on the
  same page for 60 seconds.
- Base: an ordinary `404` is retained as `business/info`, so the default
  `system` view is not flooded by expected navigation and validation failures.
- Bad: logging `HTTPException.detail`, `str(exc)`, a raw upstream frame, or a
  full request body can persist OTPs, access codes, tickets, or transcript text.
- Bad: writing synchronously inside middleware can turn a database outage into
  a user-facing request failure.

## 6. Tests Required

- Backend middleware: request ID, route sanitization, expected business
  classification, unhandled `system` classification, and excluded routes.
- Backend persistence: idempotent batch insert, queue-full fail-open behavior,
  writer recovery/degradation health, and all query paths applying cutoff.
- Backend identity: full authenticated SMS phone, masked pre-auth phone,
  non-SMS snapshot, and retained logs after user deletion.
- Backend security: unknown codes/details rejected, metadata whitelist,
  secrets/frames/messages absent, and admin key required for list/detail/health.
- Qwen: initialization rejection, output overload, and malformed control each
  persist distinct stable codes with session/user/provider context but no raw
  upstream content.
- Playwright: default seven-day system view, filters, pagination, detail,
  degraded health, mobile no-overflow, ordinary Settings version-only, and full
  admin changelog.
- Browser reporter: fixed payload, same-page dedupe, batch limits, no token,
  offline/network/`401` no-recursion, and sanitized same-origin stack frames.

## 7. Wrong vs Correct

```python
# Wrong: an upstream message or user input becomes long-term diagnostic data.
reason = str(exc)
metadata = {"message": error.message, "details": item.details}
```

```python
# Correct: classify through the fixed catalog and whitelist metadata.
definition = qwen_definition(str(exc))
enqueue_user_exception(UserExceptionEvent(
    event_id=new_event_id(),
    occurred_at=datetime.utcnow(),
    identity=identity,
    source="server",
    definition=definition,
    session_id=sid,
    metadata=sanitize_metadata({
        "phase": phase,
        "provider": "qwen",
        "provider_model": provider_model,
        "provider_region": provider_region,
    }),
))
```

```tsx
// Wrong: ordinary users still receive the complete release history.
{APP_CHANGELOG.map(renderEntry)}
```

```tsx
// Correct: ordinary Settings shows the current version only.
<span className="changelog-current-version">
  v{LATEST_CHANGELOG.version}
</span>
```
