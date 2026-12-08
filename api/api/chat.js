const ALLOWED_ORIGINS = [
  'https://h01783632-jpg.github.io',
  'https://elshahed-ahmed-elmedabak-education-blue.vercel.app'
];
const MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-2.0-flash-lite', 'gemini-2.0-flash'];
const MAX_SYSTEM_CHARS = 12000;
const MAX_TOTAL_CHARS = 20000;
const MAX_TURNS = 8;
const LIMIT_PER_MINUTE = 12;
const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 1000) hits.clear();
  return arr.length > LIMIT_PER_MINUTE;
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  const allowed = ALLOWED_ORIGINS.includes(origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!allowed) return res.status(403).json({ error: 'origin' });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'no-key' });

  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return res.status(429).json({ error: 'rate' });

  const b = req.body || {};
  const system = typeof b.systemInstruction === 'string' ? b.systemInstruction : '';
  const turns = Array.isArray(b.contents) ? b.contents : [];
  const clean = turns.slice(-MAX_TURNS).map(t => ({
    role: t && t.role === 'model' ? 'model' : 'user',
    parts: ((t && t.parts) || []).map(p => ({ text: String((p && p.text) || '') }))
  }));
  const total = system.length + JSON.stringify(clean).length;
  if (!clean.length || system.length > MAX_SYSTEM_CHARS || total > MAX_TOTAL_CHARS) {
    return res.status(400).json({ error: 'bad-request' });
  }

  const payload = {
    systemInstruction: { parts: [{ text: system }] },
    contents: clean,
    generationConfig: { temperature: 0.2, maxOutputTokens: 600 }
  };

  for (const model of MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(payload)
      });
      if (r.ok) {
        const data = await r.json();
        const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
        if (text) return res.status(200).json({ text });
        continue;
      }
      if ([404, 429, 500, 503].includes(r.status)) continue;
      return res.status(502).json({ error: 'upstream-' + r.status });
    } catch (_) {}
  }
  return res.status(503).json({ error: 'busy' });
};
