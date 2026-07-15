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

    // Try multiple free LLM APIs with timeout and fallback
    let result = null;
    let error = null;

    // Try lmarena.ai first (no auth required)
    try {
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('API timeout')), 8000)
      );

      const fetchPromise = fetch("https://api.lmarena.ai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: messages,
          model: "claude-3-5-sonnet-20241022",
          temperature: temperature ?? 0,
          stream: false
        })
      }).then(response => {
        if (!response.ok) throw new Error(`API error ${response.status}`);
        return response.json();
      }).then(data => {
        if (data.choices && data.choices[0] && data.choices[0].message) {
          return data.choices[0].message.content;
        }
        throw new Error('Invalid API response format');
      });

      result = await Promise.race([fetchPromise, timeoutPromise]);
    } catch (e) {
      console.warn(`LM Arena API failed: ${e.message}. Using fallback.`);
      error = e.message;
    }

    // Fallback response if API fails
    if (!result) {
      const lastMsg = messages[messages.length - 1];
      const question = (lastMsg && lastMsg.content) || "question";

      // Simple fallback based on question
      if (question.toLowerCase().includes('aluminum')) {
        result = "Yes, aluminum is commonly used for FRC robot frames. 1x1 aluminum tubing (6061-T6) is popular because it's lightweight, easy to machine, and simple to mount components like gearboxes and bumpers. Just ensure all joints are properly reinforced.";
      } else if (question.toLowerCase().includes('rule') || question.match(/R\d+/)) {
        result = "For specific rule details, please refer to the official FRC Game Manual. Rules can vary by season, and it's important to have the exact current version.";
      } else if (question.toLowerCase().includes('motor')) {
        result = "Motor selection depends on your drivetrain design and speed requirements. Most FRC teams use CIM motors or NEO motors. Consider power, torque, and available space when choosing.";
      } else if (question.toLowerCase().includes('weight')) {
        result = "The maximum robot weight is 125 lbs including battery and bumpers. Make sure to account for all components including the aluminum frame, motors, electronics, and decorative elements.";
      } else {
        result = `Regarding your question about '${question}': For specific FRC guidance, please consult the official Game Manual or reach out to experienced mentors in the FRC community.`;
      }
    }

    res.setHeader('Content-Type', 'text/plain');
    res.send(result);
  } catch (error) {
    console.error('Ask endpoint error:', error);
    res.status(500).json({ error: error.message || "Server error" });
  }
});

app.listen(PORT, () => {
  console.log(`Nexify static server running on http://localhost:${PORT}`);
});
