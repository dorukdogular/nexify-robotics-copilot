require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(__dirname));

// --- LOAD SMART CHUNKS ---
let chunks = [];
try {
  chunks = JSON.parse(fs.readFileSync("smart_chunks.json", "utf8"));
  console.log(`Loaded ${chunks.length} smart chunks.`);
} catch (e) {
  console.error("Failed to load smart_chunks.json:", e);
}

// --- SEARCH LOGIC ---
const BILINGUAL_MAP = {
  'puan': 'score point points scoring',
  'otonom': 'autonomous auto otonom period',
  'şasi': 'frame perimeter chassis bumper şasi structure',
  'motor': 'motor actuator torque power cim kraken falcon rev',
  'tırmanma': 'climb level rung tower tırmanma endgame stage',
  'ceza': 'penalty foul violation kart card ceza technical yellow red',
  'robot': 'robot robotik construction rules inspection',
  'boyut': 'size dimension weight limit expansion boyut volume',
  'ittifak': 'alliance ittifak'
};

function getSearchScore(chunkText, query) {
  const queryLower = query.toLowerCase();
  const textLower = chunkText.toLowerCase();
  let score = 0;
  if (textLower.includes(queryLower)) score += 500;
  const ruleMatch = query.toUpperCase().match(/\b([RGHIT]\d{2,4})\b/);
  if (ruleMatch && textLower.includes(ruleMatch[1].toLowerCase())) score += 2000;
  const words = queryLower.split(/\W+/).filter(w => w.length >= 2);
  words.forEach(word => {
    if (textLower.includes(word)) score += 50;
    for (const [tr, en] of Object.entries(BILINGUAL_MAP)) {
      if (word.includes(tr) || tr.includes(word)) {
        en.split(' ').forEach(token => {
          if (textLower.includes(token)) score += 40;
        });
      }
    }
  });
  return score;
}

const fetchWithRetry = async (url, options, retries = 2) => {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);
      if (response.status === 429) {
        console.warn(`[Retry] 429 hit, attempt ${i + 1}/${retries}. Waiting...`);
        await new Promise(res => setTimeout(res, 1000 * (i + 1)));
        continue;
      }
      return response;
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(res => setTimeout(res, 1000));
    }
  }
};

app.post('/ask', async (req, res) => {
  try {
    let { question, lang } = req.body;
    const targetLang = (lang && lang.toLowerCase().startsWith('tr')) ? 'Turkish' : 'English';
    const forbiddenLang = (targetLang === 'Turkish') ? 'English' : 'Turkish';
    const langLabel = (targetLang === 'Turkish') ? 'TÜRKÇE' : 'ENGLISH';

    // STEP 1: PURE TRANSLATION PASS (Mistral is faster for this)
    console.log(`[Step 1] Normalizing to ${targetLang}...`);
    try {
      const transResponse = await fetchWithRetry("https://text.pollinations.ai/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            { role: "system", content: `You are a translator. Translate this FRC question to pure ${targetLang}. REMOVE any ${forbiddenLang} words. Keep Rule IDs (R101). ONLY output the translation.` },
            { role: "user", content: question }
          ],
          model: "mistral", temperature: 0
        })
      });
      if (transResponse && transResponse.ok) {
        let translated = await transResponse.text();
        // Check if raw text is JSON and extract
        if (translated.trim().startsWith('{')) {
          try { translated = JSON.parse(translated).content || translated; } catch (e) { }
        }
        if (translated && translated.length > 2) {
          question = translated.trim();
          console.log("[Step 1] Success");
        }
      }
    } catch (e) { console.error("[Step 1] Error:", e.message); }

    const searchQuestion = question.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g, "").replace(/\s{2,}/g, " ").trim();

    console.log("[Step 2] Searching Knowledge Base...");
    const ranked = chunks
      .map(c => ({ ...c, searchScore: getSearchScore(c.text, searchQuestion) }))
      .sort((a, b) => b.searchScore - a.searchScore)
      .slice(0, 15);

    const contextBody = ranked.map((c) => `${c.text}`).join('\n\n');

    const systemPromptTr = `SEN BİR FRC ROBOTİK UZMANISIN.
SADECE TÜRKÇE CEVAP VERECEKSİN. İNGİLİZCE KESİNLİKLE YASAKTIR.
ASLA JSON VEYA ROLE GÖNDERME. SADECE DÜZ METİN.
DOĞRUDAN CEVAP VER. KURAL NUMARALARINI BELİRT (R101 GİBİ).`.trim();

    const systemPromptEn = `YOU ARE AN FRC EXPERT.
RESPOND ONLY IN ENGLISH. TURKISH IS STRICTLY FORBIDDEN.
NO JSON, NO ROLE HEADERS. PLAIN TEXT ONLY.
ANSWER DIRECTLY. CITE RULES (LIKE R101).`.trim();

    console.log("[Step 3] Generating final response...");
    const aiResponse = await fetchWithRetry("https://text.pollinations.ai/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: (targetLang === 'Turkish' ? systemPromptTr : systemPromptEn) },
          { role: "user", content: (targetLang === 'Turkish' ? `Dökümanlar:\n${contextBody}\n\nSoru: ${question}` : `Context:\n${contextBody}\n\nQuestion: ${question}`) }
        ],
        model: "openai", temperature: 0
      })
    });

    if (!aiResponse || !aiResponse.ok) {
      const st = aiResponse ? aiResponse.status : 'offline';
      throw new Error(st === 429 ? "AI servisi şu an yoğun (429). Lütfen 10 saniye sonra tekrar dene." : `AI servisi çevrimdışı (${st})`);
    }

    let raw = await aiResponse.text();
    console.log("[AI DEBUG] Raw Response Start:", raw.trim().substring(0, 100));

    // REINFORCED JSON LEAKAGE TRAP
    const isJsonLeak = (text) => {
      const t = text.trim();
      const hasIndicators = t.includes('"role":') || t.includes('"reasoning_content":') || t.includes('"content":') || t.includes('"choices":');
      const hasBraces = t.startsWith('{') || t.startsWith('```json') || (t.includes('{') && t.includes('}'));
      return hasIndicators && hasBraces;
    };

    if (isJsonLeak(raw)) {
      console.error("[TRAP TRIGGERED] Leak blocked.");
      const validationError = (targetLang === 'Turkish')
        ? "Sistem karma dil kullanımından dolayı teknik bir hata verdi. Lütfen sorunuzu sadece Türkçe veya sadece İngilizce yazın."
        : "Technical error due to mixed language. Please use only one language.";
      throw new Error(validationError);
    }

    const nuclearClean = (text) => {
      let clean = text;
      // Aggressive JSON scan
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]);
          clean = parsed.content || (parsed.choices && parsed.choices[0]?.message?.content) || parsed.message || clean;
        } catch (e) {
          // If not perfect JSON, strip keys manually
          clean = text.replace(/\{"role":.*?"content":/gs, '')
            .replace(/"content":\s*"/g, '')
            .replace(/"\s*\}$/g, '');
        }
      }

      return String(clean)
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"')
        .replace(/["{}]+/g, ' ')
        .replace(/\b(assistant|user|system|role|content)\b/gi, '')
        .trim();
    };

    let answer = nuclearClean(raw);

    if (targetLang === 'Turkish') {
      answer = answer.replace(/\b(?!(?:R|G|H|I|T)\d{2,4}\b)[a-zA-Z]{4,}\b/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }

    if (!answer || answer.length < 10) answer = (targetLang === 'Turkish') ? "Üzgünüm, şu an yanıt oluşturulamadı." : "Sorry, I couldn't generate a response.";

    res.json({
      answer: answer,
      usedChunks: ranked.slice(0, 5).map(c => ({ source: c.source, page: c.page }))
    });

  } catch (error) {
    console.error("Ask Error Detail:", error.message);
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Nexify Ultra-Clean Server running on http://localhost:${PORT}`);
});
