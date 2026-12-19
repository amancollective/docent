import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createServer } from '../server.mjs';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'docent-'));
export const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

/**
 * A pretend AI service that speaks both Anthropic's and OpenAI's formats.
 * It answers from excerpt 1, quoting its first sentence, unless the question says otherwise:
 *   "helicopter"  the documents don't say, so found is false
 *   "invent"      the quote isn't in the excerpt
 *   "garble"      the reply isn't JSON
 */
export async function fakeAI() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    const anthropic = req.url === '/v1/messages';
    const user = anthropic ? body.messages[0].content : body.messages[1].content;
    const system = anthropic ? body.system : body.messages[0].content;
    seen.push({ url: req.url, headers: req.headers, body, user, system });
    const key = anthropic ? req.headers['x-api-key'] : String(req.headers.authorization).replace('Bearer ', '');
    if (key !== 'test-key') { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'invalid x-api-key' } })); }
    const question = /Question: (.*)$/s.exec(user)?.[1] ?? '';
    const first = /\[1\] [^\n]*\n([\s\S]*?)(?:\n\n\[2\]|\n\nQuestion:)/.exec(user)?.[1] ?? '';
    const sentence = first.replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0];
    let reply;
    if (/helicopter/i.test(question)) reply = { found: false, answer: '', quotes: [] };
    else if (/invent/i.test(question)) reply = { found: true, answer: 'Yes, anything goes.', quotes: [{ excerpt: 1, text: 'Owners may do anything they like with their Lot.' }] };
    else if (/garble/i.test(question)) reply = 'I think so!';
    else if (/ready/i.test(system)) reply = 'ready';
    else reply = { found: true, answer: `Here is what the documents say: ${sentence}`, quotes: [{ excerpt: 1, text: sentence }] };
    const text = typeof reply === 'string' ? reply : `Sure.\n${JSON.stringify(reply)}`;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(anthropic ? { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason: 'end_turn' } : { choices: [{ message: { content: text } }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { seen, base, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

export async function start(env = {}, { dataDir = tmpDir(), clock = { t: Date.parse('2027-03-10T12:00:00Z') }, fetch: doFetch } = {}) {
  const server = createServer({ env, dataDir, log: () => {}, now: () => clock.t, fetch: doFetch });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (p, { method = 'GET', body, headers = {}, raw } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(method !== 'GET' ? { 'X-Docent': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return r;
  };
  const json = async (p, o) => (await call(p, o)).json();
  const upload = (sid, name, audience = 'public') => call(`/api/spaces/${sid}/documents`, { method: 'POST', headers: { 'X-Filename': encodeURIComponent(name), 'X-Audience': audience }, raw: fixture(name) });
  return { server, base, call, json, upload, clock, dataDir, signOut: () => { cookie = ''; }, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
