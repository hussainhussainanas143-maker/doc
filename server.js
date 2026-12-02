require('dotenv').config({ override: true }); // .env wins over stale system variables
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const ai = require('./ai');
const db = require('./db');

const PORT = process.env.PORT || 3000;
const MAX_TEXT_CHARS = 300000;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const TEXT_EXT = /\.(txt|md|csv|json|log|html?|xml)$/i;

const ANALYZE_PROMPT = `Analyse the document and return ONLY a valid JSON object (no markdown fences, no commentary) with exactly this shape:
{
  "document_type": "e.g. invoice, resume, contract, report, letter, article",
  "title": "document title or a short description",
  "language": "language of the document",
  "tone": "e.g. formal, urgent, friendly, neutral",
  "summary": "2-4 sentence summary",
  "key_points": ["the most important points"],
  "entities": { "people": [], "organizations": [], "dates": [], "amounts": [], "locations": [], "contacts": [] },
  "action_items": ["tasks, deadlines or follow-ups mentioned"],
  "key_fields": { "label": "value" },
  "suggested_questions": ["three useful questions a reader could ask about this document"]
}
Rules: use only information in the document; use empty arrays, empty strings or an empty object when something is absent; never invent values.
"contacts" means emails and phone numbers. "key_fields" holds the main labelled values (for example invoice number, total due, candidate name, contract term).`;

// ---- in-memory document store: upload once, ask many questions ------------------------------------
const TTL_MS = 30 * 60 * 1000;
const MAX_DOCS = 50;
const store = new Map();

function saveDoc(doc, name, id = crypto.randomUUID()) {
  if (store.size >= MAX_DOCS) store.delete(store.keys().next().value);
  store.set(id, { doc, name, expires: Date.now() + TTL_MS });
  return id;
}
function getDoc(id) {
  const entry = store.get(id);
  if (!entry || entry.expires < Date.now()) {
    store.delete(id);
    throw ai.userError(410, 'This session expired. Please analyse the document again.');
  }
  entry.expires = Date.now() + TTL_MS;
  return entry.doc;
}
setInterval(() => { for (const [id, e] of store) if (e.expires < Date.now()) store.delete(id); }, 5 * 60 * 1000).unref();

// ---- helpers -----------------------------------------------------------------------------------
function readUpload(req) {
  const f = req.file;
  if (f) {
    const mime = f.mimetype;
    if (/\.pdf$/i.test(f.originalname) || mime === 'application/pdf') {
      return { name: f.originalname, kind: 'pdf', mime: 'application/pdf', data: f.buffer.toString('base64') };
    }
    if (IMAGE_TYPES.has(mime)) {
      return { name: f.originalname, kind: 'image', mime, data: f.buffer.toString('base64') };
    }
    if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXT.test(f.originalname)) {
      return { name: f.originalname, kind: 'text', text: f.buffer.toString('utf8').slice(0, MAX_TEXT_CHARS) };
    }
    throw ai.userError(400, 'Unsupported file type. Use a PDF, an image (PNG/JPG/GIF/WebP) or a text file.');
  }
  const text = ((req.body && req.body.text) || '').trim();
  if (!text) throw ai.userError(400, 'Upload a file or paste some text first.');
  return { name: 'Pasted text', kind: 'text', text: text.slice(0, MAX_TEXT_CHARS) };
}

// Saving to Supabase must never break the main feature, so errors are only logged.
const safely = (label, promise) => promise.catch(e => console.warn(`Supabase (${label}) failed: ${e.message}`));

function requireKey() {
  if (!ai.hasKey()) {
    throw ai.userError(500, `The server has no ${ai.KEY_VAR}. Add it to the .env file (get one at ${ai.KEY_URL}) and restart.`);
  }
}

function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new SyntaxError('Model did not return JSON');
  return JSON.parse(text.slice(start, end + 1));
}

function fail(res, err) {
  console.error(err);
  let status = 500;
  let message = 'Something went wrong. Please try again.';
  if (err.code === 'LIMIT_FILE_SIZE') {
    status = 413; message = 'File is too large (max 10 MB).';
  } else if (err.userError) {
    status = err.status; message = err.message;
  } else if (err instanceof SyntaxError) {
    message = 'The AI answer could not be read. Please try again.';
  } else if (typeof err.status === 'number' && err.status >= 400) {
    if ([401, 403].includes(err.status) || /API key not valid/i.test(String(err.message))) {
      message = `The ${ai.KEY_VAR} in .env is invalid. Create a new key at ${ai.KEY_URL}.`;
    } else if (err.status === 429) {
      status = 429; message = 'AI rate limit reached. Wait a minute and try again.';
    } else {
      status = err.status; message = 'AI service error: ' + String(err.message).slice(0, 300);
    }
  }
  res.status(status).json({ error: message });
}

// ---- routes -----------------------------------------------------------------------------------
const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

app.get('/api/health', (req, res) => {
  res.json({ provider: ai.PROVIDER, model: ai.MODEL, keyConfigured: ai.hasKey(), supabase: db.enabled() });
});

// Step 1: read the document and analyse it
app.post('/api/analyze', upload.single('file'), async (req, res) => {
  try {
    requireKey();
    const raw = readUpload(req);
    const doc = await ai.prepareDocument(raw);
    const text = await ai.chat({ doc, turns: [{ role: 'user', text: ANALYZE_PROMPT }], json: true });
    const analysis = parseJson(text);
    const docId = crypto.randomUUID();
    saveDoc(doc, raw.name, docId);
    await safely('save analysis', db.saveAnalysis({
      id: docId, name: raw.name, kind: raw.kind, mime: raw.mime || 'text/plain',
      sizeBytes: req.file ? req.file.size : Buffer.byteLength(raw.text || ''),
      truncated: doc.truncated, provider: ai.PROVIDER, model: ai.MODEL, analysis
    }));
    res.json({ docId, name: raw.name, provider: ai.PROVIDER, model: ai.MODEL, truncated: Boolean(doc.truncated), analysis });
  } catch (err) { fail(res, err); }
});

// Step 2: ask questions about the same document (the server remembers it, so no re-upload)
app.post('/api/ask', async (req, res) => {
  try {
    requireKey();
    const { docId, question, history } = req.body || {};
    const q = String(question || '').trim();
    if (!q) throw ai.userError(400, 'Type a question first.');
    if (q.length > 1000) throw ai.userError(400, 'Question is too long (max 1000 characters).');
    const doc = getDoc(String(docId || ''));

    let turns = (Array.isArray(history) ? history : [])
      .slice(-10)
      .filter(t => t && (t.role === 'user' || t.role === 'model') && typeof t.text === 'string')
      .map(t => ({ role: t.role, text: t.text.slice(0, 4000) }));
    while (turns.length && turns[0].role !== 'user') turns.shift();
    turns.push({ role: 'user', text: q });

    const answer = await ai.chat({ doc, turns });
    await safely('save messages', db.saveExchange(String(docId), q, answer));
    res.json({ answer });
  } catch (err) { fail(res, err); }
});

// Saved history (needs Supabase)
const UUID = /^[0-9a-f-]{36}$/i;
// These routes expose everyone's saved documents, so on a public site they are locked behind a
// secret. Set ADMIN_TOKEN in .env / hosting settings and send it as the "x-admin-token" header.
function requireAdmin(req, res, next) {
  const token = process.env.ADMIN_TOKEN;
  if (!token || req.get('x-admin-token') !== token) return res.status(403).json({ error: 'Forbidden.' });
  next();
}
app.get('/api/documents', requireAdmin, async (req, res) => {
  try { res.json({ enabled: db.enabled(), documents: await db.listDocuments() }); } catch (err) { fail(res, err); }
});
app.get('/api/documents/:id', requireAdmin, async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) throw ai.userError(400, 'Invalid document id.');
    const found = await db.getDocument(req.params.id);
    if (!found) throw ai.userError(404, 'Document not found.');
    res.json(found);
  } catch (err) { fail(res, err); }
});
app.delete('/api/documents/:id', requireAdmin, async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) throw ai.userError(400, 'Invalid document id.');
    await db.deleteDocument(req.params.id);
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

app.listen(PORT, () => {
  console.log(`DocReader AI running at http://localhost:${PORT} (${ai.PROVIDER}: ${ai.MODEL})`);
  console.log(db.enabled() ? 'Supabase: saving documents, analyses and chats.' : 'Supabase: not configured (nothing is saved). See supabase/schema.sql.');
  if (!ai.hasKey()) console.warn(`WARNING: ${ai.KEY_VAR} is empty. Add your key to .env and restart. Get one at ${ai.KEY_URL}`);
});
