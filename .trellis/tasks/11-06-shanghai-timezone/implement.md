# Shanghai Time Execution

- [x] Review proposal; load frontend/backend and cross-layer specs.
- [x] Inventory all event serialization, display, date grouping, and day ranges.
- [x] Add frozen-clock tests around 15:59:59/16:00:00 UTC and 09:00 Shanghai.
- [x] Unify event formatting and explicit-offset serialization.
- [x] Correct Home/Review/Admin defaults and admin/autofill business dates.
- [x] Align Today due-count cutoff with Review; preserve date-only arithmetic.
- [x] Run isolated review/quiz, activity/achievement, admin-user, and autofill tests.
- [x] Run frontend tests with UTC/Shanghai/Los_Angeles timezone contexts.
- [x] Check lint/build and generation-record integration; update time contracts.

Do not change system timezone or mutate historical database values as a shortcut.
