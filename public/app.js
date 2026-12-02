const $ = id => document.getElementById(id);
const state = { file: null, docId: null, history: [], busy: false, timer: null };

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
const arr = v => (Array.isArray(v) ? v.map(x => (typeof x === 'object' ? JSON.stringify(x) : String(x))).filter(Boolean) : []);

async function api(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
  return data;
}

// ---- status / busy state ----------------------------------------------------------------------
function setDisabled(d) { ['go', 'sample', 'ask'].forEach(id => ($(id).disabled = d)); }
function startBusy(label) {
  state.busy = true; setDisabled(true);
  const t0 = Date.now();
  const tick = () => ($('status').textContent = label + ' ' + Math.floor((Date.now() - t0) / 1000) + 's');
  tick(); state.timer = setInterval(tick, 1000);
}
function stopBusy(msg) {
  clearInterval(state.timer); state.busy = false; setDisabled(false);
  $('status').textContent = msg || '';
}

// ---- input ----------------------------------------------------------------------------------
function setFile(f) {
  state.file = f || null;
  $('fname').textContent = f ? '📎 ' + f.name : '';
  if (f) $('text').value = '';
}
$('drop').onclick = () => $('file').click();
$('drop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') $('file').click(); };
$('file').onchange = e => setFile(e.target.files[0]);
['dragenter', 'dragover'].forEach(ev => $('drop').addEventListener(ev, e => { e.preventDefault(); $('drop').classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => $('drop').addEventListener(ev, e => { e.preventDefault(); $('drop').classList.remove('over'); }));
$('drop').addEventListener('drop', e => setFile(e.dataTransfer.files[0]));
$('text').oninput = () => { if ($('text').value && state.file) setFile(null); };

// ---- rendering --------------------------------------------------------------------------------
function listOf(items) {
  if (!items.length) return el('div', 'None found', 'empty');
  const ul = el('ul');
  items.forEach(i => ul.appendChild(el('li', i)));
  return ul;
}
function chipsOf(items) {
  if (!items.length) return el('div', 'None found', 'empty');
  const box = el('div');
  items.forEach(i => box.appendChild(el('span', i, 'chip')));
  return box;
}

function renderAnalysis(a) {
  $('meta').replaceChildren(...[a.document_type, a.title, a.language, a.tone].filter(Boolean).map(t => el('span', String(t), 'chip')));
  $('summary').textContent = a.summary ? String(a.summary) : 'No summary returned.';
  $('points').replaceChildren(listOf(arr(a.key_points)));
  $('actions').replaceChildren(listOf(arr(a.action_items)));

  const kv = a.key_fields && typeof a.key_fields === 'object' ? Object.entries(a.key_fields) : [];
  if (kv.length) {
    const table = el('table');
    kv.forEach(([k, v]) => {
      const tr = el('tr');
      tr.append(el('td', k), el('td', typeof v === 'object' ? JSON.stringify(v) : String(v)));
      table.appendChild(tr);
    });
    $('fields').replaceChildren(table);
  } else {
    $('fields').replaceChildren(el('div', 'None found', 'empty'));
  }

  const ent = a.entities || {};
  const labels = { people: 'People', organizations: 'Organizations', dates: 'Dates', amounts: 'Amounts', locations: 'Locations', contacts: 'Contacts' };
  $('entities').replaceChildren(...Object.entries(labels).map(([key, label]) => {
    const items = arr(ent[key]);
    const card = el('div', null, 'card');
    card.append(el('h2', label + ' (' + items.length + ')'), chipsOf(items));
    return card;
  }));
  $('json').textContent = JSON.stringify(a, null, 2);

  const sg = $('suggest');
  sg.replaceChildren();
  arr(a.suggested_questions).slice(0, 4).forEach(q => {
    const b = el('button', q);
    b.onclick = () => { showTab('ask'); ask(q); };
    sg.appendChild(b);
  });
}

function showTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $('p-analysis').hidden = name !== 'analysis';
  $('p-ask').hidden = name !== 'ask';
}
document.querySelectorAll('.tab').forEach(t => (t.onclick = () => showTab(t.dataset.tab)));

// ---- actions ------------------------------------------------------------------------------------
async function analyse() {
  if (state.busy) return;
  if (!state.file && !$('text').value.trim()) { $('status').textContent = 'Upload a file or paste some text first.'; return; }
  const fd = new FormData();
  if (state.file) fd.append('file', state.file);
  else fd.append('text', $('text').value);
  startBusy('AI is reading your document…');
  try {
    const data = await api('/api/analyze', { method: 'POST', body: fd });
    state.docId = data.docId;
    state.history = [];
    $('chat').replaceChildren();
    renderAnalysis(data.analysis);
    $('empty').hidden = true;
    $('results').hidden = false;
    showTab('analysis');
    stopBusy('Done · ' + data.provider + ' ' + data.model + (data.truncated ? ' · long document was shortened' : ''));
  } catch (e) {
    stopBusy('Error: ' + e.message);
  }
}

function addMsg(role, text, cls) {
  const m = el('div', text, 'msg ' + role + (cls ? ' ' + cls : ''));
  $('chat').appendChild(m);
  $('chat').scrollTop = $('chat').scrollHeight;
  return m;
}

async function ask(question) {
  const q = (question || $('q').value).trim();
  if (!q || !state.docId || state.busy) return;
  $('q').value = '';
  $('suggest').hidden = true;
  addMsg('user', q);
  const pending = addMsg('model', 'Thinking…', 'pending');
  state.busy = true; setDisabled(true);
  try {
    const data = await api('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docId: state.docId, question: q, history: state.history.slice(-10) })
    });
    pending.textContent = data.answer || '(empty answer)';
    pending.classList.remove('pending');
    state.history.push({ role: 'user', text: q }, { role: 'model', text: data.answer });
  } catch (e) {
    pending.textContent = 'Error: ' + e.message;
    pending.classList.replace('pending', 'err');
  }
  state.busy = false; setDisabled(false);
  $('chat').scrollTop = $('chat').scrollHeight;
}

$('go').onclick = analyse;
$('ask').onclick = () => ask();
$('q').onkeydown = e => { if (e.key === 'Enter') ask(); };
$('clear').onclick = () => {
  setFile(null); $('file').value = ''; $('text').value = '';
  state.docId = null; state.history = [];
  $('results').hidden = true; $('empty').hidden = false; $('status').textContent = '';
};
$('sample').onclick = () => {
  setFile(null); $('file').value = '';
  $('text').value = 'INVOICE INV-2026-0412. Issued 14 March 2026 by Orion Software Pvt Ltd, Pune, India, to Brightpath Finance. Billing contact: Meera Kulkarni, accounts@orionsoft.example, +91 98765 43210. Items: Document automation licence, Q1 2026: Rs 1,00,000. Onboarding and training: Rs 10,000. GST at 18%: Rs 22,000. Total due: Rs 1,32,000. Payment must reach us by 30 April 2026; a late fee of 2% applies to overdue payments. The purchase order was approved by Rahul Deshmukh on 2 March 2026. Please confirm receipt of this invoice by replying to this email.';
  analyse();
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('json').textContent); $('copy').textContent = 'Copied'; }
  catch (e) { $('copy').textContent = 'Copy failed'; }
  setTimeout(() => ($('copy').textContent = 'Copy JSON'), 2000);
};

(async function init() {
  try {
    const h = await api('/api/health');
    $('badge').textContent = h.provider + ' · ' + h.model;
    $('warn').hidden = h.keyConfigured;
  } catch (e) {
    $('badge').textContent = 'server offline';
  }
})();
