// Supabase storage layer. Optional: if SUPABASE_URL / SUPABASE_SERVICE_KEY are missing,
// the app still works and simply does not save anything.

const enabled = () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);

let client;
function sb() {
  if (!client) {
    const { createClient } = require('@supabase/supabase-js');
    client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false }
    });
  }
  return client;
}

function check({ error }) {
  if (error) throw new Error(error.message);
}

// Saves a document and its analysis. The id is the same docId the browser uses.
async function saveAnalysis({ id, name, kind, mime, sizeBytes, truncated, provider, model, analysis }) {
  if (!enabled()) return;
  const a = analysis || {};
  check(await sb().from('documents').insert({
    id, name, kind, mime: mime || null, size_bytes: sizeBytes ?? null, truncated: Boolean(truncated)
  }));
  check(await sb().from('analyses').insert({
    document_id: id,
    provider,
    model,
    document_type: a.document_type || null,
    title: a.title || null,
    language: a.language || null,
    tone: a.tone || null,
    summary: a.summary || null,
    key_points: a.key_points || [],
    entities: a.entities || {},
    action_items: a.action_items || [],
    key_fields: a.key_fields || {},
    suggested_questions: a.suggested_questions || []
  }));
}

async function saveExchange(documentId, question, answer) {
  if (!enabled()) return;
  check(await sb().from('messages').insert([
    { document_id: documentId, role: 'user', content: question },
    { document_id: documentId, role: 'model', content: answer }
  ]));
}

async function listDocuments(limit = 20) {
  if (!enabled()) return [];
  const { data, error } = await sb().from('document_overview')
    .select('*').order('created_at', { ascending: false }).limit(limit);
  check({ error });
  return data;
}

async function getDocument(id) {
  if (!enabled()) return null;
  const { data: doc, error } = await sb().from('documents').select('*').eq('id', id).maybeSingle();
  check({ error });
  if (!doc) return null;
  const analysis = await sb().from('analyses').select('*').eq('document_id', id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  check(analysis);
  const messages = await sb().from('messages').select('role, content, created_at')
    .eq('document_id', id).order('created_at', { ascending: true });
  check(messages);
  return { document: doc, analysis: analysis.data, messages: messages.data };
}

async function deleteDocument(id) {
  if (!enabled()) return;
  check(await sb().from('documents').delete().eq('id', id)); // analyses + messages cascade
}

module.exports = { enabled, saveAnalysis, saveExchange, listDocuments, getDocument, deleteDocument };
