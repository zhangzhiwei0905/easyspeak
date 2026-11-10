# 实施计划

## Execution Order

1. User management child
   - Extend the admin user response and aggregation tests.
   - Implement transactional deletion and active-session guard.
   - Implement complete phone, voice balance, and deletion UI.
   - Run focused backend and Playwright tests.

2. Redeem deletion child
   - Add opaque delete references to the list response.
   - Implement unused-only deletion with admin authentication.
   - Add confirmation and refresh behavior in the redeem panel.
   - Run backend quota/admin tests and Playwright redeem tests.

3. Cover preview child
   - Add cached snapshot and non-blocking warm scheduling in `image_gen`.
   - Return tri-state category readiness without waiting for probes.
   - Replace external links with an accessible in-page preview dialog.
   - Run image/admin backend tests and cover Playwright tests.

4. Parent integration
   - Update the theme-image spec from blocking warm to non-blocking warm.
   - Run combined admin regressions and production build.
   - Review the complete diff for unrelated changes.

## Task Gates

- Do not start a child until its `design.md` and `implement.md` exist.
- Do not archive a child until its focused tests pass.
- Do not archive the parent until all three children and combined checks pass.
- Do not deploy or archive the unrelated Qwen task.

## Validation Commands

Run from repository root unless noted:

```bash
cd backend && python -m unittest tests.test_admin_users tests.test_quota
cd backend && python -m unittest tests.test_admin_content_ai tests.test_image_gen
cd web && npm run lint
cd web && npm run build
cd web && npm test -- tests/admin.spec.ts tests/admin-redeem.spec.ts tests/admin-covers.spec.ts
```

After focused checks, run the applicable broader admin browser suite and backend tests covering conversation/quota relationships.

## Rollback Points

- User deletion backend: revert route and schema/frontend fields together.
- Redeem deletion backend: revert delete route; no stored data changes from the route itself.
- Cover loading: revert backend response shape and frontend readiness handling together.
- Preview dialog: isolated frontend change with no persistence.

## Pre-Finish Review

- Verify no full phone appears in public user-facing endpoints.
- Verify complete redeem codes never appear in list responses.
- Verify cover page still can generate, upload, and apply default covers.
- Verify deleted user-owned rows are gone and used redeem codes remain.
