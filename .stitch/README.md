# EasySpeak Playful Geometric Demo

Status: demo approved and the style deployed to the real Web/PWA application
on 2026-11-05 as release `20261105-154911`. The original independent demo is
retained. The backend/database were not redeployed.

Public site: `https://easyspeak.amazingzz.xyz`.
Release evidence: `deployments/20261105-154911/` and
`docs/deployments/2026-11-05-playful-geometric-web.md`.

## Application Rollout

Local real-app preview: `http://127.0.0.1:5176/`.
This development server uses the existing backend through the documented
server-only `EASYSPEAK_API_TARGET`; signing in remains the normal SMS flow.
Only the unauthenticated page and read-only health endpoint were checked
against the real service. All learning/login-mutation tests use mock fixtures.

Main styles use `tokens.css`, `fonts.css`, `experience.css` and existing
page-specific CSS, not the demo's React tree or stylesheet.
Real-app light/dark screenshots are in `application/`; they show sample data.
Full frontend regression: 114 passed. See the task's
`application-verification.md` for scope and known limitations.

## Stitch References

Project: `17623883642454773285`.
Design system: `assets/4382b87053ce4b698b75f70190c8470c`.
All three generated references are saved under `designs/` as HTML and PNG,
with generation inputs under `prompts/` and original outputs in the root.
`metadata.json` records screen identities and canvas positions.

Stitch's feedback identified Today theme/actions, four-stage focused learning,
and a responsive Practice hub as the central structures. Its suggestions
included a review screen and desktop Today variant; these were not additional
generation requests. The local implementation covers the agreed three views.

## Running

From `web/`:

```sh
npm run dev -- --host 127.0.0.1 --port 5174
```

Open `http://127.0.0.1:5174/playful-demo.html`.
No credentials, server configuration, or backend are required.

An opt-in build does not change the normal app entry:

```sh
EASYSPEAK_DEMO=1 npm run build
npm run preview -- --host 127.0.0.1 --port 5184 --outDir dist-playful
```

Open `http://127.0.0.1:5184/playful-demo.html`.
The isolated build does not register a service worker.

## What Works

- Today / Practice navigation, two sample dates, topic modal.
- Focused expression view, local favorite toggle, system speech and rate.
- Answer selection, explicit submission, correct/incorrect explanation.
- Local completion and reset, Practice segmented mode, sample quiz entries.
- Static conversation preview that never requests a microphone or AI token.
- Native dialog Escape/focus restoration and keyboard navigation.

Only Today, Learning and Practice are in scope. Other navigation destinations
are visibly disabled. Quiz entries share the same local example. The example
lesson previews exposure and understanding, not a full production curriculum.
The November 4/5 dates are fixed sample data, not a live daily feed.

## Interpretation Of The Reference

The implementation keeps the outline/offset language, palette, generous
reading areas and responsive navigation. It removes marketing-like text,
invented rankings/rewards and inaccurate offline promises from generated HTML.
Normal page sections are unframed; exercise tools and repeated items carry
the outlined treatment. The source app logo and Lucide icons are retained.

Host Grotesk and Instrument Sans are local font assets with their OFL licenses.
Stitch substituted Hanken Grotesk in references; the implementation restores
the user-requested Host Grotesk. Chinese uses the system CJK fallback.
The scene is downloaded from this project's generated Stitch photo resource,
not a stock street image with an inaccurate description.

## Verification

See the task's `verification.md`. Final screenshots are under `screenshots/`,
with Today, Learning, Quiz, Feedback, Completion and Practice at six widths.
Browser system-speech audibility and physical-device safe areas are not
claimed as verified.
