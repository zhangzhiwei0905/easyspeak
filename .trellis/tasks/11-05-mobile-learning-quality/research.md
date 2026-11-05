# Findings

## IME Search

The vocabulary input previously read `q` directly from router search parameters
and navigated on every input event. Local controlled text and a composition
guard isolate the input method's intermediate text from asynchronous navigation.
Global search has a separate Enter-during-composition guard.

An early synthetic test did not bubble `CompositionEvent`, so it failed to
exercise React's handlers. Explicit bubbling fixes the test contract. Do not
claim this replaces physical OS input-method verification.

## Dictionary Popup

Visibility-only tests missed an input interception problem: animated phrase
cards could place clickable English text above popup controls. Full
favorite-save coverage reproduced it. `DictPopup` now renders via a body portal,
and mobile coverage taps the favorite button as well as opening/closing it.

## Image API

See `docs/elevenlabs-theme-images.md` for the official sources, supported
asynchronous protocol and account check. Earlier endpoint/model assumptions
were removed. The actual account check returned 402 `paid_plan_required`.
No paid image-generation call was made, and no asset was fabricated to fill
the missing category manifest.

## Working Tree

Another local task committed the broader work as `d203f60` during this session.
Do not reset that commit or include unrelated test-generated screenshot churn
in the remaining popup/spec/documentation fix.
