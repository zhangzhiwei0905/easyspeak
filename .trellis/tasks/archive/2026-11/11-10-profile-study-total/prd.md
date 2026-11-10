# 增加个人累计学习统计

## Goal
Implement parent R7. Parent: `.trellis/tasks/11-10-learning-feedback-polish`.

## Requirement / acceptance
Add 累计学习 N 天 alongside 连续学习 and 已掌握 in Profile's stat group. Reuse total_study_days; preserve explicit zero active_streak_days and existing mastery/quiz data. Retain 累计答题 as fourth card instead of removing it. Four columns on wide views, two columns on narrow views with balanced layout; values, units, labels and descriptions must not overflow. Preserve loading/error/empty behavior. Avoid redundant cumulative-days subtitle where the stat now communicates the same information.

## Evidence / design
`web/src/pages/Profile.tsx:66` already displays cumulative days only in subtitle. `web/src/pages/Profile.tsx:83-99` renders three stats. `backend/app/schemas/user.py:50-62` exposes total_study_days. `backend/app/utils/activity.py:135-143` updates legacy learning/review days by Shanghai date (called at `backend/app/routers/learn.py:665` and `backend/app/routers/review.py:722`); do not reinterpret as all active days including quiz or add a new backend counter. Update Profile.tsx/Profile.css and any later experience.css overrides discovered by searching selectors. Reuse current icons, typography, appearance and focus tokens.

## Execution / validation
After parent plan approval and preceding children verification, start this lightweight task. Read before-dev specs, search stat selectors and profile tests, add the fourth stat and responsive grid, test zero/large/stale/error values. Run `cd web && npm run lint`, `cd web && npm run build`, `cd web && npm test -- tests/profile.spec.ts` plus parent integration widths. No backend changes, native sync, deploy or miniprogram changes. Revert this child independently on failure.

## R7 implementation results
- [x] Added 累计学习 using the existing `total_study_days`, alongside 连续学习 / 已掌握 / 累计答题; removed the duplicate cumulative-days header subtitle.
- [x] Preserved `active_streak_days ?? study_streak ?? 0`, mastery sum/breakdown, quiz total/accuracy, and existing loading/error/empty rendering. A quiz-only activity fixture retains zero cumulative study days.
- [x] Two equal columns below 768px, four at 768px and above. Shrinkable/wrapping values, nonshrinking units and wrapping descriptions contain large values without horizontal overflow.
- [x] Searched `Profile.css` and later `experience.css`: the latter only has unrelated `.profile-grid` rules (lines 413–414, 540), not current `.profile-hero*` overrides; no shared stylesheet edit needed.
- [x] Focused Profile regression: 26 passed, including 12 added width/appearance cases at 360/390/768/1024/1440/1920px in light/dark. Each added case covers zero, 2,147,483,647-sized counters (mastery sum 4,294,967,294), contained labels/values/units/descriptions, refresh loading hiding stale data, failed refresh, and empty recovery.
- [x] `cd web && npm run lint`: passed (rerun after final test edits).
- [x] `cd web && npm run build`: passed; existing non-blocking >500 kB chunk-size warning remains.
- [x] `EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-profile-integration-screenshots npm test -- tests/playful-style.spec.ts --grep 'application style fits'` (from `web/`): 12 passed, six widths in both appearances across the existing route matrix.
- [x] Screenshots stored outside tracked design references: `/tmp/easyspeak-profile-screenshots` and `/tmp/easyspeak-profile-integration-screenshots`. Visually inspected normal 360/768px and large light-360/dark-768 layouts. Large exact numbers wrap rather than truncate.
- [x] No provider calls, audio/generation/provenance changes, backend edits, native sync, deployment, staging or commits by this worker; existing answer/completion and Qwen work preserved.
- [ ] Independent review / parent acceptance (pending; not performed by implementation worker).

Evidence report: `/tmp/easyspeak-profile-implementation.md`. Command logs: `/tmp/easyspeak-profile-{lint,build,tests,integration}.log`.
