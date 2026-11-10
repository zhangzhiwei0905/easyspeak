# 实施计划

1. Extend `AdminUserOut` and `GET /admin/users`.
   - Add `user_id`, `phone`, `account_type`, `account_label`, `balance_seconds`.
   - Add quota aggregation and SMS parsing helpers.
2. Add `DELETE /admin/users/{user_id}`.
   - Implement active-session guard.
   - Implement ordered bulk deletion and redeem-audit preservation.
3. Extend frontend types and `UsersPanel`.
   - Add columns, readable balance, safe label, delete confirmation.
4. Add tests.
   - Expand `backend/tests/test_admin_users.py`.
   - Expand `web/tests/admin.spec.ts`.
5. Validate.

```bash
cd backend && python -m unittest tests.test_admin_users
cd web && npm test -- tests/admin.spec.ts
cd web && npm run lint
cd web && npm run build
```

## Review Points

- Do not expose full phone through `GET /auth/me` or public routes.
- Verify reuse of `durationText` and `Confirm`.
- Verify the deletion order covers every `users.openid` foreign key.
- Verify `used_at` remains populated after the user is removed.
