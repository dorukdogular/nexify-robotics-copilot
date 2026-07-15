# Tech Context

## Stack
- Frontend: `index.html` (TailwindCSS via CDN, vanilla JS)
- Backend: Node/Express in `server.js`
- AI Provider: OpenRouter (`google/gemini-2.0-flash-exp:free`)
- STT: Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`)
- TTS: Web Speech API (`speechSynthesis`)

## Constraints
- Avoid JS syntax errors in `index.html` (template literals in HTML are a risk).
- Browser support: Talk mode best in Chrome.
- API Key: Requires `OPENROUTER_API_KEY` in `.env`.

