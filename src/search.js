// Finds the sections most likely to answer a question, with BM25 ranking and a
// short list of words people use for the same thing. Runs on the server and in the browser.

const STOP = new Set('a an and are as at be but by can could did do does for from had has have how i if in into is it its may me might must my no not of on or our shall should so than that the their them then there these they this to up us was we were what when where which who whom why will with would you your yes am any all also about'.split(' '));
const SAME = {
  dog: ['pet', 'animal'], dogs: ['pet', 'animal'], cat: ['pet', 'animal'], cats: ['pet', 'animal'], pet: ['animal'], puppy: ['pet', 'animal'],
  car: ['vehicle', 'parking'], cars: ['vehicle', 'parking'], truck: ['vehicle', 'parking'], boat: ['vehicle', 'trailer'], rv: ['vehicle', 'recreational'], park: ['parking'],
  rent: ['lease', 'leasing', 'rental', 'tenant'], renting: ['lease', 'rental', 'tenant'], airbnb: ['rental', 'short', 'lease', 'transient'], vrbo: ['rental', 'short', 'lease'], sublet: ['lease', 'tenant'], tenant: ['lease'],
  trash: ['garbage', 'refuse', 'waste'], garbage: ['refuse', 'trash'], bins: ['garbage', 'refuse', 'container'],
  fee: ['assessment', 'dues', 'charge'], fees: ['assessment', 'dues', 'charge'], dues: ['assessment'], hoa: ['association'], fine: ['penalty', 'violation'], fined: ['fine', 'penalty', 'violation'],
  paint: ['color', 'exterior', 'architectural'], fence: ['fencing', 'wall', 'hedge'], shed: ['structure', 'outbuilding'], solar: ['panel', 'energy'], dish: ['satellite', 'antenna'], antenna: ['satellite', 'dish'],
  tree: ['landscaping', 'plant'], yard: ['lot', 'landscaping'], noise: ['nuisance', 'quiet'], party: ['nuisance', 'noise', 'guest'], guest: ['visitor'], pool: ['swimming'], gym: ['fitness'],
  roof: ['roofing', 'maintenance', 'repair'], fix: ['repair', 'maintenance'], repair: ['maintenance'], leak: ['water', 'damage', 'repair'],
  commission: ['compensation', 'split'], split: ['commission', 'compensation'], listing: ['listings'], lead: ['referral'], expense: ['reimbursement'], vacation: ['leave', 'time'],
};

export function stem(w) {
  w = stem1(w);
  return w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w;
}
function stem1(w) {
  if (w.length <= 4) return w;
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.endsWith('ing') && w.length > 6) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('es') && /(sh|ch|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function words(text) {
  return String(text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
}

/** Builds an index over [{text, title, ref, ...}]. */
export function makeIndex(items) {
  const docs = items.map((it) => {
    const tf = new Map();
    const add = (w, n = 1) => tf.set(w, (tf.get(w) ?? 0) + n);
    for (const w of words(it.text)) add(stem(w));
    for (const w of words(`${it.title ?? ''} ${it.title ?? ''} ${it.ref ?? ''}`)) add(stem(w), 2);
    let len = 0;
    for (const n of tf.values()) len += n;
    return { item: it, tf, len };
  });
  const df = new Map();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  const avg = docs.reduce((a, d) => a + d.len, 0) / (docs.length || 1);
  return { docs, df, avg, n: docs.length };
}

/** Returns the best matches for a question: [{item, score}], best first. */
export function search(index, question, { limit = 6, k1 = 1.4, b = 0.75 } = {}) {
  const terms = new Map();
  for (const w of words(question)) {
    terms.set(stem(w), Math.max(terms.get(stem(w)) ?? 0, 1));
    for (const s of SAME[w] ?? SAME[stem(w)] ?? []) if (!terms.has(stem(s))) terms.set(stem(s), 0.5);
  }
  const scored = [];
  for (const d of index.docs) {
    let score = 0;
    for (const [t, weight] of terms) {
      const f = d.tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (index.n - index.df.get(t) + 0.5) / (index.df.get(t) + 0.5));
      score += weight * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.len / index.avg))));
    }
    if (score > 0) scored.push({ item: d.item, score });
  }
  return scored.sort((a, b2) => b2.score - a.score).slice(0, limit);
}
