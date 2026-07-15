# Active Context

## Current focus
- Implement complete localization across the site.
- Support only English and Turkish.

## Recent changes
- Switched AI provider from Pollinations to **OpenRouter** using `google/gemini-2.0-flash-exp:free` (updated from `gpt-oss-120b` for speed).
- Updated `server.js`, `ask_frc_pollinations.js`, and `test_pollinations.js` to use OpenRouter.
- Added/iterated Talk mode (STT/TTS) with improvements to avoid TTS being interrupted.

## Next steps
- Verify OpenRouter response quality and formatting.
- Audit `index.html` for all hardcoded strings.
- Centralize strings in `translations` (en/tr).
