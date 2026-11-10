# Design

Achievement ceremony should use a container-responsive grid/minmax or flex wrapping: remove .is-primary full-span override and harmonize artwork/copy sizing, while preserving first-badge particles in a bounded box. Single award remains centered; multiple items share rows. Preserve one summary CTA and existing dialogs, names as plain text.

Replace Review's gate__logo text checkmark with Lucide Check inside an explicitly centered fixed box, using result tokens rather than glyph baseline offsets.

Generate one short whimsical upward chime with a soft playful victory flourish, no voice/loop/harsh fanfare. Use existing backend environment key only in an offline generation command/script; never log request headers or load secrets into browser. REST model eleven_text_to_sound_v2, loop=false, duration_seconds around 1.8; one POST, no auto retry. Inspect and trim excess silence with ffmpeg if necessary, save versioned static MP3 and provenance/request description without secrets. Prefer a reusable generation script with explicit paid opt-in if no existing utility supports sound.

Extend existing audio abstraction with completion playback rather than unmanaged Audio objects in each render. One success owner per flow: Learn after both save acknowledgements, Review after final saved answer, Quiz successful submit transition (or explicit ephemeral navigation token consumed once). Historical QuizResult URLs/reload do not independently trigger sound. Stop on exit/unmount and handle route-transition ownership deliberately so completion media is not aborted by quiz-page unmount. Answer narration is complete before completion action; do not interrupt it. Fail-open autoplay rejection and timeout. Add static asset to Vite PWA includeAssets, retain old URLs.

Tests cover one event, duplicate render/retry/reload, save failure, denied media, cancellation and audio ordering. No real paid calls in browser/backend tests. Real iOS/Android autoplay verification remains separate.
