// Vercel Serverless Function — POST /api/gemini
// Keeps the Gemini API key server-side only. It is read from an
// environment variable and NEVER sent to, or visible in, the browser.
//
// Setup:
//   1. In the Vercel dashboard → your project → Settings → Environment
//      Variables, add:  GEMINI_API_KEY = <your key>
//   2. Redeploy. That's it — no key ever ships in the frontend bundle.

const MODEL = 'gemini-flash-latest';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const SYSTEM_PROMPT =
  'You are a concise, helpful AI assistant embedded in an Uchiha Itachi / ' +
  'Sharingan themed portfolio website. Keep replies focused and not overly ' +
  'long unless asked.';

const MAX_HISTORY_MESSAGES = 20; // basic abuse/cost guard
const MAX_MESSAGE_LENGTH = 4000;

module.exports = async (req, res) => {
  // Basic CORS lockdown: same-origin only. Adjust if you need cross-origin access.
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: 'Server is missing GEMINI_API_KEY.' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const clientHistory = Array.isArray(body.history) ? body.history : [];

  if (!message) {
    res.status(400).json({ error: 'Missing "message".' });
    return;
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    res.status(400).json({ error: 'Message too long.' });
    return;
  }

  // Re-validate/shape history defensively — never trust the client blindly.
  const history = clientHistory
    .filter(m => m && (m.role === 'user' || m.role === 'model') && Array.isArray(m.parts))
    .slice(-MAX_HISTORY_MESSAGES)
    .map(m => ({
      role: m.role,
      parts: m.parts
        .filter(p => p && typeof p.text === 'string')
        .map(p => ({ text: p.text.slice(0, MAX_MESSAGE_LENGTH) }))
    }));

  const contents = [...history, { role: 'user', parts: [{ text: message }] }];

  try {
    const upstream = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents,
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        generationConfig: { maxOutputTokens: 1024 }
      })
    });

    const data = await upstream.json();

    if (!upstream.ok) {
      const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${upstream.status}`;
      res.status(upstream.status).json({ error: msg });
      return;
    }

    const reply = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
    if (!reply) {
      res.status(502).json({ error: 'No response returned from model.' });
      return;
    }

    res.status(200).json({ reply });
  } catch (err) {
    res.status(502).json({ error: `Upstream request failed: ${err.message}` });
  }
};