# Technical Design

## Boundaries

- `backend/app/utils/image_gen.py` owns the ElevenLabs image request, response
  decoding, prompt construction, file naming, and category fallback lookup.
- `backend/app/utils/content_store.py` preserves the generated image reference
  for unchanged topics and invalidates it when the topic changes.
- `backend/app/models/daily.py` and `backend/app/schemas/daily.py` expose an
  optional `image_url`.
- `backend/app/routers/daily.py` serves persisted images through an API route.
- `web/src/lib/themeImage.ts` prefers `image_url` and retains current category
  fallback behavior.
- Search and dictionary changes remain frontend-only unless tests expose an API
  contract issue.

## Image Lifecycle

1. Daily content is generated/imported and committed.
2. A background image job requests one landscape image using the configured
   ElevenLabs image endpoint and low-cost model.
3. The Flows job is polled with bounded backoff. The completed signed output URL
   is downloaded without API credentials, restricted by host/type/size, and
   stored under a content-addressed filename.
4. A missing key, unsupported response, timeout, or write failure marks the
   image unavailable without rolling back content.
5. The client receives the generated URL when available, otherwise maps the
   category to a checked-in fallback image.

Category fallbacks are generated once into `web/public/images/fallbacks/`.
The generated manifest is empty until real images are available. They are
static assets and are never regenerated during a user request.

## Data Contract

`DailyContentOut.image_url` and `DailyContentListItem.image_url` are nullable.
A versioned API URL references the associated filename. A missing file returns
404, and `ThemeCover` falls back without breaking the page. Native builds
resolve API image paths against `API_BASE`.

## Provider Contract

Use `POST /v1/flows/image` then `GET /v1/flows/image/{id}`; each model accepts
only its own documented fields. The budget default is
`gemini-3.1-flash-lite-image`, 1K. Absolute lowest pricing is not verified:
public docs do not provide a full per-setting credit table and the project key
returns HTTP 402 `paid_plan_required`. Keep generation opt-in and never
automatically retry a paid POST. See `docs/elevenlabs-theme-images.md`.

## Other Changes

- Search inputs use composition state and defer URL updates while IME input is
  composing.
- Learning removes the page-level double-click dictionary listener.
- Expanded phrase explanation/example text is tokenized into accessible buttons
  that open the existing dictionary popup on tap.
- The popup uses a portal to `document.body`; in-card fixed positioning allowed
  later content to intercept its controls despite the popup's z-index.
- User-facing browser wording becomes platform-neutral.
- Conversation copy uses the existing transcript, while the operator prompt
  and ElevenLabs settings are documented in the conversation child task.

## Rollback

If image generation is unavailable, unset the image key or disable the feature.
Content generation and static fallbacks continue to work. Removing the
optional image column/route is not required for rollback because old records
remain nullable.

## External Verification Gap

The ElevenLabs API requires Pro+ with Flows permission. The read-only check
using the configured key returned 402, including from the new fallback CLI.
No generated samples or category images have been produced. Do not mark the
artwork deliverable complete until paid access and visual QA are possible.
