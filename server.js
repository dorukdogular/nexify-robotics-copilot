require('dotenv').config();
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// API routes (must come before static middleware)
app.use(express.static(__dirname));
// Deprecated endpoint - direct users to front-end execution
app.post('/ask', (req, res) => {
  res.status(410).json({ error: "This API endpoint is deprecated. Chat is now processed client-side directly." });
});

// Proxy endpoint for Pollinations API calls to bypass Turnstile/CAPTCHA
app.post('/api/ask', async (req, res) => {
  try {
    const { messages, model, temperature } = req.body;

    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "Invalid messages format" });
    }

    const response = await fetch("https://text.pollinations.ai/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages,
        model: model || "openai",
        temperature: temperature ?? 0
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      return res.status(response.status).json({ error: errorText || "Pollinations API error" });
    }

    const result = await response.text();
    res.setHeader('Content-Type', 'text/plain');
    res.send(result);
  } catch (error) {
    console.error('Proxy error:', error);
    res.status(500).json({ error: error.message || "Server error" });
  }
});

app.listen(PORT, () => {
  console.log(`Nexify static server running on http://localhost:${PORT}`);
});
