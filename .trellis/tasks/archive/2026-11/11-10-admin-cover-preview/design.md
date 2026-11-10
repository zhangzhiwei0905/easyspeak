# 封面加载与预览设计

## Non-Blocking Cache Snapshot

Add two image utility APIs:

- `cached_category_cover_info(category) -> (hit: bool, info | None)`
- `schedule_category_cache_warm(categories) -> None`

`schedule_category_cache_warm`:

- Deduplicates missing/expired categories.
- Uses a module-level background executor.
- Tracks in-flight categories to avoid duplicate warm work.
- Calls existing `warm_category_cache`, which retains the bounded concurrent probes and 10-minute TTL.

`GET /admin/covers`:

- Schedule warm work without waiting.
- Build category entries from cached snapshots only.
- Return a deterministic category URL for unknown/loading entries.
- Return `ready=true` for cached hits and `ready=false` for cached misses.
- Return `ready=null` and `status="loading"` when no fresh cache is available.
- Preserve versioned URLs for cached hits.

This is a deliberate specification change from “wait for warm” to
“stale-or-unknown immediately, revalidate in the background.” It preserves the
existing image endpoint's correctness while removing full-page latency.

## Response Contract

```ts
interface CoverCategory {
  key: string
  label: string
  ready: boolean | null
  status: 'ready' | 'missing' | 'loading'
  source: string | null
  url: string
}
```

- `ready=true`: cached asset exists; show versioned URL.
- `ready=false`: cached miss; show “未生成”.
- `ready=null`: probe pending; render deterministic URL and show “加载中” until image load/error.
- Daily `effective_url` uses the same category URL, so the daily list renders immediately.

## Frontend Image State

- Maintain failed-category state locally.
- On `<img onError>`, mark that category missing and replace the broken image with “未生成”.
- Do not block the panel while category probes run.
- `loading="lazy"` remains for below-the-fold assets.

## Preview Dialog

Replace `<a target="_blank">` with `<button type="button">`.

- Both category cards and daily rows call `openCoverPreview(src, alt, title)`.
- A portal dialog renders the full image with a bounded viewport size.
- Close via explicit X button, Escape, or backdrop click.
- Focus moves to the close button on open and returns to the triggering button on close.
- The underlying route and admin tab state never change.

## Tests

- Backend: cold cache returns quickly without invoking blocking warm; response is tri-state; cached hit retains versioned URL; background warm scheduling is deduplicated.
- Frontend: slow category requests do not prevent daily rows from rendering; clicking image opens dialog without navigation; Escape/close works; image error shows missing.
