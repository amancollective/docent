// Reads the text out of a document, page by page.
//   PDF    with pdftotext (from Poppler), which must be installed. Scanned PDFs
//          have no text to read: run them through OCR first.
//   Word   .docx, read directly (it's a zip of XML). It has no pages, so the
//          whole document counts as page 1.
//   Text   .txt and .md, as they are.
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';

export class ExtractError extends Error {}

function run(cmd, args, input, timeoutMs = 120e3) {
  return new Promise((resolve, reject) => {
    let p;
    try { p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return reject(e); }
    const out = [];
    let err = '';
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => { clearTimeout(t); code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.trim() || `${cmd} stopped with code ${code}`)); });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

let pdfOk;
export async function canReadPdf() {
  if (pdfOk !== undefined) return pdfOk;
  try { await run('pdftotext', ['-v'], Buffer.alloc(0), 10e3); pdfOk = true; } catch (e) { pdfOk = e.code !== 'ENOENT' && !/ENOENT/.test(e.message); }
  return pdfOk;
}

export async function readPdf(data) {
  if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ExtractError('That file isn\'t a PDF.');
  let out;
  try { out = await run('pdftotext', ['-enc', 'UTF-8', '-layout', '-', '-'], data); } catch (e) {
    if (/ENOENT/.test(e.message) || e.code === 'ENOENT') throw new ExtractError('Reading PDFs needs pdftotext (part of Poppler) on the computer running Docent.');
    throw new ExtractError(`Couldn't read the PDF: ${e.message}`);
  }
  const pages = out.toString('utf8').split('\f').map((text, i) => ({ page: i + 1, text: tidy(text) }));
  while (pages.length && !pages.at(-1).text) pages.pop();
  return pages;
}

/** Finds one file inside a zip and returns its bytes. Enough for .docx; no encryption or zip64. */
export function unzipEntry(buf, name) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ExtractError('That file isn\'t a Word document.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const fname = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (fname !== name) continue;
    if (usize > 50 * 1048576) throw new ExtractError('That Word document is too big to read.');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + csize);
    if (method === 0) return body;
    if (method === 8) return zlib.inflateRawSync(body, { maxOutputLength: 50 * 1048576 });
    throw new ExtractError('That Word document is packed in a way Docent can\'t read.');
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m));

export function readDocx(data) {
  if (data.subarray(0, 2).toString('latin1') !== 'PK') throw new ExtractError('That file isn\'t a Word document.');
  const xml = unzipEntry(data, 'word/document.xml');
  if (!xml) throw new ExtractError('That file isn\'t a Word document.');
  const paras = xml.toString('utf8').split(/<\/w:p>/).map((p) => {
    const q = p.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\s*\/>/g, '<w:t>\n</w:t>');
    return decode([...q.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(''));
  });
  return [{ page: 1, text: tidy(paras.join('\n')) }];
}

export function tidy(text) {
  return String(text).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const KINDS = { pdf: 'PDF', docx: 'Word document', txt: 'Text file', md: 'Text file' };

/** Returns [{page, text}] for a file, by its extension. */
export async function extract(name, data) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (ext === 'pdf') return readPdf(data);
  if (ext === 'docx') return readDocx(data);
  if (ext === 'txt' || ext === 'md') {
    if (data.includes(0)) throw new ExtractError('That file isn\'t plain text.');
    return [{ page: 1, text: tidy(data.toString('utf8')) }];
  }
  throw new ExtractError('Docent reads PDF, Word (.docx) and text files.');
}
