# Local validation — 2026-11-10

Status: user authorized v0.11.1 release and ordered work commits. Initial local
validation below is historical; expanded release gates now pass: full Web
401 tests (8.6 min), backend 344 tests (47.412 s), deployment helpers 24 tests,
lint/build and diff checks. Production activation and public verification complete: v0.11.1 live, all 94
public resource hashes match, deployed-bundle regressions 31 passed (56.4 s).
See `docs/deployments/2026-11-10-answer-sfx-tail-trim.md` for activation, rollback
and evidence. Archive/journal follow the third work commit; no Git push.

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
Final combined suite has no failures. In the initial local phase, full unrelated frontend/backend suites were not
rerun, and no version bump, commit or deployment occurred. The authorized
release phase supersedes that state: full suites above pass and fix commit
`e6ff0c2` exists. No paid TTS, production business mutation or Git push.

## Release preparation

- Versioned Web identifier: `20261110-194159` (Shanghai `2026-11-10 19:41:59`).
- APP_VERSION and newest changelog: `0.11.1`; historical entries retained.
- Build: 91 precache entries; manifest 94 static files; new and all three legacy
  feedback assets match source and are included in SW precache.
- Live preflight: `0.11.0`; backend achievement SHA matches local exactly, so the
  existing fixed two-file wrapper changes only runtime config/version.
- Logs: `/tmp/easyspeak-sfx-release-{browser,backend,helpers,lint,build}.log`.
- Artifact folder: `/tmp/easyspeak-sfx-release-20261110-194159`.
- Prepare/build/network-isolated smoke passed before idle-guarded API activation
  at Shanghai 19:52:57 and Web live state 19:53:02; no production DB in smoke.
- Runtime backend diff only `app/config.py`; other environment content preserved
  with mode 600; 15 old hashed assets and three old audio files preserved.
- Public real MP3 + isolated local narration: correct word/phrase playing gaps
  0.6/0.6 ms, wrong word/phrase 1.3/0.3 ms; decoded correct 980 ms with 67.5 ms
  quiet ending. Browser timings are not a physical-device/network guarantee.
- Public 390/1440 Settings/admin, all 94 SHA values, health and startup logs pass;
  zero page errors, production business writes or paid TTS. Backup verified,
  rollback prepared but not executed. See deployment record for full hashes.
