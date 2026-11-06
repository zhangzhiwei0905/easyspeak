# Shanghai Time Design

Status: implementation authorized on 2026-11-06; implemented and locally verified.

Reuse existing Shanghai timezone and naive-UTC conventions. Introduce/reuse a
narrow timestamp serializer and business-date helper only after searching all
callers. Store UTC instants; convert at display/business-day boundaries.

Frontend timestamp formatting explicitly selects Asia/Shanghai, includes seconds
where required, and distinguishes invalid/missing values. Calendar date
arithmetic must not shift date-only values through UTC. Audit Home, Review,
Admin, achievements, and shared formatting rather than patching only one table.

Backend admin/autofill dates use Shanghai; event responses have explicit
timezone information. Preserve existing learning/review/achievement UTC queries
and the daily 09:00 release. Use the shared review cutoff for Today count.

This child supplies timestamp conventions consumed by AI generation records.
No storage migration should be needed for correct existing instants; any
suspected corrupted field requires separate evidence before modifying values.
