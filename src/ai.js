// Talks to an AI service with your own key: Anthropic, OpenAI, or any service
// that speaks OpenAI's chat format (set its address). Returns the reply's text.

export class AIError extends Error {}

export const PROVIDERS = {
  anthropic: { name: 'Anthropic', defaultModel: 'claude-sonnet-5-5', base: 'https://api.anthropic.com' },
  openai: { name: 'OpenAI', defaultModel: '', base: 'https://api.openai.com' },
  compatible: { name: 'OpenAI-compatible', defaultModel: '', base: '' },
};

async function readError(res) {
  const text = await res.text().catch(() => '');
  try { const j = JSON.parse(text); const m = j.error?.message ?? j.error ?? j.message ?? text; return typeof m === 'string' ? m : JSON.stringify(m); } catch { return text.slice(0, 300) || `HTTP ${res.status}`; }
}

/** settings: {provider, model, key, baseUrl}. Returns the text of the reply. */
export async function complete(settings, { system, user, maxTokens = 4000 }, { fetch: doFetch = fetch, timeoutMs = 90e3 } = {}) {
  const p = PROVIDERS[settings?.provider];
  if (!p) throw new AIError('Choose an AI service in Settings.');
  if (!settings.key && settings.provider !== 'compatible') throw new AIError(`Add your ${p.name} key in Settings.`);
  const model = settings.model || p.defaultModel;
  if (!model) throw new AIError('Choose a model in Settings.');
  const base = String(settings.baseUrl || p.base).replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new AIError('Give the AI service\'s address in Settings, like https://example.com.');
  let res;
  const call = (url, init) => doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  try {
    if (settings.provider === 'anthropic') {
      res = await call(`${base}/v1/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': settings.key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }) });
    } else {
      const url = /\/v1$/.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
      res = await call(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(settings.key ? { Authorization: `Bearer ${settings.key}` } : {}) }, body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
    }
  } catch (e) { throw new AIError(`Couldn't reach ${p.name}: ${e.name === 'TimeoutError' ? 'it took too long to answer' : e.message}`); }
  if (!res.ok) {
    const msg = await readError(res);
    if (res.status === 401 || res.status === 403) throw new AIError(`${p.name} turned down the key: ${msg}`);
    if (res.status === 429) throw new AIError(`${p.name} says you've hit a rate or spending limit: ${msg}`);
    throw new AIError(`${p.name} said: ${msg}`);
  }
  const j = await res.json();
  if (settings.provider === 'anthropic') {
    if (j.stop_reason === 'refusal') throw new AIError(`${p.name} declined to answer this question.`);
    return (j.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  return String(j.choices?.[0]?.message?.content ?? '');
}
