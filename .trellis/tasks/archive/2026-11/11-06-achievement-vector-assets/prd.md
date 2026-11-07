# Selected Achievement And App Icon Assets

## Goal

Replace the live website/PWA achievement artwork and branding with the user's
selected concept.png vector family.

## Requirements

- Preserve the original selected silhouettes and white sticker outlines.
- Cover all 17 existing awards with unchanged names and qualification thresholds.
- Use the concept App icon on sign-in, navigation and PWA metadata.
- Restrict changes to resources, their references and scoped verification.
- Preserve concurrent task changes. No backend, changelog, learning behavior,
  data, schema, infrastructure or service-worker semantics changes.
- Keep prior resource URLs available and prepare a reversible static release.

## Acceptance Criteria

- [x] Live versioned SVG and PNG URLs return 200 and match local hashes.
- [x] Branding and achievement images use new cache-busted addresses.
- [x] Every achievement target retains its existing tier and condition.
- [x] Mobile/desktop light/dark artwork loads without horizontal overflow.
- [x] API and Settings remain 0.3.6; no backend restart or user write occurs.
- [x] Deployed edits exclude the parallel backend task.

## Out Of Scope

Native binary installation/publication, new awards, unrelated business changes,
changelog/version updates and production user writes.
