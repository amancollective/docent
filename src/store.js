// Docent's data, kept in the data folder:
//   config.json        AI settings, including your key (readable by its owner only)
//   docent.json        communities or offices, documents and questions
//   files/<doc>        the documents you uploaded
//   sections/<doc>     their text, split into sections
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PROVIDERS } from './ai.js';
import { makeIndex } from './search.js';

export class InputError extends Error {}
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const id = () => crypto.randomBytes(6).toString('hex');
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[A-Za-z]{2,}$/;

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
export const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    for (const d of ['files', 'sections']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    this.configFile = path.join(dir, 'config.json');
    this.dataFile = path.join(dir, 'docent.json');
    this.config = { ai: { provider: 'anthropic', model: '', key: '', baseUrl: '' }, ...readJson(this.configFile, {}) };
    const d = readJson(this.dataFile, {});
    this.spaces = d.spaces ?? [];
    this.documents = d.documents ?? [];
    this.questions = d.questions ?? [];
    this.indexes = new Map();
  }
  iso() { return new Date(this.now()).toISOString(); }
  saveConfig() { writeJson(this.configFile, this.config, 0o600); }
  save() { writeJson(this.dataFile, { spaces: this.spaces, documents: this.documents, questions: this.questions }); }

  // ----- AI settings -----
  /** {provider, model, key, baseUrl}: an empty key leaves the saved one, null removes it. */
  setAi(input = {}) {
    const ai = { ...this.config.ai };
    if (input.provider !== undefined) {
      if (!PROVIDERS[input.provider]) throw new InputError('Choose Anthropic, OpenAI or an OpenAI-compatible service.');
      ai.provider = input.provider;
    }
    if (input.model !== undefined) ai.model = text(input.model, 100);
    if (input.baseUrl !== undefined) {
      const u = text(input.baseUrl, 300);
      if (u && !/^https?:\/\/[^\s]+$/.test(u)) throw new InputError('The address should start with https://');
      ai.baseUrl = u;
    }
    if (input.key === null) ai.key = '';
    else if (typeof input.key === 'string' && input.key.trim()) {
      if (/\s/.test(input.key.trim()) || input.key.trim().length > 400) throw new InputError('That doesn\'t look like an API key.');
      ai.key = input.key.trim();
    }
    this.config.ai = ai;
    this.saveConfig();
    return ai;
  }

  // ----- communities and offices -----
  space(sid) { return this.spaces.find((s) => s.id === sid) ?? null; }
  bySlug(slug) { return this.spaces.find((s) => s.slug === slug) ?? null; }
  checkSpace(input, current) {
    const s = {
      name: text(input.name, 80),
      kind: ['hoa', 'brokerage', 'other'].includes(input.kind) ? input.kind : 'other',
      slug: slugify(input.slug || input.name),
      publicOn: input.publicOn !== false,
      greeting: text(input.greeting, 300),
      unansweredNote: text(input.unansweredNote, 300),
      handoff: input.handoff !== false,
      dailyLimit: Math.min(5000, Math.max(0, Math.round(Number(input.dailyLimit ?? 200)) || 0)),
      examples: (Array.isArray(input.examples) ? input.examples : String(input.examples ?? '').split('\n')).map((x) => text(x, 120)).filter(Boolean).slice(0, 8),
      notify: text(input.notify, 500),
    };
    if (!s.name) throw new InputError('Give it a name, like "Oak Ridge HOA".');
    if (!s.slug) throw new InputError('Give it a short web name, using letters and numbers.');
    if (this.spaces.some((x) => x.slug === s.slug && x.id !== current?.id)) throw new InputError(`"${s.slug}" is already used. Choose another web name.`);
    if (s.notify && !/^https:\/\/\S+$/.test(s.notify)) throw new InputError('The Slack or Teams address should start with https://');
    return s;
  }
  addSpace(input) {
    if (this.spaces.length >= 100) throw new InputError('Docent holds up to 100 communities or offices.');
    const s = { id: id(), ...this.checkSpace(input), createdAt: this.iso(), usage: { day: '', count: 0 } };
    this.spaces.push(s);
    this.save();
    return s;
  }
  updateSpace(sid, input) {
    const s = this.space(sid);
    if (!s) return null;
    Object.assign(s, this.checkSpace({ ...s, ...input }, s));
    this.save();
    return s;
  }
  removeSpace(sid) {
    if (!this.space(sid)) return false;
    for (const d of this.documents.filter((x) => x.spaceId === sid)) this.removeDocument(d.id, { save: false });
    this.spaces = this.spaces.filter((s) => s.id !== sid);
    this.questions = this.questions.filter((q) => q.spaceId !== sid);
    this.save();
    return true;
  }
  /** Counts a public question toward the space's daily limit. Returns false once it's reached. */
  takePublic(s) {
    const day = this.iso().slice(0, 10);
    if (s.usage?.day !== day) s.usage = { day, count: 0 };
    if (s.usage.count >= s.dailyLimit) return false;
    s.usage.count += 1;
    return true;
  }

  // ----- documents -----
  document(did) { return this.documents.find((d) => d.id === did) ?? null; }
  filePath(did) { return path.join(this.dir, 'files', did); }
  sectionsPath(did) { return path.join(this.dir, 'sections', `${did}.json`); }
  addDocument(sid, { name, data, audience, sections, pages }) {
    const d = { id: id(), spaceId: sid, name: text(name.replace(/\.[a-z0-9]+$/i, ''), 120) || 'Document', fileName: text(name, 160), size: data.length, audience: audience === 'staff' ? 'staff' : 'public', pages, sectionCount: sections.length, uploadedAt: this.iso() };
    fs.writeFileSync(this.filePath(d.id), data);
    writeJson(this.sectionsPath(d.id), sections.map((s, i) => ({ id: `${d.id}-${i}`, ...s })));
    this.documents.push(d);
    this.indexes.clear();
    this.save();
    return d;
  }
  updateDocument(did, input) {
    const d = this.document(did);
    if (!d) return null;
    if (input.name !== undefined) d.name = text(input.name, 120) || d.name;
    if (input.audience !== undefined) d.audience = input.audience === 'staff' ? 'staff' : 'public';
    this.indexes.clear();
    this.save();
    return d;
  }
  removeDocument(did, { save = true } = {}) {
    const d = this.document(did);
    if (!d) return false;
    fs.rmSync(this.filePath(did), { force: true });
    fs.rmSync(this.sectionsPath(did), { force: true });
    this.documents = this.documents.filter((x) => x.id !== did);
    this.indexes.clear();
    if (save) this.save();
    return true;
  }
  sectionsOf(did) { const d = this.document(did); return d ? readJson(this.sectionsPath(did), []).map((s) => ({ ...s, docId: d.id, docName: d.name })) : []; }
  /** The search index for a space: public documents only, or everything for staff. */
  index(sid, audience) {
    const k = `${sid}:${audience}`;
    if (!this.indexes.has(k)) {
      const docs = this.documents.filter((d) => d.spaceId === sid && (audience === 'staff' || d.audience === 'public'));
      this.indexes.set(k, makeIndex(docs.flatMap((d) => this.sectionsOf(d.id))));
    }
    return this.indexes.get(k);
  }

  // ----- questions -----
  question(qid) { return this.questions.find((q) => q.id === qid) ?? null; }
  addQuestion(q) {
    const rec = { id: id(), at: this.iso(), resolved: q.status === 'answered', handoff: null, staffNote: '', ...q };
    this.questions.unshift(rec);
    this.questions = this.questions.slice(0, 5000);
    this.save();
    return rec;
  }
  handoff(qid, input) {
    const q = this.question(qid);
    if (!q) return null;
    const name = text(input.name, 80);
    const email = text(input.email, 200);
    if (!EMAIL.test(email)) throw new InputError('Enter an email address so staff can answer you.');
    q.handoff = { name, email, note: text(input.note, 600), at: this.iso() };
    q.resolved = false;
    this.save();
    return q;
  }
}
