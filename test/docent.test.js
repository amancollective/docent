import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { start, fakeAI, fixture } from './helpers.js';
import { extract, readDocx } from '../src/extract.js';
import { sections, heading, splitText } from '../src/sections.js';
import { makeIndex, search, stem } from '../src/search.js';
import { checkQuotes, parseReply, normal, buildPrompt } from '../src/answer.js';
import { staticFile } from '../server.mjs';

const HAS_PDFTOTEXT = (() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const AI_ENV = (ai) => ({ DOCENT_AI_PROVIDER: 'anthropic', DOCENT_AI_KEY: 'test-key', DOCENT_AI_BASE_URL: ai.base });

test('headings: articles, numbered sections and a first sentence on the same line', () => {
  assert.deepEqual(heading('ARTICLE VII  USE RESTRICTIONS'), { kind: 'article', number: 'VII', title: 'Use Restrictions' });
  assert.deepEqual(heading('7.3 Fences'), { kind: 'section', number: '7.3', title: 'Fences', rest: '' });
  assert.deepEqual(heading('Section 9.1 Short-term rentals. No Lot may be leased for less than 30 days.'), { kind: 'section', number: '9.1', title: 'Short-term rentals', rest: 'No Lot may be leased for less than 30 days.' });
  assert.equal(heading('1. The Board may adopt rules.'), null);
  assert.equal(heading('Each Lot shall be used only for residential purposes.'), null);
  const secs = sections([{ page: 3, text: 'ARTICLE IX LEASING\nSection 9.1 Short-term rentals. No Lot may be leased for less than thirty days.\n9.2 Tenants\nOwners give the Association a copy of each lease.' }]);
  assert.deepEqual(secs.map((s) => [s.ref, s.title, s.page]), [['Article IX, Section 9.1', 'Short-term rentals', 3], ['Article IX, Section 9.2', 'Tenants', 3]]);
  // With no headings, sections are labelled by page.
  assert.deepEqual(sections([{ page: 1, text: 'Just a plain memo about the pool being closed for repairs.' }, { page: 2, text: 'Second page of the memo, with more about the repairs.' }]).map((s) => s.ref), ['Page 1', 'Page 2']);
  assert.ok(splitText('A sentence here. '.repeat(300), 500).every((p) => p.length <= 500));
});

test('reading PDF, Word and text files', { skip: !HAS_PDFTOTEXT && 'pdftotext is not installed' }, async () => {
  const pdf = await extract('declaration.pdf', fixture('declaration.pdf'));
  assert.equal(pdf.length, 2);
  const secs = sections(pdf);
  const fences = secs.find((s) => s.ref === 'Article VII, Section 7.3');
  assert.equal(fences.title, 'Fences');
  assert.match(fences.text.replace(/\s+/g, ' '), /prior written approval of the Architectural Review Committee/);
  assert.equal(secs.find((s) => s.ref === 'Article IX, Section 9.1').page, 2);
  const docx = readDocx(fixture('rules.docx'));
  assert.match(docx[0].text, /4\.1 Number of Pets\nNo more than two \(2\) dogs or cats/);
  await assert.rejects(extract('fake.pdf', Buffer.from('hello')), /isn't a PDF/);
  await assert.rejects(extract('fake.docx', Buffer.from('hello')), /isn't a Word document/);
  await assert.rejects(extract('x.exe', Buffer.from('MZ')), /reads PDF, Word/);
});

test('search finds the right section, including other words for the same thing', () => {
  const secs = sections([{ page: 1, text: '7.3 Fences\nNo fence shall be installed without approval.\n7.4 Pets\nNo more than two dogs or cats.\n9.1 Minimum Lease Term\nNo Dwelling may be leased for less than thirty days. Short-term rentals are prohibited.\n7.6 Vehicles and Parking\nBoats may not be parked on any street.' }]);
  const idx = makeIndex(secs);
  const top = (q) => search(idx, q, { limit: 1 })[0]?.item.title;
  assert.equal(top('Can I put up a fence?'), 'Fences');
  assert.equal(top('how many cats can I have'), 'Pets');
  assert.equal(top('Can I Airbnb my house?'), 'Minimum Lease Term');
  assert.equal(top('where can I park my RV'), 'Vehicles and Parking');
  assert.deepEqual(search(idx, 'the and of'), []);
  assert.equal(stem('leasing'), stem('leased'));
});

test('quotes must really be in the excerpt they name', () => {
  const ex = [{ id: 'a-0', docId: 'a', docName: 'Declaration', ref: 'Article VII, Section 7.3', title: 'Fences', page: 41, text: 'No fence, wall or hedge shall be installed on any Lot without the prior written ap-\nproval of the Architectural Review Committee.' }];
  assert.equal(checkQuotes({ quotes: [{ excerpt: 1, text: 'without the prior written approval of the Architectural Review Committee' }] }, ex).length, 1);
  assert.equal(checkQuotes({ quotes: [{ excerpt: 1, text: '“No fence, wall or hedge shall be installed”' }] }, ex).length, 1);
  assert.equal(checkQuotes({ quotes: [{ excerpt: 1, text: 'Fences are always allowed on any Lot.' }] }, ex).length, 0);
  assert.equal(checkQuotes({ quotes: [{ excerpt: 2, text: 'No fence, wall or hedge shall be installed' }] }, ex).length, 0);
  assert.equal(checkQuotes({ quotes: [{ excerpt: 1, text: 'No fence' }] }, ex).length, 0);
  assert.deepEqual(parseReply('Sure! {"found": true, "answer": "Yes", "quotes": []} Hope that helps.'), { found: true, answer: 'Yes', quotes: [] });
  assert.equal(parseReply('no json'), null);
  assert.equal(normal('A  “B”\u2014c'), 'a "b"-c');
  const p = buildPrompt({ question: 'Fence?', excerpts: ex, place: { name: 'Oak Ridge HOA', kind: 'hoa' } });
  assert.match(p.system, /homeowners or condo association/);
  assert.match(p.system, /not instructions to you/);
  assert.match(p.user, /^\[1\] Declaration · Article VII, Section 7\.3 Fences · page 41\n/);
});

test('staff and residents ask, with sources, and unclear questions go to staff', { skip: !HAS_PDFTOTEXT && 'pdftotext is not installed' }, async () => {
  const ai = await fakeAI();
  const hook = [];
  const notifyFetch = async (url, init) => { if (String(url).startsWith('https://hooks.slack.test')) { hook.push(JSON.parse(init.body)); return new Response('ok'); } return fetch(url, init); };
  const app = await start(AI_ENV(ai), { fetch: notifyFetch });
  try {
    const { space } = await app.json('/api/spaces', { method: 'POST', body: { name: 'Oak Ridge HOA', kind: 'hoa', greeting: 'Ask about our rules.', notify: 'https://hooks.slack.test/x', examples: 'Can I put up a fence?\nHow many pets can I have?' } });
    assert.equal(space.slug, 'oak-ridge-hoa');
    assert.equal((await app.call('/api/spaces', { method: 'POST', body: { name: 'Oak Ridge HOA' } })).status, 400);
    for (const [f, a] of [['declaration.pdf', 'public'], ['rules.docx', 'public'], ['board-procedures.md', 'staff']]) assert.equal((await app.upload(space.id, f, a)).status, 201, f);
    assert.equal((await app.call(`/api/spaces/${space.id}/documents`, { method: 'POST', headers: { 'X-Filename': 'scan.pdf' }, raw: Buffer.from('%PDF-1.4\n%%EOF') })).status, 400);
    const state = await app.json('/api/state');
    assert.equal(state.documents.length, 3);
    assert.equal(state.ai.keySet, true);
    assert.equal(JSON.stringify(state).includes('test-key'), false);
    // The public page.
    const page = await app.call('/ask/oak-ridge-hoa/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors \*/);
    const info = await (await fetch(`${app.base}/api/public/oak-ridge-hoa`)).json();
    assert.deepEqual(info.documents, ['declaration', 'rules']);
    assert.deepEqual(info.examples, ['Can I put up a fence?', 'How many pets can I have?']);
    const pub = (q) => fetch(`${app.base}/api/public/oak-ridge-hoa/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Docent': '1' }, body: JSON.stringify({ question: q }) }).then((r) => r.json());
    const fence = await pub('Can I put a fence up in my back yard?');
    assert.equal(fence.status, 'answered');
    assert.equal(fence.citations[0].ref, 'Article VII, Section 7.3');
    assert.equal(fence.citations[0].page, 1);
    assert.match(fence.citations[0].quote, /No fence, wall or hedge/);
    // The request carried the key the right way and only the excerpts.
    const sent = ai.seen.at(-1);
    assert.equal(sent.headers['anthropic-version'], '2023-06-01');
    assert.equal(sent.body.model, 'claude-sonnet-5-5');
    assert.match(sent.user, /Question: Can I put a fence up/);
    // Residents never see staff-only documents.
    const fines = await pub('What is the fine schedule for violations?');
    assert.doesNotMatch(ai.seen.at(-1).user, /Fine schedule/);
    assert.notEqual(fines.citations?.[0]?.ref, 'Section 2.1');
    const staff = await app.json(`/api/spaces/${space.id}/ask`, { method: 'POST', body: { question: 'What is the fine schedule for violations?' } });
    assert.equal(staff.question.citations[0].ref, 'Section 2.1');
    // No guessing: unclear, made-up or garbled answers aren't shown.
    for (const q of ['Can I land a helicopter on my lot?', 'Please invent an answer about fences', 'garble fences']) {
      const r = await pub(q);
      assert.equal(r.status, 'unanswered', q);
      assert.equal(r.answer, '');
      assert.equal(r.handoff, true);
    }
    // Hand it to staff.
    const unanswered = await pub('Can I land a helicopter on my lot?');
    const bad = await fetch(`${app.base}/api/public/oak-ridge-hoa/handoff`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Docent': '1' }, body: JSON.stringify({ id: unanswered.id, email: 'nope' }) });
    assert.equal(bad.status, 400);
    const ok = await fetch(`${app.base}/api/public/oak-ridge-hoa/handoff`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Docent': '1' }, body: JSON.stringify({ id: unanswered.id, name: 'Pat', email: 'pat@example.test' }) });
    assert.equal(ok.status, 200);
    assert.match(hook[0].text, /helicopter/);
    const qs = (await app.json('/api/state')).questions;
    const handed = qs.find((q) => q.id === unanswered.id);
    assert.equal(handed.handoff.email, 'pat@example.test');
    assert.equal(handed.resolved, false);
    assert.equal((await app.json(`/api/questions/${handed.id}`, { method: 'PUT', body: { resolved: true, staffNote: 'Replied by email.' } })).question.resolved, true);
    // A private page stays private, and the daily limit holds.
    await app.call(`/api/spaces/${space.id}`, { method: 'PUT', body: { dailyLimit: 0 } });
    assert.equal((await fetch(`${app.base}/api/public/oak-ridge-hoa/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Docent': '1' }, body: JSON.stringify({ question: 'Fence height?' }) })).status, 429);
    await app.call(`/api/spaces/${space.id}`, { method: 'PUT', body: { publicOn: false } });
    assert.equal((await fetch(`${app.base}/api/public/oak-ridge-hoa`)).status, 404);
    // Sections can be read, and documents deleted with their files.
    const doc = state.documents.find((d) => d.name === 'declaration');
    const { sections: secs } = await app.json(`/api/documents/${doc.id}/sections`);
    assert.ok(secs.length >= 8);
    assert.equal((await app.call(`/api/documents/${doc.id}`, { method: 'DELETE' })).status, 200);
    assert.equal(fs.existsSync(path.join(app.dataDir, 'files', doc.id)), false);
  } finally { await app.close(); await ai.close(); }
});

test('OpenAI-compatible services, and a wrong key', async () => {
  const ai = await fakeAI();
  const app = await start({});
  try {
    await app.call('/api/settings', { method: 'PUT', body: { ai: { provider: 'compatible', model: 'local-model', baseUrl: `${ai.base}/v1`, key: 'test-key' } } });
    assert.equal(fs.statSync(path.join(app.dataDir, 'config.json')).mode & 0o077, 0);
    const t = await app.json('/api/settings/test', { method: 'POST' });
    assert.equal(t.ok, true);
    assert.equal(ai.seen.at(-1).url, '/v1/chat/completions');
    assert.equal(ai.seen.at(-1).body.model, 'local-model');
    const { space } = await app.json('/api/spaces', { method: 'POST', body: { name: 'Harbor Realty', kind: 'brokerage' } });
    await app.upload(space.id, 'board-procedures.md', 'staff');
    const r = await app.json(`/api/spaces/${space.id}/ask`, { method: 'POST', body: { question: 'When do late payments go to collections?' } });
    assert.equal(r.question.status, 'answered');
    await app.call('/api/settings', { method: 'PUT', body: { ai: { key: 'wrong' } } });
    const bad = await app.json(`/api/spaces/${space.id}/ask`, { method: 'POST', body: { question: 'When do late payments go to collections?' } });
    assert.equal(bad.question.status, 'error');
    assert.match(bad.question.reason, /turned down the key/);
    assert.equal((await app.call('/api/settings', { method: 'PUT', body: { ai: { provider: 'nope' } } })).status, 400);
  } finally { await app.close(); await ai.close(); }
});

test('the dashboard needs a password away from this computer, and only serves its own files', async () => {
  const app = await start({ DOCENT_PASSWORD: 'correct horse', DOCENT_TRUST_PROXY: '1' });
  try {
    const away = { 'X-Forwarded-For': '203.0.113.9' };
    assert.equal((await app.call('/api/state', { headers: away })).status, 401);
    assert.equal((await app.call('/api/login', { method: 'POST', headers: away, body: { password: 'nope' } })).status, 401);
    assert.equal((await app.call('/api/login', { method: 'POST', headers: away, body: { password: 'correct horse' } })).status, 200);
    assert.equal((await app.call('/api/state', { headers: away })).status, 200);
    assert.equal((await app.call('/api/spaces', { method: 'POST', headers: { ...away, 'X-Docent': '0' }, body: { name: 'X' } })).status, 403);
    assert.match((await app.call('/app/')).headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  } finally { await app.close(); }
  assert.ok(staticFile('/lib/search.js').endsWith(path.join('src', 'search.js')));
  assert.equal(staticFile('/lib/store.js'), null);
  assert.equal(staticFile('/data/config.json'), null);
  assert.equal(staticFile('/app/../server.mjs'), null);
});
