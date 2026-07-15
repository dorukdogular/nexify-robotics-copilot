require('dotenv').config();
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Extract the actual question from the blob that frontend constructs
// Frontend sends either "Context:\n...\n\nQuestion: <Q>" (main pass) or just "<Q>" (translation pass)
function extractQuestion(rawContent) {
  const content = rawContent || "";
  const markers = ["\n\nQuestion: ", "\n\nSoru: "];
  let bestIdx = -1, bestMarker = null;
  for (const m of markers) {
    const idx = content.lastIndexOf(m);
    if (idx > bestIdx) { bestIdx = idx; bestMarker = m; }
  }
  if (bestIdx === -1) return content.trim();
  return content.slice(bestIdx + bestMarker.length).trim();
}

// Detect the small-model degenerate-loop failure mode: the same short phrase
// repeated over and over instead of a real answer (low word-level diversity
// over a long completion).
function isDegenerateRepetition(text) {
  const words = text.trim().split(/\s+/);
  if (words.length < 60) return false;
  const uniqueRatio = new Set(words).size / words.length;
  return uniqueRatio < 0.25;
}

// API routes (must come before static middleware)
app.use(express.static(__dirname));
// Deprecated endpoint - direct users to front-end execution
app.post('/ask', (req, res) => {
  res.status(410).json({ error: "This API endpoint is deprecated. Chat is now processed client-side directly." });
});

// Proxy endpoint for LLM API calls to bypass Turnstile/CAPTCHA
app.post('/api/ask', async (req, res) => {
  try {
    const { messages, temperature } = req.body;

    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "Invalid messages format" });
    }

    let result = null;
    let error = null;

    // Enhanced system prompt for FRC expertise
    const systemPrompt = `You are an expert FRC (FIRST Robotics Competition) assistant. Provide detailed, practical answers based on official FRC documentation. Be specific with measurements and technical details. Respond in the user's language.`;

    // Don't prepend our own system prompt if the caller already supplied one (e.g. the
    // frontend's translation pass sends its own "You are a translator..." system message).
    // Stacking two system messages let our "answer in detail" instruction override the
    // caller's translation instruction, so the translation pass returned a full FRC answer
    // instead of a translated question - which then got embedded as the "question" in the
    // next call, producing garbled/failed follow-up requests.
    const hasSystemMessage = messages.length > 0 && messages[0].role === 'system';
    const enhancedMessages = hasSystemMessage
      ? messages
      : [{ role: "system", content: systemPrompt }, ...messages];

    // Pollinations' anonymous tier turned out to be structurally unreliable for this
    // feature: a single small reasoning model, capped at 1 concurrent request per IP,
    // with frequent JSON/reasoning leaks, degenerate repetition loops, and 20-30s+
    // latency. Three separate rounds of retry/timeout/temperature tuning still left a
    // ~20% failure rate. Groq's free tier (llama-3.3-70b-versatile) has no concurrency
    // cap, responds in 2-3s, and doesn't exhibit these failure modes - so it's now the
    // primary provider. The retry loop and degenerate-output guard are kept as cheap
    // insurance against transient network/API errors.
    const groqApiKey = process.env.GROQ_API_KEY;

    if (!groqApiKey) {
      console.warn('GROQ_API_KEY not configured. Using fallback responses.');
    } else {
      const attemptTemperatures = [Math.max(temperature ?? 0, 0.3), 0.5];

      for (let attempt = 0; attempt < attemptTemperatures.length && !result; attempt++) {
        try {
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('API timeout')), 20000)
          );

          const fetchPromise = fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${groqApiKey}`
            },
            body: JSON.stringify({
              messages: enhancedMessages,
              model: "llama-3.3-70b-versatile",
              temperature: attemptTemperatures[attempt],
              max_tokens: 2000
            })
          }).then(async response => {
            if (!response.ok) {
              throw new Error(`API error ${response.status}`);
            }
            const data = await response.json();
            const choice = data.choices && data.choices[0];
            const content = choice && choice.message && choice.message.content;
            if (!content) {
              throw new Error(`Empty completion (finish_reason: ${choice && choice.finish_reason})`);
            }
            if (isDegenerateRepetition(content)) {
              throw new Error('Degenerate repetition detected in completion');
            }
            return content;
          });

          result = await Promise.race([fetchPromise, timeoutPromise]);

          if (result && result.length > 0) {
            console.log(`✓ API responded with ${result.length} characters (attempt ${attempt + 1})`);
          }
        } catch (e) {
          console.warn(`LLM API attempt ${attempt + 1} failed: ${e.message}`);
          error = e.message;
          if (attempt < attemptTemperatures.length - 1) {
            await new Promise(res => setTimeout(res, 500));
          }
        }
      }

      if (!result) {
        console.warn(`All LLM API attempts failed (${error}). Using fallback responses.`);
      }
    }

    // Fallback response if API fails - use template responses
    if (!result) {
      const lastMsg = messages[messages.length - 1];
      const question = extractQuestion(lastMsg && lastMsg.content);

      console.log(`[DEBUG] Question received: "${question}"`);

      const qLower = question.toLowerCase();

      // Template matching by specificity (most specific first)
      if (qLower.match(/\b[RGHIT]\d{2,4}\b/i)) {
        result = `FRC Rule Information:\n\nThe official FRC Game Manual contains detailed rules organized by category:\n- Robot Construction Rules (R series)\n- Game Rules (G series)\n- Hardware Rules (H series)\n\nKey Points:\n- Rules change each season (2026 season is current)\n- Always verify rules with the official manual\n- Inspectors use the Game Manual as the reference\n- Teams can request rule clarifications at competitions\n\nAccess the official rules: firstinspires.org/robotics/frc`;
      } else if (qLower.includes('bumper') || qLower.includes('tampon')) {
        result = `FRC Bumper Requirements:\n\nBumper Specifications:\n- Required for all competition robots\n- 3.25 inches tall (±0.5\")\n- Mounted 0-1 inch from robot frame edges\n- Must be removable for color changes (Red/Blue alliance)\n\nConstruction:\n- Pool noodle or approved foam over aluminum frame\n- Secured with fabric/hose covering\n- Must withstand inspection push test\n\nTips:\n- Build two sets: Red and Blue\n- Test bumper durability before competition\n- Ensure quick-release mechanism for pit changes\n- Keep bumpers below horizontal plane of FRAME`;
      } else if (qLower.includes('inspect') || qLower.includes('denetim') || qLower.includes('kontrol')) {
        result = `FRC Robot Inspection Process:\n\nInspection Checklist:\n1. Robot Weight\n   - Maximum 125 lbs including battery and bumpers\n   - Bring a scale to verify\n   - Teams over limit cannot compete\n\n2. Robot Dimensions\n   - Frame perimeter: max 120 inches\n   - Height: must fit under frame extension rules\n   - Bumper coverage: must cover vulnerable components\n\n3. Electrical Systems\n   - Battery secured and protected\n   - Power distribution board (PDB) properly connected\n   - Motor controllers secured\n   - Wiring properly managed (no exposed connections)\n\n4. Safety Systems\n   - Emergency stop (E-stop) functional\n   - All rotating parts guarded\n   - No pinch points on robot\n\n5. Pneumatics (if applicable)\n   - Pressure relief valve present\n   - All connections secure\n   - Tubing in good condition\n\n6. Documentation\n   - Bring proof of legal KOP items\n   - Have part specifications ready\n   - List of motor models\n\nInspection Tips:\n- Arrive early - lines can be long\n- Have everything ready before inspection\n- Be prepared to explain non-standard parts\n- Keep a copy of Game Manual nearby\n- Inspectors appreciate organized, well-documented robots\n\nIf failed:\n- Address issues immediately in pit area\n- Re-inspect after repairs`;
      } else if (qLower.includes('motor')) {
        result = `Motor Selection for FRC Drivetrains:\n\nCommon Motor Choices:\n- CIM Motors: High torque, 1.3 hp, commonly used\n- NEO Motors (brushless): Efficient, regenerative capability, 1.3 hp\n- MiniCIM: Lighter alternative to full CIM (0.75 hp)\n- Falcon 500: Competition motor, 1.3 hp\n\nSelection Criteria:\n- Robot weight and desired speed\n- Available power budget (~30 amps per motor typical)\n- Mechanical reduction/gearing needs\n- Space constraints in chassis\n\nMost teams use 4-6 motors for drivetrain depending on design.\nConsult the Motor Specifications table in the FRC Game Manual.`;
      } else if (qLower.includes('aluminum')) {
        result = `Aluminum Frame Construction for FRC Robots:\n\n1x1 inch 6061-T6 aluminum tubing is the industry standard for FRC frames because:\n- Lightweight (reduces weight penalties)\n- Easy to machine and weld\n- Simple bolt-on component mounting\n- Affordable and readily available\n\nKey Recommendations:\n- Ensure all welded or bolted joints are properly reinforced\n- Consider using aluminum extrusions for structural support\n- Typical teams build frames in the 20-30 lbs range\n- Leave 5-10 lbs weight margin for final assembly and testing\n\nFor specific material specifications, consult the FRC Game Manual.`;
      } else if (qLower.includes('weight')) {
        result = `FRC Robot Weight Limit:\n\n**Maximum Weight: 125 lbs** (includes battery and bumpers)\n\nWeight Distribution Tips:\n- Budget breakdown: Frame (20-30 lbs), Motors (10-15 lbs), Electronics (5-10 lbs), Battery (10 lbs), Mechanism (20-30 lbs), Bumpers (10-15 lbs)\n- Leave 5-10 lbs margin for last-minute modifications\n- Lighter robots can move faster - optimize your design\n- Heavier robots may be more stable - tradeoff analysis needed\n\nAt Inspection:\n- Bring a scale to verify weight before competition\n- Teams over 125 lbs cannot compete\n- Weight is checked during robot inspection\n\nTip: Every pound matters for acceleration and speed!`;
      } else if (qLower.includes('rule')) {
        result = `FRC Rule Information:\n\nThe official FRC Game Manual contains detailed rules organized by category:\n- Robot Construction Rules (R series)\n- Game Rules (G series)\n- Hardware Rules (H series)\n\nKey Points:\n- Rules change each season (2026 season is current)\n- Always verify rules with the official manual\n- Inspectors use the Game Manual as the reference\n- Teams can request rule clarifications at competitions\n\nAccess the official rules: firstinspires.org/robotics/frc`;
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
