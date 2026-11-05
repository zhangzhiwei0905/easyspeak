# Technical Design

## Boundaries

- `backend/app/utils/image_gen.py` owns the ElevenLabs image request, response
  decoding, prompt construction, file naming, and category fallback lookup.
- `backend/app/utils/content_store.py` stores the generated image reference
  without making content creation depend on the provider.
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
3. The response is decoded to an image file under the configured persistent
   image directory and associated with the day.
4. A missing key, unsupported response, timeout, or write failure marks the
   image unavailable without rolling back content.
5. The client receives the generated URL when available, otherwise maps the
   category to a checked-in fallback image.

Category fallbacks are generated once and checked into `web/public/images/`.
They are static assets and are never regenerated during a user request.

## Data Contract

`DailyContentOut.image_url` is nullable. A relative API URL is returned only
when the file exists. Old rows and old clients remain compatible.

## Provider Contract

The provider adapter sends a prompt, model, landscape aspect/size, and output
format. The endpoint, model, timeout, and key are environment-configurable so
the deployment can switch to the currently cheapest supported ElevenLabs image
model without a code change. Tests assert request shape and decode base64 or
binary responses through the adapter boundary.

## Other Changes

- Search inputs use composition state and defer URL updates while IME input is
  composing.
- Learning removes the page-level double-click dictionary listener.
- Expanded phrase explanation/example text is tokenized into accessible buttons
  that open the existing dictionary popup on tap.
- User-facing browser wording becomes platform-neutral.
- Conversation copy uses the existing transcript, while the operator prompt
  and ElevenLabs settings are documented in the conversation child task.

## Rollback

If image generation is unavailable, unset the image key or disable the feature.
Content generation and static fallbacks continue to work. Removing the
optional image column/route is not required for rollback because old records
remain nullable.
