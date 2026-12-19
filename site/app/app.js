// The Docent staff dashboard. On the project's website (or with #demo) it runs as a
// demo with a made-up HOA: without an AI key it shows the best-matching section.
const $ = (id) => document.getElementById(id);
const ROOT = new URL('../', location.href);
const DEMO = location.hash === '#demo' || location.hostname.endsWith('github.io');
const KIND = { hoa: 'association', brokerage: 'brokerage', other: '' };
let state = null;
let spaceId = null;
let lib = null;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
  return e;
}
let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3800); }
const field = (f, n) => f.elements.namedItem(n);
const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Select the text and copy it.'); } }

async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  if (DEMO) return demoApi(path, method, body);
  const res = await fetch(new URL(`api${path}`, ROOT), { method, headers: { Accept: 'application/json', ...(method !== 'GET' ? { 'X-Docent': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Something went wrong (${res.status}).`); e.status = res.status; e.data = data; throw e; }
  return data;
}

/** Draws an answer with its sources, or what to do when there isn't one. */
function renderAnswer(q) {
  if (q.status === 'answered') {
    return el('div', { class: 'answer' },
      el('p', { class: 'text', text: q.answer }),
      ...q.citations.map((c) => el('div', { class: 'source' }, el('q', {}, el('mark', { text: c.quote })), el('span', { class: 'where', text: [c.docName, [c.ref, c.title].filter(Boolean).join(' '), c.page ? `page ${c.page}` : ''].filter(Boolean).join(' · ') }))));
  }
  return el('div', { class: 'not-found' }, el('b', { text: q.status === 'error' ? 'Docent couldn\'t answer just now.' : 'Docent didn\'t find a clear answer in the documents.' }), el('p', { class: 'mute', text: q.reason ?? '' }));
}

// ---------- sign-in and loading ----------
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').hidden = true;
  try { await api('/login', { method: 'POST', body: { password: $('login-password').value } }); $('login-password').value = ''; await load(); } catch (err) { $('login-error').textContent = err.message; $('login-error').hidden = false; }
});
$('logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); location.reload(); });

async function load() {
  try { state = await api('/state'); } catch (e) {
    if (e.status === 401) {
      $('dash').hidden = true; $('login').hidden = false;
      if (e.data?.passwordSet === false) $('login-lead').textContent = 'The dashboard only opens on the computer running Docent until DOCENT_PASSWORD is set.';
      return;
    }
    return toast(e.message);
  }
  $('login').hidden = true; $('dash').hidden = false;
  $('demo-note').hidden = !DEMO;
  $('logout').hidden = DEMO || !state.setup.passwordSet;
  const notes = [!state.ai.keySet && state.ai.provider !== 'compatible' ? 'Add an AI key in Settings so Docent can write answers.' : '', !state.setup.pdf ? 'pdftotext isn\'t installed on this server, so PDFs can\'t be read yet. Word and text files work.' : ''].filter(Boolean);
  $('setup-note').hidden = DEMO || !notes.length;
  $('setup-note').textContent = notes.join(' ');
  if (!state.spaces.some((s) => s.id === spaceId)) spaceId = state.spaces[0]?.id ?? null;
  render();
}
const space = () => state.spaces.find((s) => s.id === spaceId);
function render() {
  $('space-pick').replaceChildren(...state.spaces.map((s) => el('option', { value: s.id, text: s.name, selected: s.id === spaceId })));
  $('space-pick').parentElement.hidden = !state.spaces.length;
  $('tabs').hidden = !state.spaces.length;
  renderDocs(); renderShare(); renderQuestions(); renderSettings();
  showTab();
}
$('space-pick').addEventListener('change', (e) => { spaceId = e.target.value; $('doc-view').hidden = true; $('ask-out').hidden = true; render(); });

const TABS = ['documents', 'ask', 'questions', 'settings'];
function showTab() {
  if (!state.spaces.length) { for (const t of TABS) $(t).hidden = true; $('first').hidden = false; return; }
  $('first').hidden = true;
  const t = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'documents';
  for (const x of TABS) $(x).hidden = x !== t;
  for (const a of document.querySelectorAll('#tabs a')) a.classList.toggle('on', a.dataset.tab === t);
}
addEventListener('hashchange', () => state && showTab());

$('first-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const r = await api('/spaces', { method: 'POST', body: { name: field(e.target, 'name').value, kind: field(e.target, 'kind').value } }); spaceId = r.space.id; location.hash = '#documents'; await load(); } catch (err) { $('first-error').textContent = err.message; $('first-error').hidden = false; }
});

// ---------- documents ----------
function renderDocs() {
  const docs = state.documents.filter((d) => d.spaceId === spaceId);
  $('docs').replaceChildren(...docs.map((d) => el('tr', {},
    el('td', {}, el('b', { text: d.name }), el('span', { class: 'sub', text: d.fileName })),
    el('td', { text: String(d.pages) }),
    el('td', { text: String(d.sectionCount) }),
    el('td', {}, el('select', { 'aria-label': `Who can ask about ${d.name}`, onchange: async (e) => { await api(`/documents/${d.id}`, { method: 'PUT', body: { audience: e.target.value } }); toast(e.target.value === 'staff' ? 'Only staff can ask about it now.' : 'Residents can ask about it now.'); load(); } }, el('option', { value: 'public', text: 'Everyone', selected: d.audience === 'public' }), el('option', { value: 'staff', text: 'Staff only', selected: d.audience === 'staff' }))),
    el('td', {}, el('div', { class: 'row' },
      el('button', { class: 'btn small', type: 'button', onclick: () => viewDoc(d) }, 'Sections'),
      DEMO ? null : el('a', { class: 'btn small', href: new URL(`api/documents/${d.id}/file`, ROOT).href }, 'Download'),
      el('button', { class: 'btn small danger', type: 'button', onclick: async () => { if (!confirm(`Delete ${d.name}? Docent will stop answering from it.`)) return; await api(`/documents/${d.id}`, { method: 'DELETE' }); $('doc-view').hidden = true; load(); } }, 'Delete'))))));
  if (!docs.length) $('docs').append(el('tr', {}, el('td', { colspan: '5', class: 'mute', text: 'No documents yet. Upload your declaration, bylaws, rules or policy manual.' })));
}
async function viewDoc(d) {
  const r = await api(`/documents/${d.id}/sections`);
  $('doc-title').textContent = d.name;
  $('doc-sections').replaceChildren(...r.sections.map((s) => el('div', { class: 'sec' }, el('span', { class: 'where', text: [[s.ref, s.title].filter(Boolean).join(' '), s.page ? `page ${s.page}` : ''].filter(Boolean).join(' · ') }), el('p', { text: s.text }))));
  $('doc-view').hidden = false;
  $('doc-view').scrollIntoView({ behavior: 'smooth' });
}
$('doc-close').addEventListener('click', () => { $('doc-view').hidden = true; });
$('upload-file').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (DEMO) return toast('In the demo, documents aren\'t uploaded.');
  const audience = field($('upload-form'), 'audience').value;
  const status = $('upload-status');
  status.hidden = false;
  let ok = 0;
  const errors = [];
  for (const [i, f] of files.entries()) {
    status.textContent = `Reading ${f.name} (${i + 1} of ${files.length})…`;
    try { await api(`/spaces/${spaceId}/documents`, { method: 'POST', raw: f, headers: { 'X-Filename': encodeURIComponent(f.name), 'X-Audience': audience, 'Content-Type': 'application/octet-stream' } }); ok++; } catch (err) { errors.push(`${f.name}: ${err.message}`); }
  }
  status.textContent = [ok ? `Added ${plural(ok, 'document')}.` : '', ...errors].filter(Boolean).join(' ');
  await load();
});

// ---------- ask ----------
$('ask-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button');
  btn.disabled = true; btn.textContent = 'Looking…';
  try {
    const r = await api(`/spaces/${spaceId}/ask`, { method: 'POST', body: { question: field(f, 'question').value, audience: field(f, 'audience').value } });
    $('ask-out').replaceChildren(renderAnswer(r.question));
    $('ask-out').hidden = false;
    if (!DEMO) refreshQuestions();
  } catch (err) { toast(err.message); } finally { btn.disabled = false; btn.textContent = 'Ask'; }
});
function renderShare() {
  const s = space();
  if (!s) return;
  const link = DEMO ? new URL('ask/', ROOT).href : new URL(`ask/${s.slug}/`, ROOT).href;
  $('share-lead').textContent = s.publicOn ? 'Anyone with this link can ask about the documents marked for everyone. Staff-only documents are never used there.' : 'The question page is closed. Open it in Settings when you\'re ready.';
  $('share-link').textContent = link;
  $('embed-code').textContent = `<iframe src="${link}?embed=1" title="Ask ${s.name}" style="width:100%;height:640px;border:0"></iframe>`;
}
$('copy-link').addEventListener('click', () => copy($('share-link').textContent));
$('copy-embed').addEventListener('click', () => copy($('embed-code').textContent));

// ---------- questions ----------
async function refreshQuestions() { try { state = { ...state, questions: (await api('/state')).questions }; renderQuestions(); } catch { /* shown next time */ } }
function renderQuestions() {
  const all = state.questions.filter((q) => q.spaceId === spaceId);
  const waiting = all.filter((q) => q.handoff && !q.resolved);
  $('waiting').hidden = !waiting.length;
  $('waiting').textContent = String(waiting.length);
  const answered = all.filter((q) => q.status === 'answered').length;
  $('questions-lead').textContent = all.length ? `${plural(all.length, 'question')} so far, ${answered} answered from the documents. ${waiting.length ? `${waiting.length} waiting for staff.` : 'Nothing is waiting for staff.'}` : 'Questions asked here and on the question page show up here.';
  const filter = $('q-filter').value;
  const list = filter === 'waiting' ? waiting : filter === 'unanswered' ? all.filter((q) => q.status !== 'answered') : all;
  $('q-list').replaceChildren(...list.slice(0, 200).map((q) => {
    const note = el('textarea', { 'aria-label': 'Staff note', placeholder: 'Note for the team, like how you answered', value: q.staffNote || '' });
    return el('article', { class: 'card q' },
      el('div', { class: 'head' }, el('span', { class: 'question', text: q.question }), el('span', {}, el('span', { class: `tag ${q.status}`, text: q.status === 'answered' ? 'Answered' : q.status === 'error' ? 'Error' : 'Not answered' }))),
      el('div', { class: 'meta', text: `${when(q.at)} · ${q.audience === 'public' ? 'question page' : 'staff'}` }),
      q.status === 'answered' ? renderAnswer(q) : el('p', { class: 'mute', text: q.reason }),
      q.handoff ? el('div', { class: 'contact' }, el('b', { text: 'Sent to staff: ' }), `${q.handoff.name ? `${q.handoff.name}, ` : ''}`, el('a', { href: `mailto:${q.handoff.email}`, text: q.handoff.email }), q.handoff.note ? ` · "${q.handoff.note}"` : '') : null,
      q.handoff ? el('div', { class: 'row' }, note,
        el('button', { class: 'btn small', type: 'button', onclick: async () => { await api(`/questions/${q.id}`, { method: 'PUT', body: { staffNote: note.value, resolved: !q.resolved } }); refreshQuestions(); } }, q.resolved ? 'Reopen' : 'Mark as answered')) : null);
  }));
  if (!list.length) $('q-list').append(el('p', { class: 'card mute', text: filter === 'waiting' ? 'Nothing is waiting for staff.' : 'No questions here yet.' }));
}
$('q-filter').addEventListener('change', renderQuestions);

// ---------- settings ----------
function renderSettings() {
  const s = space();
  if (!s) return;
  const f = $('space-form');
  for (const k of ['name', 'kind', 'slug', 'greeting', 'unansweredNote', 'notify', 'dailyLimit']) field(f, k).value = s[k] ?? '';
  field(f, 'examples').value = (s.examples ?? []).join('\n');
  field(f, 'publicOn').checked = s.publicOn;
  field(f, 'handoff').checked = s.handoff;
  const a = $('ai-form');
  $('ai-provider').replaceChildren(...Object.entries(state.providers).map(([k, p]) => el('option', { value: k, text: p.name, selected: k === state.ai.provider })));
  $('ai-model').value = state.ai.model;
  $('ai-model').placeholder = state.providers[state.ai.provider]?.defaultModel || 'the model\'s name';
  field(a, 'baseUrl').value = state.ai.baseUrl;
  $('ai-base-row').hidden = state.ai.provider !== 'compatible';
  $('ai-key').value = '';
  $('ai-key').placeholder = state.ai.keySet ? 'Saved. Type a new key to replace it.' : 'Your API key';
  $('ai-state').textContent = state.ai.keySet ? `A key is saved, ending in ${state.ai.keyEnds}.` : 'No key yet.';
  $('ai-server').hidden = !state.ai.fromServer;
  for (const x of a.elements) x.disabled = state.ai.fromServer && x.tagName !== 'BUTTON';
}
$('ai-provider').addEventListener('change', (e) => { $('ai-base-row').hidden = e.target.value !== 'compatible'; $('ai-model').placeholder = state.providers[e.target.value]?.defaultModel || 'the model\'s name'; });
$('space-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('space-error').hidden = true;
  const body = Object.fromEntries(['name', 'kind', 'slug', 'greeting', 'unansweredNote', 'notify'].map((k) => [k, field(f, k).value]));
  Object.assign(body, { examples: field(f, 'examples').value.split('\n'), publicOn: field(f, 'publicOn').checked, handoff: field(f, 'handoff').checked, dailyLimit: Number(field(f, 'dailyLimit').value) });
  try { await api(`/spaces/${spaceId}`, { method: 'PUT', body }); toast('Saved.'); await load(); } catch (err) { $('space-error').textContent = err.message; $('space-error').hidden = false; }
});
$('space-delete').addEventListener('click', async () => {
  const s = space();
  if (!confirm(`Delete ${s.name}, its documents and its questions? This can't be undone.`)) return;
  await api(`/spaces/${s.id}`, { method: 'DELETE' });
  spaceId = null; await load();
});
$('new-space-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const r = await api('/spaces', { method: 'POST', body: { name: field(e.target, 'name').value, kind: field(e.target, 'kind').value } }); spaceId = r.space.id; e.target.reset(); location.hash = '#documents'; await load(); } catch (err) { toast(err.message); }
});
$('ai-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('ai-error').hidden = true;
  try { await api('/settings', { method: 'PUT', body: { ai: { provider: field(f, 'provider').value, model: field(f, 'model').value, baseUrl: field(f, 'baseUrl').value, key: field(f, 'key').value } } }); toast('Saved.'); await load(); } catch (err) { $('ai-error').textContent = err.message; $('ai-error').hidden = false; }
});
$('ai-test').addEventListener('click', async () => {
  const r = await api('/settings/test', { method: 'POST' });
  toast(r.ok ? 'The AI service answered. You\'re set.' : r.error);
});

// ---------- demo ----------
let demo = null;
async function demoApi(path, method, body) {
  if (!demo) {
    demo = await (await fetch(new URL('demo/oak-ridge.json', ROOT))).json();
    lib = await import(new URL('lib/search.js', ROOT).href);
  }
  const copyOf = () => JSON.parse(JSON.stringify(demo.state));
  if (path === '/state') return copyOf();
  let m;
  if ((m = /^\/documents\/(\w+)\/sections$/.exec(path))) return { sections: demo.sections.filter((s) => s.docId === m[1]) };
  if ((m = /^\/documents\/(\w+)$/.exec(path)) && method === 'PUT') { const d = demo.state.documents.find((x) => x.id === m[1]); d.audience = body.audience; return { document: d }; }
  if (/^\/spaces\/\w+\/ask$/.test(path)) {
    const docs = demo.state.documents.filter((d) => body.audience === 'staff' || d.audience === 'public').map((d) => d.id);
    const hits = lib.search(lib.makeIndex(demo.sections.filter((s) => docs.includes(s.docId))), body.question, { limit: 1 });
    const s = hits[0]?.item;
    const q = s
      ? { id: String(Date.now()), spaceId, at: new Date().toISOString(), audience: body.audience, question: body.question, status: 'answered', answer: 'In the demo there\'s no AI key, so here is the section that best matches your question. With a key, Docent writes a short answer and quotes the exact words.', citations: [{ docName: s.docName, ref: s.ref, title: s.title, page: s.page, quote: s.text.replace(/\s+/g, ' ').trim().slice(0, 320) }] }
      : { id: String(Date.now()), spaceId, at: new Date().toISOString(), audience: body.audience, question: body.question, status: 'unanswered', answer: '', citations: [], reason: 'Nothing in the documents matched the question.' };
    demo.state.questions.unshift(q);
    return { question: q };
  }
  if ((m = /^\/questions\/(\w+)$/.exec(path))) { const q = demo.state.questions.find((x) => x.id === m[1]); Object.assign(q, body); return { question: q }; }
  throw new Error('In the demo, settings and documents aren\'t changed.');
}

load();
