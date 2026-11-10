# Local validation — 2026-11-10

Status: implementation and local quality gates complete; awaiting any separately
approved commit/release. Task remains in progress, not auto-archived because
archive/journal operations would create commits. No production change.

## Delivered

- Versioned correct SFX `web/public/audio/correct-20261110.mp3`: 980 ms decoded,
  20 ms fade, longest ending quiet run 67.5 ms instead of 398 ms.
- Central audio mapping, PWA includeAssets and existing SFX assertions updated.
- Three old audio assets byte-identical to HEAD and still precached.
- Five new tests: actual MP3 decode plus correct/wrong × word/phrase native media
  handoff, prepared media, no overlap, target identity and one queued advance.
- Updated `.trellis/spec/frontend/learning-feedback.md` and reproducible artifact
  provenance/limitations in `docs/audio/2026-11-10-answer-sfx-tail-trim.md`.

## Gates

- All affected suites together: **68 passed (2.7 min)** — answer-audio-assets,
  learning-quality and experience. Log: `/tmp/easyspeak-sfx-regressions.log`.
- Final `npm run lint`: PASS — `/tmp/easyspeak-sfx-final-lint.log`.
- Final `npm run build`: PASS — `/tmp/easyspeak-sfx-final-build.log`; TypeScript,
  Vite and PWA output, 91 precached entries. Existing >500 kB advisory only.
- Source/built bytes match for new and three legacy audio assets; all four URLs
  appear in generated `web/dist/sw.js`.
- FFmpeg independent silence measurement agrees; first-940-ms waveform cosine
  similarity 0.9998867 confirms the sound body is preserved.
- Native `playing` gaps in final run: correct-word 0.4 ms, correct-phrase 0.8 ms,
  wrong-word 0.3 ms, wrong-phrase 0.3 ms. These are browser event timings with
  deterministic local narration, not physical speaker or real-network promises.

Initial new-test failures were corrected instrumentation/measurement assumptions
(capture-phase event ordering and a codec click hiding the old quiet interval).
Final combined suite has no failures. Full unrelated frontend/backend suites
were not rerun for this frontend static-audio-only fix. No paid TTS, API mutation,
version bump, Git commit/push, live deployment or automatic archive occurred.
