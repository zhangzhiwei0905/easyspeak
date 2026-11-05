# Stitch Connection Verification

Date: 2026-11-04, Asia/Shanghai.

## Evidence

- User reports connection is configured.
- Private local MCP config contains enabled `stitch`, the
  `stitch.googleapis.com` endpoint, the `X-Goog-Api-Key` header name,
  and a 300-second tool timeout. No credential value is captured here.
- Native chat tool discovery with `stitch` and `list_projects` returns no tools.
- A direct authenticated JSON-RPC `tools/list` request returns HTTP 200 and
  advertises 16 tools, including generation, project retrieval, design-system
  creation, and screen editing.
- An authenticated `tools/call` for `list_projects` succeeds and returns an
  accessible project named `English Learning UI Optimization`, whose visual
  direction differs from the supplied Playful Geometric reference.

## Outcome

Server access and credentials work. Do not ask the user to configure the key
again. Direct MCP-over-HTTP is available even though the current chat's native
tool catalog has not surfaced the server.

Only read-only requests were performed. No design project or system was
created or edited, no generation was started, and no credential was printed.

## Next Gate

Present the proposed EasySpeak Playful Geometric system, palette, typography,
and shapes for explicit confirmation before uploading. Preserve the existing
Stitch project; use a separate demo project for this exploration.
