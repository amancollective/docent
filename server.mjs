// Runs Docent.
//   /app/          the staff dashboard: documents, questions and settings
//   /ask/<name>    the public question page for a community or office
// Settings:
//   PORT, HOST              where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   DOCENT_PASSWORD         the staff password (needed when not on your own computer)
//   DOCENT_AI_PROVIDER      anthropic, openai or compatible (or choose in Settings)
//   DOCENT_AI_KEY           that service's API key (or enter it in Settings)
//   DOCENT_AI_MODEL         the model to use (or choose in Settings)
//   DOCENT_AI_BASE_URL      the address of an OpenAI-compatible service
//   DOCENT_DATA_DIR         where everything is kept (default ./data)
//   DOCENT_TRUST_PROXY      set to 1 behind a proxy such as Render's
//   DOCENT_SECRET           signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError } from './src/store.js';
import { extract, ExtractError, canReadPdf } from './src/extract.js';
import { sections } from './src/sections.js';
import { search } from './src/search.js';
import { answer } from './src/answer.js';
import { complete, AIError, PROVIDERS } from './src/ai.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const SHARED_LIB = { 'search.js': 'src/search.js', 'sections.js': 'src/sections.js' };
const MAX_UPLOAD = 30 * 1048576;

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  if (parts[0] === 'lib' && parts.length === 2 && SHARED_LIB[parts[1]]) return path.join(here, SHARED_LIB[parts[1]]);
  if (!parts.length || !['app', 'ask', 'shared', 'fonts', 'demo', 'logo.svg', 'logo-on-dark.svg', 'favicon.svg'].includes(parts[0])) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch } = {}) {
  const dir = dataDir ?? env.DOCENT_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.DOCENT_PASSWORD || '';
  const trustProxy = env.DOCENT_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const askLimit = limiter({ max: 20, windowMs: 10 * 60e3, now });
  const handoffLimit = limiter({ max: 5, windowMs: 60 * 60e3, now });
  /** AI settings, with anything set on the server taking the place of what was saved. */
  const aiSettings = () => {
    const s = { ...store.config.ai };
    if (env.DOCENT_AI_PROVIDER) s.provider = env.DOCENT_AI_PROVIDER;
    if (env.DOCENT_AI_KEY) s.key = env.DOCENT_AI_KEY;
    if (env.DOCENT_AI_MODEL) s.model = env.DOCENT_AI_MODEL;
    if (env.DOCENT_AI_BASE_URL) s.baseUrl = env.DOCENT_AI_BASE_URL;
    return s;
  };

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => {
    const fwd = req.headers['x-forwarded-for'];
    return trustProxy ? String(fwd || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress;
  };
  const isAdmin = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'admin' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readBody(req, max) {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > max) throw new InputError(`That's too big. The limit is ${Math.round(max / 1048576) || 1} MB.`); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    const b = await readBody(req, 100000);
    try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  const cleanQuestion = (q) => String(q ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);

  /** Answers a question for a space, logs it, and returns the log entry. */
  async function ask(space, question, audience) {
    const results = search(store.index(space.id, audience), question, { limit: 6 });
    let r;
    try { r = await answer({ question, results, place: space, ai: aiSettings(), fetch: doFetch }); } catch (e) {
      if (!(e instanceof AIError)) log(e);
      r = { status: 'error', answer: '', citations: [], reason: e instanceof AIError ? e.message : 'Something went wrong while answering.' };
    }
    return store.addQuestion({ spaceId: space.id, audience, question, ...r });
  }
  const publicView = (q, space) => ({ id: q.id, status: q.status, answer: q.answer, citations: q.citations, handoff: space.handoff && q.status !== 'answered', note: q.status === 'answered' ? '' : space.unansweredNote });
  async function notify(space, q) {
    if (!space.notify) return;
    try {
      await doFetch(space.notify, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `New question for ${space.name} staff from ${q.handoff.name || q.handoff.email}:\n> ${q.question}\nReply to ${q.handoff.email}.` }), signal: AbortSignal.timeout(10e3) });
    } catch (e) { log(`Couldn't send the staff notice: ${e.message}`); }
  }

  async function publicApi(req, res, route) {
    const m = /^\/api\/public\/([a-z0-9-]{1,40})(\/ask|\/handoff)?$/.exec(route);
    const space = m && store.bySlug(m[1]);
    if (!space || !space.publicOn) return send(res, 404, { error: 'This page isn\'t open.' });
    if (!m[2] && req.method === 'GET') return send(res, 200, { name: space.name, kind: space.kind, greeting: space.greeting, examples: space.examples, handoff: space.handoff, documents: store.documents.filter((d) => d.spaceId === space.id && d.audience === 'public').map((d) => d.name) });
    if (req.method !== 'POST') return send(res, 405, { error: 'Not allowed.' });
    if (req.headers['x-docent'] !== '1') return send(res, 403, { error: 'Ask from the question page.' });
    const b = await readJson(req);
    if (m[2] === '/ask') {
      const question = cleanQuestion(b.question);
      if (question.length < 4) return send(res, 400, { error: 'Type your question first.' });
      if (!askLimit.take(remoteOf(req))) return send(res, 429, { error: 'That\'s a lot of questions. Wait a few minutes and try again.' });
      if (!store.takePublic(space)) { store.save(); return send(res, 429, { error: `${space.name} has had a lot of questions today. Try again tomorrow, or ask staff below.`, handoff: space.handoff }); }
      const q = await ask(space, question, 'public');
      return send(res, 200, publicView(q, space));
    }
    if (!space.handoff) return send(res, 404, { error: 'Questions to staff aren\'t open here.' });
    if (!handoffLimit.take(remoteOf(req))) return send(res, 429, { error: 'You\'ve sent several already. Staff will be in touch.' });
    let q = b.id ? store.question(String(b.id)) : null;
    if (q && (q.spaceId !== space.id || q.audience !== 'public' || q.handoff)) q = null;
    if (!q) {
      const question = cleanQuestion(b.question);
      if (question.length < 4) return send(res, 400, { error: 'Type your question first.' });
      q = store.addQuestion({ spaceId: space.id, audience: 'public', question, status: 'unanswered', answer: '', citations: [], reason: 'Sent straight to staff.' });
    }
    store.handoff(q.id, b);
    await notify(space, q);
    return send(res, 200, { ok: true });
  }

  async function api(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route.startsWith('/api/public/')) return publicApi(req, res, route);
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-docent'] !== '1') return send(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set DOCENT_PASSWORD to sign in from another computer.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('admin', version), { secure: trustProxy || req.socket.encrypted }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!isAdmin(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-docent'] !== '1') return send(res, 403, { error: 'Changes must come from the dashboard.' });

    if (route === '/api/state' && method === 'GET') {
      const ai = aiSettings();
      return send(res, 200, {
        spaces: store.spaces, documents: store.documents,
        questions: store.questions.slice(0, 500),
        ai: { provider: ai.provider, model: ai.model || PROVIDERS[ai.provider]?.defaultModel || '', baseUrl: ai.baseUrl, keySet: Boolean(ai.key), keyEnds: ai.key ? ai.key.slice(-4) : '', fromServer: Boolean(env.DOCENT_AI_KEY || env.DOCENT_AI_PROVIDER || env.DOCENT_AI_MODEL) },
        providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, p]) => [k, { name: p.name, defaultModel: p.defaultModel }])),
        setup: { passwordSet: Boolean(password), pdf: await canReadPdf() },
      });
    }
    if (route === '/api/settings' && method === 'PUT') { const b = await readJson(req); store.setAi(b.ai ?? {}); return send(res, 200, { ok: true }); }
    if (route === '/api/settings/test' && method === 'POST') {
      try { const t = await complete(aiSettings(), { system: 'Reply with the single word: ready', user: 'Are you there?', maxTokens: 2000 }, { fetch: doFetch, timeoutMs: 45e3 }); return send(res, 200, { ok: true, reply: t.slice(0, 80) }); } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    }
    if (route === '/api/spaces' && method === 'POST') return send(res, 201, { space: store.addSpace(await readJson(req)) });
    if ((m = /^\/api\/spaces\/([a-f0-9]{12})(\/.*)?$/.exec(route))) {
      const space = store.space(m[1]);
      if (!space) return send(res, 404, { error: 'That community or office isn\'t in Docent.' });
      const sub = m[2] ?? '';
      if (!sub && method === 'PUT') return send(res, 200, { space: store.updateSpace(space.id, await readJson(req)) });
      if (!sub && method === 'DELETE') { store.removeSpace(space.id); return send(res, 200, { ok: true }); }
      if (sub === '/documents' && method === 'POST') {
        const name = decodeURIComponent(String(req.headers['x-filename'] ?? '')).slice(0, 160);
        if (!/\.(pdf|docx|txt|md)$/i.test(name)) return send(res, 400, { error: 'Docent reads PDF, Word (.docx) and text files.' });
        if (store.documents.filter((d) => d.spaceId === space.id).length >= 200) return send(res, 400, { error: 'Docent holds up to 200 documents for each community or office.' });
        const data = await readBody(req, MAX_UPLOAD);
        let pages;
        try { pages = await extract(name, data); } catch (e) { if (e instanceof ExtractError) return send(res, 400, { error: e.message }); throw e; }
        const secs = sections(pages);
        if (!secs.length) return send(res, 400, { error: 'Docent couldn\'t find any text in that file. If it\'s a scan, run it through OCR (text recognition) first, then upload it again.' });
        const doc = store.addDocument(space.id, { name, data, audience: req.headers['x-audience'], sections: secs, pages: pages.length });
        return send(res, 201, { document: doc });
      }
      if (sub === '/ask' && method === 'POST') {
        const b = await readJson(req);
        const question = cleanQuestion(b.question);
        if (question.length < 4) return send(res, 400, { error: 'Type a question first.' });
        const q = await ask(space, question, b.audience === 'public' ? 'public' : 'staff');
        return send(res, 200, { question: q });
      }
    }
    if ((m = /^\/api\/documents\/([a-f0-9]{12})(\/sections|\/file)?$/.exec(route))) {
      const d = store.document(m[1]);
      if (!d) return send(res, 404, { error: 'That document isn\'t in Docent.' });
      if (m[2] === '/sections' && method === 'GET') return send(res, 200, { document: d, sections: store.sectionsOf(d.id) });
      if (m[2] === '/file' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.fileName)}`, 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
        return fs.createReadStream(store.filePath(d.id)).pipe(res);
      }
      if (!m[2] && method === 'PUT') return send(res, 200, { document: store.updateDocument(d.id, await readJson(req)) });
      if (!m[2] && method === 'DELETE') { store.removeDocument(d.id); return send(res, 200, { ok: true }); }
    }
    if ((m = /^\/api\/questions\/([a-f0-9]{12})$/.exec(route)) && method === 'PUT') {
      const q = store.question(m[1]);
      if (!q) return send(res, 404, { error: 'That question isn\'t here.' });
      const b = await readJson(req);
      if (b.resolved !== undefined) q.resolved = Boolean(b.resolved);
      if (b.staffNote !== undefined) q.staffNote = String(b.staffNote).slice(0, 2000);
      store.save();
      return send(res, 200, { question: q });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      let file;
      let frame = "frame-ancestors 'none'";
      const askPage = /^\/ask\/[a-z0-9-]{1,40}\/?$/.exec(url.pathname);
      if (askPage) {
        if (!url.pathname.endsWith('/')) { res.writeHead(301, { Location: `${url.pathname}/${url.search}` }); return res.end(); }
        file = path.join(SITE, 'ask', 'index.html');
        frame = 'frame-ancestors *';
      } else file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = `${CSP}; ${frame}`;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  Object.assign(server, { store, password });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', async () => {
    console.log(`Docent is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No DOCENT_PASSWORD set, so the dashboard only works from this computer.');
    if (!(await canReadPdf())) console.log('  pdftotext isn\'t installed, so Docent can read Word and text files but not PDFs.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
