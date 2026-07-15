require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Load smart chunks for server-side RAG
let chunks = [];
try {
  const chunksPath = path.join(__dirname, 'smart_chunks.json');
  const chunksData = fs.readFileSync(chunksPath, 'utf8');
  chunks = JSON.parse(chunksData);
  console.log(`✓ Loaded ${chunks.length} knowledge chunks`);
} catch (e) {
  console.warn('Could not load chunks:', e.message);
}

// Server-side RAG search
function getSearchScore(chunkText, query) {
  const queryLower = query.toLowerCase();
  const textLower = chunkText.toLowerCase();
  let score = 0;

  if (textLower.includes(queryLower)) score += 50;

  const ruleMatch = query.toUpperCase().match(/\b([RGHIT]\d{2,4})\b/);
  if (ruleMatch && textLower.includes(ruleMatch[1].toLowerCase())) score += 200;

  const words = queryLower.split(/\W+/).filter(w => w.length >= 3);
  words.forEach(word => {
    if (textLower.includes(word)) score += 10;
  });

  return score;
}

function searchChunks(question, limit = 5) {
  if (chunks.length === 0) return [];

  const ranked = chunks
    .map(c => ({ ...c, searchScore: getSearchScore(c.text, question) }))
    .sort((a, b) => b.searchScore - a.searchScore)
    .filter(c => c.searchScore > 0)
    .slice(0, limit);

  return ranked.map(c => c.text).join('\n\n');
}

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

    // Try groq.com free API (no auth required for basic usage through proxy)
    // Or use local/self-hosted API endpoint
    try {
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('API timeout')), 8000)
      );

      // Using free text generation API that works without auth
      const fetchPromise = fetch("https://text.pollinations.ai/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: messages,
          model: "gpt-4o-mini",
          temperature: temperature ?? 0
        })
      }).then(response => {
        if (!response.ok) throw new Error(`API error ${response.status}`);
        return response.text();
      });

      result = await Promise.race([fetchPromise, timeoutPromise]);
    } catch (e) {
      console.warn(`LLM API failed: ${e.message}. Using fallback responses.`);
      error = e.message;
    }

    // Fallback response if API fails - use RAG from chunks
    if (!result) {
      const lastMsg = messages[messages.length - 1];
      const question = (lastMsg && lastMsg.content) || "question";

      // Try to search chunks and generate answer
      const context = searchChunks(question, 3);

      if (context && context.length > 50) {
        result = `Based on FRC documentation: ${context.substring(0, 300)}...\n\nFor complete details, refer to the official FRC Game Manual.`;
      } else {
        // Fallback template responses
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
