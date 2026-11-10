# 用户资料与安全删除设计

## API Contract

`GET /admin/users` keeps the current aggregate fields and adds:

```ts
interface AdminUser {
  user_id: string        // internal openid, admin-only delete target
  openid: string         // existing masked display identifier
  phone: string | null   // full SMS phone for SMS accounts
  account_type: 'sms' | 'web' | 'wechat' | 'other'
  account_label: string  // masked non-SMS identifier
  balance_seconds: number
  // existing activity fields...
}
```

`DELETE /admin/users/{user_id}` is protected by `verify_admin`.

Success:

```json
{
  "status": "ok",
  "user_id": "sms:18162628678",
  "deleted_rows": 14
}
```

Unknown target returns 404. A live conversation/start attempt returns 409 with a message explaining that the user must end the session first.

## Aggregation

- Parse `sms:{phone}` into `account_type="sms"` and `phone`.
- Treat `web:*` as web, `dev_*` or non-SMS WeChat-like IDs as WeChat, and anything else as other.
- Keep `openid` masked through the existing `mask_openid` helper.
- Query `UserQuota` once with the same `in_` pattern as other aggregate maps.
- Missing quota means `balance_seconds=0`.

## Deletion Transaction

Use one SQLAlchemy transaction:

1. Fetch target user with `with_for_update()`.
2. Load quota and recover/check active conversation state.
3. Reject if a live claim or recent pending start attempt exists.
4. Clear `RedeemCode.used_by` for rows owned by the user; preserve `used_at`.
5. Bulk-delete user-owned rows from:
   `conversation_start_attempts`, `conversation_sessions`, `quota_transactions`,
   `user_quota`, `favorites`, `review_logs`, `quiz_records`, `learn_sessions`,
   `user_achievements`, `user_progress`.
6. Delete the `users` row.
7. Commit once; rollback on exception.

Active-session checks cover:

- unexpired `UserQuota.active_session_id`;
- unexpired relay transport claim;
- unconsumed Qwen ticket still within its expiry;
- an uncancelled start attempt without a session created within the last 60 seconds.

## Frontend

- `UsersPanel` adds “手机号/账号”, “AI 语音余额”, and “操作” columns.
- `balance_seconds` uses `durationText`; zero remains a real value rather than an em dash.
- SMS phone is selectable/copyable text; non-SMS accounts use `account_label`.
- Delete action opens `Confirm` with the displayed account and a clear permanent-delete warning.
- On success, refresh the list. On 409, keep the row and show the backend message.

## Error Matrix

| Condition | Status | UI |
| --- | --- | --- |
| Missing/invalid admin key | 403 | Existing admin key handling |
| User absent | 404 | Toast and refresh |
| Live conversation | 409 | Toast, keep row |
| Transaction failure | 500 | Toast, keep row |
| Delete success | 200 | Toast and refresh |

## Tests

- Backend: SMS phone parsing, non-SMS labels, zero/nonzero balance, all related rows deleted, used redeem row retained, live session/start fence rejected, admin key required.
- Frontend: full phone visible, voice balance shown, confirmation cancel/confirm, DELETE URL encoded correctly, success refresh, 409 feedback.
