# Verification

- All 17 existing backend achievement IDs are covered; comeback has no award ID.
- 18 independent SVG badges and 3 brand SVGs contain no raster embeds, scripts,
  foreignObject or raster filter effects.
- All 18 transparent 480px badge renders have clear margins on all four edges.
- All 8 app-icon PNG sizes have matching dimensions and opaque backgrounds.
- Browser preview checked at 360, 390, 768 and 1440px: no horizontal overflow,
  all 19 displayed images loaded, no JavaScript page errors.
- Dark and locked toggles checked together; links resolve to local artifacts.
- Screenshots are under `verification/`. The final contrast adjustment uses
  the application's pastel violet for dark links and increased opacity for
  locked artwork on dark backgrounds.

The installed Playwright browser revision was missing. Verification used
Playwright with the installed Chrome channel and an isolated temporary profile.
No application build or backend tests were necessary: this delivery changes
only the standalone design folder.
