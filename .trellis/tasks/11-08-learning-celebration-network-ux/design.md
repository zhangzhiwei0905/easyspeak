# Technical Design

## Boundaries

The change is frontend-only. It touches quiz generation presentation, the global
offline notice, and an opt-in variant of the shared achievement feedback
component. It does not alter API payloads, persistence, answer handling, or the
QuizResult page.

## Quiz Request Lifecycle

`QuizPlay` owns a monotonically increasing request generation ID and a retry
attempt counter. Each effect run captures its ID; success/error state is applied
only when that ID is still current. Cancellation and effect cleanup invalidate
the captured ID. Retry increments the attempt counter and starts a fresh request
without reloading or resetting any answered session because generation only
occurs before questions exist.

Loading elapsed time starts at zero and advances once per second only while the
current request is pending. Copy is limited to facts known locally: the scope has
been selected and the question response is pending. Cancel and error views offer
explicit retry and navigation back to the practice center.

## Offline Copy

`AppStatus` uses the existing `__MOBILE_BUILD__` compile-time flag. Native copy
mentions only local drafts and network-required course loading. Web copy may
mention static cache but must also state that course content needs connectivity.
No online listener triggers a request or save.

## Learning Ceremony

`AchievementCelebration` accepts `variant?: 'default' | 'ceremony'`, defaulting
to `default` for QuizResult and Review. LearnSession alone passes `ceremony`
after its existing `saved` gate.

The ceremony reuses the same feedback data, buttons, and dialog. CSS gives the
check-in mark a single pop, the first achievement a single bounce, and a small
fixed set of stars/paper pieces a single fade-out. The first award remains a real
button; additional awards use the existing list treatment. Tier stage text comes
from `achievementTier`. Reduced-motion CSS disables all entrances and hides
decorative particles while leaving content and controls visible.

## Compatibility and Rollback

No storage or server migration is required. Older responses without achievement
feedback continue to render nothing. Rolling back the frontend removes the new
presentation without affecting saved learning results or achievement records.
