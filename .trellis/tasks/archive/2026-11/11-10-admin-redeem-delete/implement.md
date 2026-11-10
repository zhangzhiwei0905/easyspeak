# 实施计划

1. Add delete reference helpers and `delete_ref` to list rows.
2. Add unused-only DELETE route with constant-time verification.
3. Extend frontend types and redeem table action handling.
4. Add confirmation and pagination refresh behavior.
5. Add backend and Playwright coverage.

```bash
cd backend && python -m unittest tests.test_quota
cd web && npm test -- tests/admin-redeem.spec.ts
cd web && npm run lint
cd web && npm run build
```

## Review Points

- Assert full code is absent from list response text.
- Do not expose the HMAC secret.
- Keep generation response unchanged.
- Do not allow deletion through a used row even if the request is crafted directly.
