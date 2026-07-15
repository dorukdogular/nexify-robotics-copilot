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

    // Extract context and question from messages
    const lastMsg = messages[messages.length - 1];
    const userQuestion = (lastMsg && lastMsg.content) || "";

    // Enhanced system prompt for FRC expertise
    const systemPrompt = `You are an expert FRC (FIRST Robotics Competition) assistant with deep knowledge of:
- FRC Game Manual rules and regulations
- Robot design and mechanical systems
- Electrical systems and wiring
- Motor selection and drivetrain design
- Inspection requirements and checklists
- Competition strategies and best practices

Provide detailed, practical answers based on official FRC documentation.
Be specific with measurements, specifications, and technical details.
Always mention when rules may change by season.
Respond in the user's language (Turkish if they ask in Turkish, English if English).

Your answers should be:
- Practical and actionable
- Specific with numbers and specifications
- Organized with bullet points when appropriate
- Always referencing official FRC guidelines`;

    try {
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('API timeout')), 10000)
      );

      // Build messages with enhanced system prompt
      const enhancedMessages = [
        { role: "system", content: systemPrompt },
        ...messages
      ];

      // Using Groq API (fast, free tier available)
      // Get API key from .env file
      const groqApiKey = process.env.GROQ_API_KEY;

      if (!groqApiKey) {
        throw new Error('GROQ_API_KEY not configured. Please set GROQ_API_KEY in .env file. Get free key at console.groq.com');
      }

      const fetchPromise = fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${groqApiKey}`
        },
        body: JSON.stringify({
          messages: enhancedMessages,
          model: "mixtral-8x7b-32768",
          temperature: 0.3,
          max_tokens: 1500
        })
      }).then(response => {
        if (!response.ok) {
          if (response.status === 401) {
            throw new Error('Invalid Groq API key. Get free key at console.groq.com');
          }
          throw new Error(`API error ${response.status}`);
        }
        return response.json();
      }).then(data => {
        if (data.choices && data.choices[0] && data.choices[0].message) {
          return data.choices[0].message.content;
        }
        throw new Error('Invalid response format');
      });

      result = await Promise.race([fetchPromise, timeoutPromise]);

      if (result && result.length > 0) {
        console.log(`✓ API responded with ${result.length} characters`);
      }
    } catch (e) {
      console.warn(`LLM API failed: ${e.message}. Using fallback responses.`);
      error = e.message;
    }

    // Fallback response if API fails - use template responses
    if (!result) {
      const lastMsg = messages[messages.length - 1];
      const question = (lastMsg && lastMsg.content) || "question";

      console.log(`[DEBUG] Question received: "${question}"`);

      // Use curated template responses for best UX
      // Enhanced fallback template responses with more detail
        if (question.toLowerCase().includes('aluminum')) {
          result = `Aluminum Frame Construction for FRC Robots:\n\n1x1 inch 6061-T6 aluminum tubing is the industry standard for FRC frames because:\n- Lightweight (reduces weight penalties)\n- Easy to machine and weld\n- Simple bolt-on component mounting\n- Affordable and readily available\n\nKey Recommendations:\n- Ensure all welded or bolted joints are properly reinforced\n- Consider using aluminum extrusions for structural support\n- Typical teams build frames in the 20-30 lbs range\n- Leave 5-10 lbs weight margin for final assembly and testing\n\nFor specific material specifications, consult the FRC Game Manual.`;
        } else if (question.toLowerCase().includes('rule') || question.match(/R\d+/)) {
          result = `FRC Rule Information:\n\nThe official FRC Game Manual contains detailed rules organized by category:\n- Robot Construction Rules (R series)\n- Game Rules (G series)\n- Hardware Rules (H series)\n\nKey Points:\n- Rules change each season (2026 season is current)\n- Always verify rules with the official manual\n- Inspectors use the Game Manual as the reference\n- Teams can request rule clarifications at competitions\n\nAccess the official rules: firstinspires.org/robotics/frc`;
        } else if (question.toLowerCase().includes('motor')) {
          result = `Motor Selection for FRC Drivetrains:\n\nCommon Motor Choices:\n- CIM Motors: High torque, 1.3 hp, commonly used\n- NEO Motors (brushless): Efficient, regenerative capability, 1.3 hp\n- MiniCIM: Lighter alternative to full CIM (0.75 hp)\n- Falcon 500: Competition motor, 1.3 hp\n\nSelection Criteria:\n- Robot weight and desired speed\n- Available power budget (~30 amps per motor typical)\n- Mechanical reduction/gearing needs\n- Space constraints in chassis\n\nMost teams use 4-6 motors for drivetrain depending on design.\nConsult the Motor Specifications table in the FRC Game Manual.`;
        } else if (question.toLowerCase().includes('weight')) {
          result = `FRC Robot Weight Limit:\n\n**Maximum Weight: 125 lbs** (includes battery and bumpers)\n\nWeight Distribution Tips:\n- Budget breakdown: Frame (20-30 lbs), Motors (10-15 lbs), Electronics (5-10 lbs), Battery (10 lbs), Mechanism (20-30 lbs), Bumpers (10-15 lbs)\n- Leave 5-10 lbs margin for last-minute modifications\n- Lighter robots can move faster - optimize your design\n- Heavier robots may be more stable - tradeoff analysis needed\n\nAt Inspection:\n- Bring a scale to verify weight before competition\n- Teams over 125 lbs cannot compete\n- Weight is checked during robot inspection\n\nTip: Every pound matters for acceleration and speed!`;
        } else if (question.toLowerCase().includes('bumper') || question.toLowerCase().includes('tampon')) {
          result = `FRC Bumper Requirements:\n\nBumper Specifications:\n- Required for all competition robots\n- 3.25 inches tall (±0.5\")\n- Mounted 0-1 inch from robot frame edges\n- Must be removable for color changes (Red/Blue alliance)\n\nConstruction:\n- Pool noodle or approved foam over aluminum frame\n- Secured with fabric/hose covering\n- Must withstand inspection push test\n\nTips:\n- Build two sets: Red and Blue\n- Test bumper durability before competition\n- Ensure quick-release mechanism for pit changes\n- Keep bumpers below horizontal plane of FRAME`;
        } else if (question.toLowerCase().includes('inspect') || question.toLowerCase().includes('denetim') || question.toLowerCase().includes('kontrol')) {
          result = `FRC Robot Inspection Process:\n\nInspection Checklist:\n1. Robot Weight\n   - Maximum 125 lbs including battery and bumpers\n   - Bring a scale to verify\n   - Teams over limit cannot compete\n\n2. Robot Dimensions\n   - Frame perimeter: max 120 inches\n   - Height: must fit under frame extension rules\n   - Bumper coverage: must cover vulnerable components\n\n3. Electrical Systems\n   - Battery secured and protected\n   - Power distribution board (PDB) properly connected\n   - Motor controllers secured\n   - Wiring properly managed (no exposed connections)\n\n4. Safety Systems\n   - Emergency stop (E-stop) functional\n   - All rotating parts guarded\n   - No pinch points on robot\n\n5. Pneumatics (if applicable)\n   - Pressure relief valve present\n   - All connections secure\n   - Tubing in good condition\n\n6. Documentation\n   - Bring proof of legal KOP items\n   - Have part specifications ready\n   - List of motor models\n\nInspection Tips:\n- Arrive early - lines can be long\n- Have everything ready before inspection\n- Be prepared to explain non-standard parts\n- Keep a copy of Game Manual nearby\n- Inspectors appreciate organized, well-documented robots\n\nIf failed:\n- Address issues immediately in pit area\n- Re-inspect after repairs`;
        } else {
          result = `FRC Robotics Guidance:\n\nFor your question about "${question}":\n\nI recommend:\n1. Checking the current FRC Game Manual at firstinspires.org\n2. Consulting with experienced mentors on your team\n3. Reviewing official FIRST documentation and videos\n4. Visiting the FRC Community Discord for peer advice\n\nKey Resources:\n- Game Manual: firstinspires.org/robotics/frc\n- Official Forums: First Inspires community site\n- YouTube: FIRST official channel has tutorials\n- Your local FRC community and mentor network\n\nRemember: Rules and specifications change annually!`;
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
