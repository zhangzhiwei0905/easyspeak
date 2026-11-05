# Mobile Apps via Capacitor (Android + iOS)

## Summary

Date: 2026-11-02. The React web app is now packaged as native Android and iOS
apps with Capacitor 8. One web codebase produces three targets:

- **Web/PWA** (`cd web && npm run build`): unchanged — same-origin `/api/v1`,
  service worker + PWA manifest.
- **Android / iOS** (root `npm run build:mobile`): `EASYSPEAK_MOBILE=1`
  disables `vite-plugin-pwa`, and `VITE_API_BASE` is baked in as the absolute
  `https://easyspeak.amazingzz.xyz/api/v1`.

Repository layout (all new):

- `capacitor.config.ts` — appId `xyz.amazingzz.easyspeak`, webDir `web/dist`,
  white splash (600ms).
- Root `package.json` — Capacitor deps + scripts; `android/` and `ios/`
  platform projects are committed (platform-internal gitignores included).
- `assets/icon-only.png` — icon source for `@capacitor/assets` (upscaled from
  the 512px PWA icon; replace with a true 1024px asset if pixel quality
  matters).

Web-side changes (all no-ops for the normal web build):

- `web/src/lib/api.ts` — exports `API_BASE`; token/access-code writes mirror
  to `@capacitor/preferences` (native UserDefaults/SharedPreferences) so an
  iOS WKWebView localStorage eviction cannot log the user out.
- `web/src/lib/audio.ts` — TTS URL now derives from `API_BASE` instead of a
  hardcoded `/api/v1/tts`.
- `web/src/lib/native.ts` (new) — credential restore + Android back button
  (stack-aware via react-router `history.state.idx`, exits at stack bottom).
  Awaited in `main.tsx` before first render to avoid a login-gate flash.
- `web/src/lib/pwa-register-stub.ts` (new) — no-op `useRegisterSW` aliased in
  for `virtual:pwa-register/react` during mobile builds, so `AppStatus` needs
  no changes. App updates ship through the stores, not a service worker.

iOS uses Capacitor 8's default SPM integration (`ios/App/CapApp-SPM`) — no
CocoaPods required.

## Commands

```bash
npm run build:mobile   # web build for native shells (absolute API base, no PWA)
npm run sync           # build:mobile + cap sync (copy to both platforms)
npm run open:android   # open Android project in Android Studio
npm run open:ios       # open iOS workspace in Xcode
```

## One-time environment setup

Android: install Android Studio (SDK + bundled JDK), then
`npm run open:android`. Build APK/AAB via `Build > Generate Signed Bundle/APK`
(first time: create a keystore via the wizard; keep it out of git).

iOS (TestFlight): install Xcode from the Mac App Store, enroll the Apple
Developer Program ($99/yr, approval takes ~24-48h). Then `npm run open:ios`,
select the App target, set Signing & Capabilities → Team, bump
MARKETING_VERSION/BUILD_NUMBER per upload, `Product > Archive`,
`Distribute App > App Store Connect > Upload`. TestFlight internal testers
(≤100) get the build within minutes; external testers need a light beta
review. Builds expire after 90 days.

## Verification (2026-11-02)

- `web` lint 0 errors; regular PWA build and mobile build both pass; the
  mobile bundle contains the absolute API base and no service worker; the
  same bundle was verified inside `android/app/src/main/assets/public` and
  `ios/App/App/public` after `npm run sync`.
- Icons generated for both platforms (`npx capacitor-assets generate`), iOS
  AppIcon uses the modern single-size 1024 declaration.
- Playwright: 36/37 pass. The failing `experience.spec.ts:260` expects a
  speak button inside `.learn-card__ex` that was removed by pre-existing
  uncommitted `LearnSession.tsx` edits — unrelated to this change.

## Notes / caveats

- Splash screens are plain white (matches app theme). Branded splash later:
  drop `assets/splash.png` + regenerate with `@capacitor/assets`.
- Backend CORS is `allow_origins=["*"]`; the app sends `Authorization`
  headers only (no cookies), so no backend change is needed for the native
  apps. Production API must stay HTTPS (iOS ATS).
- If the API domain ever changes, re-run `npm run sync` after updating
  `build:mobile` in the root `package.json`.
