# System Patterns

## Architecture
- Single-page frontend in `index.html` (Tailwind + vanilla JS).
- Node server in `server.js`.

## UI patterns
- DOM elements updated via JS for chat messages and tool panels.
- Global `window.chatApp` instance.

## Localization pattern (target)
- Keep a single `translations` object with `en` and `tr`.
- Prefer `data-i18n` attributes for static UI labels.
- Use a `t(key)` helper for dynamic strings and errors.
- `applyTranslations()` updates text content, placeholders, titles.

## Voice pattern
- Talk mode toggles STT/TTS and uses language from `document.documentElement.lang`.
