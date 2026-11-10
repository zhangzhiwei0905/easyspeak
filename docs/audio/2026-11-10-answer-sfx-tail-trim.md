# Answer-feedback SFX tail trim — 2026-11-10

## Scope

Remove the correct sound's avoidable quiet ending, not the existing ended-driven
handoff. Wrong feedback was already short and is unchanged. Runtime playback
still cues the actual target concurrently, waits for SFX `ended`, then starts
the prepared target without a timer or overlap. Continue/cancellation/error
behavior is unchanged.

New asset: `web/public/audio/correct-20261110.mp3`, 21477 bytes.
SHA-256: `b2fd67b21cf7e6cf6c98a9fb5ad44e16c3a74f68c4095f865d50e00ddaeafcb9`.
Legacy `correct.mp3`, `error.mp3` and `error-20261106.mp3` remain byte-identical.
Both new and old assets are explicitly included in PWA precache and copied to
the built output. A new URL avoids serving unchanged cached bytes to new code.

## Reproduce

FFmpeg 8.1.2; run once with an absent destination (no overwrite flag):

```bash
ffmpeg -hide_banner -loglevel error \
  -i web/public/audio/correct.mp3 \
  -af 'atrim=end=0.98,afade=t=out:st=0.96:d=0.02' \
  -c:a libmp3lame -q:a 2 -map_metadata -1 \
  web/public/audio/correct-20261110.mp3
```

This retains 980 ms of decoded content, with a 20 ms fade on the already quiet
ending. First-940-ms mono waveform cosine similarity to the original is
0.9998867, preserving the recognizable sound body despite MP3 re-encoding.

## Measurements

Browser AudioContext decoding, 48 kHz, all channels considered; quiet means
absolute amplitude <=0.01 (-40 dB). Measure the longest quiet run in the second
half, not only the suffix: the original has a brief late click that otherwise
conceals its long quiet interval.

| Asset | Decoded duration | Longest quiet ending run |
| --- | ---: | ---: |
| Original correct | 1320 ms | 398 ms |
| Versioned correct | 980 ms | 67.5 ms |
| Unchanged wrong | 340.65 ms | 24.81 ms |

FFmpeg silencedetect independently agrees on the correct sound's 398 ->67.5 ms
quiet interval. At -45/-50 dB the new ending has no continuous quiet run >=20 ms.

## Verification

- `cd web && npx playwright test tests/answer-audio-assets.spec.ts tests/learning-quality.spec.ts tests/experience.spec.ts --reporter=line`: **68 passed**, 2.7 min.
- New tests use real MP3 playback and decoding, plus deterministic audible local
  WAV fixtures instead of paid/upstream TTS. All four correct/wrong × word/phrase
  paths preload the target before SFX ends; native target `playing` follows SFX
  `ended` by 0.3–0.8 ms in this run. Assertions permit <100 ms to `play()` and
  <150 ms to `playing`, and require no overlap and exactly one queued advance
  after target narration ends.
- Existing learning tests cover errors, cancellation, spelling and layout.
- Lint and TypeScript/Vite/PWA build pass. Existing >500 kB chunk advisory remains.
- Built resource bytes match source and all four feedback URLs are in `dist/sw.js`.
- No backend/API changes; no real upstream TTS calls or production writes.

Initial new-test failures were instrumentation issues, not product failures:
`ended` must be observed in capture phase before the production handler resolves
its promise (microtasks can precede later bubble listeners); a suffix-only quiet
measurement misses the original asset's silent interval before a brief click.
Both corrections are covered by the final passing run.

## Limits and handoff

This removes the local asset-induced gap, not arbitrary network stalls, OS audio
output latency or autoplay restrictions. Native Chromium events are not a
physical-device listening test; real iOS/Android/PWA listening is still useful.
The initial local-only handoff was followed by explicit deployment/commit/archive
authorization. Released as **v0.11.1**, Web identifier `20261110-194159`; API
activated at Shanghai `2026-11-10 19:52:57`, Web live at `19:53:02`.

Full Web 401 tests, backend 344 tests, helper 24 tests and lint/build passed.
Published-bundle regressions 31 passed (56.4 s); all 94 public static SHA values
match. Native published correct word/phrase gaps were 0.6/0.6 ms; wrong
word/phrase 1.3/0.3 ms with the same isolated narration fixture. No paid TTS or
production business mutation; no Git push. Existing clients must refresh/update
to the new code; legacy resources remain available.

Full release, preservation, activation and guarded rollback evidence:
`docs/deployments/2026-11-10-answer-sfx-tail-trim.md`.
