# Technical design

## Boundaries
React Web/PWA and shared Capacitor UI only. Preserve backend activity/award rules and unrelated Qwen work. Parent integrates three independently testable children; no implementation in parent.

## Data and interaction
- Add optional `meaning` to shared QuizQuestion API/type; populate every existing quiz builder from canonical phrase short meaning or word.meaning. Review uses these builders; learning already has item.meaning. Feedback renders meaning after submission independently from usage explanation.
- Keyboard handling must share a small guarded Enter policy where useful: ignore IME/composition, modifiers, repeat, prevented events, editable targets and active dialogs. Distinct submit and continue states must never execute in one event. Continue uses useAnswerAudio.advance, not direct navigation. Four-value self-rating remains explicit.
- Keep accurate progress and current streak; remove redundant correct-count display without changing score computation.
- Achievement ceremony uses equal grid items sized to container; remove first-item full-span layout while retaining finite first-badge motion, individual art details and the existing all-awards summary.
- Success audio: generated once offline via ElevenLabs REST POST /v1/sound-generation, then a versioned static MP3. Reuse cancellable media infrastructure; successful result transitions own playback, never a render loop or a GET achievement request. Web PWA precaches the versioned file; no provider credentials in frontend. No auto paid retries.
- Replace Review text check mark with fixed-size Lucide icon and explicit flex/grid centering using current result tokens.
- Profile adds total_study_days as fourth stat, four columns wide / two columns mobile. Keep explicit active_streak_days=0 behavior and existing mastery/quiz metrics.

## Compatibility
Quiz meaning is additive/optional for old responses; prefer canonical item meaning in Review if needed. No database migration. Old SFX URLs remain available. Existing result persistence and save acknowledgements stay authoritative. No changes to miniprogram payload consumers are required.

## Tradeoffs / risk
One shared completion asset avoids paid/runtime latency and provider availability dependencies. Do not replay celebration on historical result reload. Browser autoplay can refuse even valid code; fail open and document physical-device verification. Existing cumulative days count learning/review days via update_legacy_study_day (`backend/app/routers/learn.py:665`, `backend/app/routers/review.py:722`), not all activity days including quiz; preserve rather than silently reinterpret history.

## Rollback
Children can be reverted separately; retain additive optional API field if needed. Versioned new sound is removable together with references/precache config, never overwrite old audio bytes. No deployment or irreversible data changes.
