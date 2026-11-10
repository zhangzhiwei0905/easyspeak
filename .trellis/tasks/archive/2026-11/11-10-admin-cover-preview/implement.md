# 实施计划

1. Add cached snapshot and background warm APIs in `image_gen.py`.
2. Modify `/admin/covers` to schedule warm and return tri-state categories.
3. Extend frontend cover types and readiness rendering.
4. Replace image links with buttons and add `CoverPreviewDialog`.
5. Update theme-image spec to document non-blocking warm behavior.
6. Add backend and Playwright coverage.

```bash
cd backend && python -m unittest tests.test_admin_content_ai tests.test_image_gen
cd web && npm test -- tests/admin-covers.spec.ts
cd web && npm run lint
cd web && npm run build
```

## Review Points

- No OSS HEAD may run before `/admin/covers` returns.
- Background threads must not start for cached categories.
- Preview must not use an anchor or call `navigate()`.
- Existing upload/generate/apply flows continue to refresh readiness.
