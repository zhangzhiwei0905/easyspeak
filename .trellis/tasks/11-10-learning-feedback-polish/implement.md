# Integration plan

## Approval and execution
- [x] User approved final seven-item plan and implementation. Initial scope: Web/PWA/shared Capacitor; no legacy mini-program, Qwen changes, deployment/native sync or automatic commits. Later explicit release/commit/archive authorization supersedes only the initial deployment/commit exclusion; native sync, Git push and Qwen remain excluded.
- [x] Read applicable before-dev guides and phase details; curated implement/check manifests for all tasks. Project requires delegation; missing `trellis-implement` was reported, and user explicitly approved builtin worker/reviewer fallback. Writers ran sequentially; independent reviewers were read-only.
- [x] Start answer-feedback child and implement R2/R4/R6 with optional canonical meaning, guarded Enter/narration queue, redundant quiz count removal and schema/browser regressions.
- [x] Independently check answer-feedback child: PASS, no findings.
- [x] Start completion-feedback child and implement R1/R3/R5: equal wrapping award slots, centered Review check, versioned completion SFX gated by successful persistence.
- [x] Resolve paid generation blocker only with separate explicit authorizations. Attempt1 failed without recoverable diagnostic; attempt2 HTTP401; after user changed permissions attempt3 succeeded with exactly one POST. Preserve all records/raw bytes. No automatic retries or further paid calls.
- [x] Independently check R1/R5 and final R3: PASS, no findings. Audio review includes identity/cancellation, retries, history silence, bounded Quiz route handoff, assets/provenance/precache and tests.
- [x] Start profile child and implement R7 with existing total_study_days, retained other metrics and 2/4-column responsive stats tests.
- [x] Cross-child integration review: all seven implemented requirements accepted by independent review. Update frontend learning-feedback/web-experience specs for cross-layer meanings, keyboard ownership, completion audio/layout and Profile metrics.
- [x] Parent-owned final quality gate: lint/build, 145 browser regressions, 346 backend tests and six offline generator safety tests pass. See verification.md.

## Validation
- `cd web && npm run lint`: pass.
- `cd web && npm run build`: pass, 92 precache entries. Existing chunk-size warning is non-blocking.
- `cd web && EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-parent-final-screenshots npm test -- tests/completion-polish.spec.ts tests/achievement-feedback.spec.ts tests/ultimate-achievement.spec.ts tests/achievements.spec.ts tests/achievement-tiers.spec.ts tests/answer-audio-assets.spec.ts tests/learning-quality.spec.ts tests/answer-feedback-consistency.spec.ts tests/profile.spec.ts tests/completion-audio.spec.ts`: 145 passed (4.8m).
- `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v`: 346 passed (47.403s) in the parent final run.
- `python3 -m unittest discover -s design/achievement-redesign -p test_generate_completion_sound.py -v`: six passed; no provider calls.
- Completion audio: ffprobe/ffmpeg decode and native Chromium playback through ended; published 1.500s, approximately 110ms quiet suffix, raw/final hashes and transform match provenance. Built service worker contains completion and four retained legacy/current answer URLs.
- Responsive browser assertions at 360/390/768/1024/1440/1920; light/dark, reduced motion, exact large stats and 1/2/3/5 awards.

## Review gates / residual checks
No known implementation/test blocker remains. The earlier intermittent unrelated admin concurrency failure is recorded in the answer child; both its final rerun and this fresh parent full backend suite pass without unrelated changes.

Human audition/perceived sound character and physical iOS/Android IME/autoplay/PWA behavior remain unverified; browser emulation and machine media validation do not establish these. These are disclosed manual smoke checks, not hidden claims of completion.

User subsequently authorized production deployment, commits and archival, then confirmed three work-commit groups (feature / release preparation / live evidence) followed by this parent and its three child archives and journal. Release target is 0.12.0 from live0.11.1; only config.py, quiz router and quiz schema ship in the backend patch, with no database migration. Independent release safety review PASS/no issues; parent entire Web suite468 passed (11.2m), backend346 passed and release-tool45 passed. Local nine-builder smoke, lint/build, ten changelog tests and real-source packing also pass. Production nine-builder network-disabled smoke passed, idle guard passed without bypass, API activated at2026-11-11 00:07:11 Asia/Shanghai and Web activation observed by00:07:27. Public0.12.0 health, all95 static hashes, all19 prior hashed/workbox assets, live optional meaning schema and90 production-static mocked-API browser cases pass. Retained validated private DB backup and versioned rollback; see docs/deployments/2026-11-10-learning-feedback-polish.md. No native sync or Git push; keep Qwen task untouched. Final deployment evidence is recorded in the separate release record.
