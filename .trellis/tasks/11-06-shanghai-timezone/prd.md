# 上海时区展示与业务日期统一

## Goal

Deliver parent R8: consistent Shanghai time and business-day interpretation.

## Evidence

- `web/src/pages/Admin.tsx:1247` slices timestamp strings without timezone
  conversion; `:1004` formats automatic-generation time in the device timezone.
- `web/src/lib/format.ts:12` uses device-local today while `:17` uses Shanghai.
  `web/src/pages/Home.tsx:17` chooses its initial date from the local device.
- `backend/app/utils/autofill.py:60` and `:78`, and
  `backend/app/routers/admin.py:107`, derive dates from the server timezone.
- `backend/app/utils/activity.py:19` already interprets legacy naive values as
  UTC, and `backend/app/utils/spaced_repetition.py:9` uses Shanghai day ranges.
- `backend/app/routers/daily.py:134` counts exact-time due items while the
  review contract uses end-of-Shanghai-day cutoff.

## Requirements

- R8: Display event timestamps in Asia/Shanghai, including date and seconds
  for administrative records; preserve UTC instants in storage.
- Determine daily content, calendar defaults, automatic generation horizon,
  and activity dates using Shanghai, independent of device/server timezone.
- Serialize event timestamps with an explicit offset or Z. Interpret legacy
  naive UTC timestamps only according to their known field contract.
- Keep date-only content dates as date-only values, not UTC timestamp strings.
- Align Today due count with existing review-day semantics.

## Acceptance Criteria

- [x] Same event renders identically in UTC, Shanghai, and America/Los_Angeles
  browser timezone contexts, including a near-midnight instant.
- [x] Shanghai midnight changes the business day at 16:00 UTC, while existing
  09:00 Shanghai content release rules remain unchanged.
- [x] Admin timestamps show YYYY-MM-DD HH:mm:ss with Shanghai context.
- [x] Naive legacy timestamps, offset timestamps, nulls, and invalid input
  are handled consistently without double-offsetting.
- [x] Autofill/admin ranges do not change when the host timezone changes.
- [x] Today and Review due counts agree for the same seeded progress.

## Scope

No blanket +8-hour database rewrite or unverified historical data correction.
