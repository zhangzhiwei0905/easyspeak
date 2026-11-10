# 优化完成足迹布局与成功音效

## Goal
Implement parent R1/R3/R5. Parent: `.trellis/tasks/11-10-learning-feedback-polish`.

## Requirements / acceptance
- R1: Newly unlocked awards are equal-sized adjacent items, wrapping to available width on mobile without overflow; first award no longer occupies full row. Retain artwork detail triggers and exactly one 查看成就 action containing every award/explanation. Keep finite animation and reduced-motion fallback.
- R3: Generate one approximately 1.5–2 second cheerful, playful victory sound with ElevenLabs; no speech/loop. Static reusable versioned MP3 plays once after successful learning, quiz or review completion, not on intermediate stages, save failure, historical result reload or re-render. Preserve answer narration sequencing; cancellation/blocked playback/errors never block navigation. No credentials in frontend and no automatic paid retries.
- R5: Replace Review completion text checkmark with a fixed-size semantic icon and centered/aligned title/body; verify desktop/mobile light/dark.

## Evidence
- `web/src/components/AchievementCelebration.css:228-241`: first award forced full-span/vertical hero.
- `web/src/components/AchievementCelebration.tsx:158-234`: existing per-award and all-award detail behavior.
- `web/src/pages/Review.tsx:218`: successful final save transitions to summary; `web/src/pages/Review.tsx:547-555` contains text checkmark hero.
- `web/src/pages/LearnSession.tsx:474-478`: successful combined save; `web/src/pages/LearnSession.tsx:894` gates achievement ceremony on saved.
- ElevenLabs docs: https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert; POST /v1/sound-generation, xi-api-key, text/loop/duration_seconds/prompt_influence/model_id, MP3 response. Local ELEVENLABS_API_KEY configuration exists; value never printed. No generation performed during planning.

## Constraints
Implement after answer-feedback child; preserve old audio files, include new asset in PWA precache. No runtime provider call, deployment or native sync. Final implementation approval still required before paid generation.
