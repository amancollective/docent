// The public question page: /ask/<name>/. Residents and agents ask; answers come
// only from documents marked for everyone. On the project's website it runs as a demo.
const $ = (id) => document.getElementById(id);
const DEMO = location.hostname.endsWith('github.io') || /(^|[?#&])demo\b/.test(location.search + location.hash);
const ROOT = new URL(DEMO ? '../' : '../../', location.href);
const slug = DEMO ? 'demo' : location.pathname.split('/').filter(Boolean).at(-1);
const EMBED = new URLSearchParams(location.search).has('embed');
const KIND = { hoa: 'Homeowners association', brokerage: 'Real estate brokerage', other: '' };
let last = null;
let demo = null;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
  return e;
}
async function api(path, body) {
  if (DEMO) return demoApi(path, body);
  const res = await fetch(new URL(`api/public/${slug}${path}`, ROOT), body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Docent': '1' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Try again in a minute.'); e.status = res.status; e.data = data; throw e; }
  return data;
}

function showAnswer(q) {
  const out = $('out');
  if (q.status === 'answered') {
    out.replaceChildren(el('div', { class: 'answer' },
      el('p', { class: 'text', text: q.answer }),
      ...q.citations.map((c) => el('div', { class: 'source' }, el('q', {}, el('mark', { text: c.quote })), el('span', { class: 'where', text: [c.docName, [c.ref, c.title].filter(Boolean).join(' '), c.page ? `page ${c.page}` : ''].filter(Boolean).join(' · ') })))));
  } else {
    out.replaceChildren(el('div', { class: 'not-found' }, el('b', { text: 'The documents don\'t clearly answer that.' }), el('p', { class: 'mute', text: q.handoff ? 'Rather than guess, Docent can pass your question to staff.' : 'Try asking another way, or contact the office.' })));
  }
  out.hidden = false;
  const staff = $('staff-form');
  staff.hidden = !q.handoff;
  if (q.handoff) { staff.elements.namedItem('question').value = last?.question ?? ''; $('staff-note').textContent = q.note || ''; }
  $('staff-sent').hidden = true;
}

async function init() {
  if (EMBED) document.body.classList.add('embed');
  let info;
  try { info = await api(''); } catch { $('closed').hidden = false; $('head').hidden = true; return; }
  document.title = `Ask ${info.name}`;
  $('name').textContent = `Ask ${info.name}`;
  $('kind').textContent = KIND[info.kind] ?? '';
  $('greeting').textContent = info.greeting || 'Ask about the rules and documents. Every answer shows the section it comes from.';
  $('ask-form').hidden = false;
  $('examples').replaceChildren(...(info.examples ?? []).map((x) => el('button', { type: 'button', text: x, onclick: () => { $('q').value = x; $('ask-form').requestSubmit(); } })));
  $('docs-line').textContent = info.documents?.length ? `Answers come from: ${info.documents.join(', ')}.` : '';
  if (DEMO) $('greeting').textContent += ' This is a demo: without an AI key it shows the section that best matches.';
}

$('ask-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const question = $('q').value.trim();
  if (!question) return;
  const btn = e.target.querySelector('button');
  btn.disabled = true; btn.textContent = 'Looking…';
  try { last = { ...(await api('/ask', { question })), question }; showAnswer(last); } catch (err) {
    $('out').replaceChildren(el('p', { class: 'error', text: err.message }));
    $('out').hidden = false;
    if (err.data?.handoff) { last = { question }; $('staff-form').hidden = false; $('staff-form').elements.namedItem('question').value = question; }
  } finally { btn.disabled = false; btn.textContent = 'Ask'; }
});
$('staff-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('staff-error').hidden = true;
  const question = f.elements.namedItem('question').value;
  try {
    await api('/handoff', { id: last?.id && question === last.question ? last.id : undefined, question, name: f.elements.namedItem('name').value, email: f.elements.namedItem('email').value });
    f.hidden = true; $('staff-sent').hidden = false;
  } catch (err) { $('staff-error').textContent = err.message; $('staff-error').hidden = false; }
});

async function demoApi(path, body) {
  if (!demo) {
    demo = await (await fetch(new URL('demo/oak-ridge.json', ROOT))).json();
    const lib = await import(new URL('lib/search.js', ROOT).href);
    const pub = demo.state.documents.filter((d) => d.audience === 'public').map((d) => d.id);
    demo.index = lib.makeIndex(demo.sections.filter((s) => pub.includes(s.docId)));
    demo.search = lib.search;
  }
  const s = demo.state.spaces[0];
  if (path === '') return { name: s.name, kind: s.kind, greeting: s.greeting, examples: s.examples, handoff: true, documents: demo.state.documents.filter((d) => d.audience === 'public').map((d) => d.name) };
  if (path === '/handoff') { if (!/@/.test(body.email)) throw new Error('Enter an email address so staff can answer you.'); return { ok: true }; }
  const hit = demo.search(demo.index, body.question, { limit: 1 })[0]?.item;
  if (!hit) return { id: 'x', status: 'unanswered', handoff: true, note: s.unansweredNote };
  return { id: 'x', status: 'answered', answer: 'This section best matches your question. With an AI key, Docent writes a short answer here and quotes the exact words.', citations: [{ docName: hit.docName, ref: hit.ref, title: hit.title, page: hit.page, quote: hit.text.replace(/\s+/g, ' ').trim().slice(0, 320) }] };
}

init();
