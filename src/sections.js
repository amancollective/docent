// Splits a document's pages into sections, keeping their numbers and headings,
// so every answer can point to "Article VII, Section 7.3" and the page.
// Runs on the server and in the browser.

const ROMAN = '[IVXLC]+';
const ARTICLE = new RegExp(`^(?:ARTICLE|Article)\\s+(${ROMAN}|\\d+)\\b[\\s.:-]*(.{0,80})$`);
const SECTION = /^(?:SECTION|Section|Sec\.|§)\s*(\d+(?:\.\d+)*[a-z]?)\b[\s.:-]*(.*)$/;
const NUMBERED = /^(\d+(?:\.\d+)+)\.?\s+([A-Z][^.]{1,80})(?:\.(?:\s+(.*))?)?$/;
const SIMPLE = /^(\d{1,2})\.\s+([A-Z][A-Za-z ,&'/()-]{2,60})\.?$/;
const CAPS = /^[A-Z][A-Z0-9 ,&'/()-]{3,60}$/;
const MAX = 1800;

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const titleCase = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s);

/** Reads a line as a heading: {kind, number, title} or null. */
export function heading(line) {
  const l = clean(line);
  if (!l) return null;
  let m;
  // "Section 9.1 Short-term rentals. No Lot may..." is a heading with its first sentence after it.
  const split = (rest) => { const x = /^([^.]{1,80})\.\s+(\S.*)$/.exec(rest); return x ? { title: x[1], rest: x[2] } : rest.length <= 90 ? { title: rest.replace(/\.$/, ''), rest: '' } : null; };
  if ((m = SECTION.exec(l))) { const t = split(clean(m[2])); if (t) return { kind: 'section', number: m[1], title: titleCase(t.title), rest: t.rest }; }
  if ((m = NUMBERED.exec(l)) && (m[3] || l.length <= 100)) return { kind: 'section', number: m[1], title: titleCase(clean(m[2])), rest: clean(m[3]) };
  if (l.length > 100) return null;
  if ((m = ARTICLE.exec(l))) return { kind: 'article', number: m[1], title: titleCase(clean(m[2])) };
  const capital = (t) => { const ws = t.split(' ').filter((w) => w.length > 3); return ws.length && ws.filter((w) => /^[A-Z]/.test(w)).length / ws.length >= 0.6; };
  if ((m = SIMPLE.exec(l)) && capital(m[2])) return { kind: 'section', number: m[1], title: titleCase(clean(m[2])) };
  if (CAPS.test(l) && /[A-Z]{3}/.test(l) && l.split(' ').length <= 8 && !/^\d+$/.test(l)) return { kind: 'title', number: '', title: titleCase(l) };
  return null;
}

/** Splits long text into parts of up to max characters, at paragraph or sentence breaks. */
export function splitText(text, max = MAX) {
  if (text.length <= max) return [text];
  const parts = [];
  let cur = '';
  for (const para of text.split(/\n\s*\n|(?<=[.;:])\s+(?=[A-Z(])/)) {
    if (cur && (cur + '\n' + para).length > max) { parts.push(cur.trim()); cur = ''; }
    if (para.length > max) { for (let i = 0; i < para.length; i += max) parts.push(para.slice(i, i + max).trim()); continue; }
    cur += (cur ? '\n' : '') + para;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter(Boolean);
}

/**
 * pages: [{page, text}]. Returns [{ref, title, page, text}].
 * ref is like "Article VII, Section 7.3"; documents with no headings are split by page.
 */
export function sections(pages) {
  const out = [];
  let article = null;
  let cur = null;
  let carry = [];
  const close = () => {
    if (!cur) return;
    const text = cur.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    // A heading with nothing under it (or a line that only looked like one) is kept as text of what follows.
    if (text.length < 20) { carry = [...carry, cur.head, ...cur.lines].filter(Boolean); cur = null; return; }
    if (text.length >= 20) splitText(text).forEach((t, i, all) => out.push({ ref: cur.ref, title: cur.title, page: cur.page, part: all.length > 1 ? i + 1 : 0, text: t }));
    cur = null;
  };
  let headings = 0;
  for (const p of pages) {
    for (const raw of String(p.text).split('\n')) {
      const h = heading(raw);
      if (h && h.kind === 'article') {
        close();
        headings++;
        article = `Article ${h.number}`;
        cur = { ref: article, title: h.title, page: p.page, lines: carry, head: raw.trim() };
        carry = [];
        continue;
      }
      if (h && h.kind === 'section') {
        close();
        headings++;
        cur = { ref: article ? `${article}, Section ${h.number}` : `Section ${h.number}`, title: h.title, page: p.page, lines: [...carry, ...(h.rest ? [h.rest] : [])], head: raw.trim() };
        carry = [];
        continue;
      }
      if (h && h.kind === 'title' && (!cur || cur.lines.join('').trim().length > 0)) {
        close();
        headings++;
        cur = { ref: article ?? '', title: h.title, page: p.page, lines: carry, head: raw.trim() };
        carry = [];
        continue;
      }
      if (!cur) { cur = { ref: '', title: '', page: p.page, lines: carry, head: '' }; carry = []; }
      cur.lines.push(raw.replace(/\s+$/, ''));
    }
  }
  close();
  if (carry.join('').trim().length >= 20) out.push({ ref: article ?? '', title: '', page: pages.at(-1)?.page ?? 1, part: 0, text: carry.join('\n').trim() });
  // With no headings at all, label parts by page so sources still say where to look.
  if (!headings) return pages.flatMap((p) => splitText(String(p.text).trim()).filter((t) => t.length >= 20).map((t, i, all) => ({ ref: `Page ${p.page}`, title: '', page: p.page, part: all.length > 1 ? i + 1 : 0, text: t })));
  return out;
}

/** "Declaration · Article VII, Section 7.3 Fences · page 42" */
export function sourceLabel(docName, s) {
  return [docName, [s.ref, s.title].filter(Boolean).join(' '), s.page ? `page ${s.page}` : ''].filter(Boolean).join(' · ');
}
