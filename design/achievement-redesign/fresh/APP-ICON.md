# EasySpeak Application Icon

## Result

A softly sculpted open book with a mint bookmark, two green leaves and a small
coral bud, on a flat cool-mint background. This uses the selected achievement
family's matte, tactile visual language without competitive medal motifs.

- Generated source: `app-icon-source.png`.
- Final 1024x1024 opaque master: `app-icon-final.png`.
- Preview: `app-icon-preview.png`; scale board: `app-icon-sizes.png`.
- Reproducible conversion: `prepare_app_icons.py`.
- Previous platform images: `previous-app-icons/` with repository-relative paths.
- Updated app-side brand images on sign-in and desktop navigation.

## Platform Outputs

- `assets/icon-only.png` and `assets/icon-source.png`: 1024px.
- PWA: 180px, 192px, 512px and maskable512.
- Live cache-busted URLs: `/icons/app-20261103-*.png`; legacy icon paths retained.
- iOS: existing universal AppIcon slot, opaque RGB1024.
- Android: existing legacy square and round launcher sizes, and adaptive
  foreground layers at the existing density-specific sizes.
- Android adaptive background: flat `#F0F7F3`.
- Significant foreground pixels verified inside the Android center safe circle.

The generated source unexpectedly included alpha. The processor trims
near-transparent generation noise, fits the meaningful subject inside safe
areas and composites onto an opaque background for iOS/PWA. It does not stretch
the object or bake in an OS rounded tile mask.

## Generation

CLI mode, requested model `gpt-image-2.5-sunburst`, high quality, requested
1024x1024 output. The upstream returned a 1254x1254 RGBA image; it was inspected
before normalization.

Prompt:

```text
Use case: logo-brand. Asset type: final EasySpeak mobile APP ICON, one square
full-bleed 1024x1024 bitmap, not a phone mockup. Fresh quiet adult language-learning
identity. A single beautifully sculpted open book made of matte porcelain and
soft handmade paper, white gently curved pages and pale-mint cover, a slim mint
bookmark draping over the center bottom. From its central fold rises a fresh
green sprout with two rounded leaves, one tiny soft coral flower bud nestled
near the sprout. Strong simple readable recognizable silhouette at 48px, serene
and heartwarming rather than childish. Same visual style as a premium collection
of soft matte clay learning achievements, tactile subtle surface, softly rounded
forms, high-quality gentle dimensional modeling, consistent diffuse daylight
from upper-left, restrained soft contact shadow. Colors: rich pine-green leaf
detail, fresh mint cover, clean ivory-white pages, one tiny muted coral accent.
Backdrop perfectly flat very pale cool mint #F0F7F3 filling the WHOLE square edge
to edge. Main book and sprout occupy central 62 percent of the square (all
meaningful content inside centered circle radius 36 percent), generous safe-area
margins so Android circle masks will not cut anything, balanced optical centering.
No additional enclosing badge or app-tile shape: the OS will apply its own rounded
mask. No visible letters, no A, no E, no words, no captions, no numbers. NO metallic
outlines, no glossy enamel, no chrome, no gold, no crown, no wings, no game insignia,
no jewel, no flames, no gradient background, no glow, no floating confetti, no thick
border, no watermark. The actual subject must be clear, inviting, and carefully
detailed while still legible as a small app icon.
```

## Build Boundary

Mobile web bundle rebuilt with `npm run build:mobile` and copied to both native
projects using `cap copy`. No signing, native APK/IPA compilation, device
installation, app-store submission or production deployment was performed.
Web/PWA and backend subsequently deployed on November3,2026, release
`20261103-084622`. Native binary publication remains separate.
An already-installed app needs a rebuilt/reinstalled native binary to receive
its launcher icon; a web refresh is not a native install.
