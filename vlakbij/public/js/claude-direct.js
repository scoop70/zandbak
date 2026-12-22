// Vlakbij – Claude rechtstreeks vanuit de browser, met de eigen API-sleutel van de gebruiker.
// Bedoeld voor de versie zonder server (bv. GitHub Pages). De sleutel staat alleen in de localStorage van
// dit apparaat en gaat alleen naar api.anthropic.com. Gewone fetch: deze statische site heeft geen bundler.
import { SYSTEM, SCHEMA, buildUserContent, interpretWeetje } from './prompt.js';

const KEY_STORE = 'vlakbij:anthropicKey';
export const DIRECT_MODEL = 'claude-opus-5-5';

export function getDirectKey() {
  try {
    return localStorage.getItem(KEY_STORE) || '';
  } catch {
    return '';
  }
}
export function setDirectKey(k) {
  try {
    if (k) localStorage.setItem(KEY_STORE, k.trim());
    else localStorage.removeItem(KEY_STORE);
  } catch {
    /* privémodus: dan alleen voor deze sessie niet bewaard */
  }
}
export const looksLikeKey = (k) => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(String(k || '').trim());

export class DirectError extends Error {
  constructor(message, status, type) {
    super(message);
    this.status = status;
    this.type = type;
  }
}

export async function makeWeetjeDirect({ key = getDirectKey(), article, placeName, distanceKm, personPlace, horeca = false, fetchImpl = fetch }) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      // Vereist voor aanroepen vanuit de browser; de sleutel is van de gebruiker zelf.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: DIRECT_MODEL,
      max_tokens: 16000,
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: buildUserContent({ article, placeName, distanceKm, personPlace, horeca }) }],
    }),
    signal: AbortSignal.timeout(90000),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* geen JSON */
  }
  if (!res.ok) {
    const type = data?.error?.type || '';
    const msg =
      res.status === 401 ? 'De Claude-sleutel klopt niet.'
      : res.status === 403 ? 'Deze Claude-sleutel heeft geen toegang.'
      : res.status === 429 ? 'Even te veel verzoeken bij Claude.'
      : res.status === 529 ? 'Claude is even overbelast.'
      : type === 'invalid_request_error' && /credit/i.test(data?.error?.message || '') ? 'Het tegoed van je Claude-account is op.'
      : `Claude gaf een fout (${res.status}).`;
    throw new DirectError(msg, res.status, type);
  }
  if (data.stop_reason === 'refusal') throw new DirectError('Claude wilde dit artikel niet verwerken.', 200, 'refusal');
  if (data.stop_reason === 'max_tokens') throw new DirectError('Antwoord van Claude was onvolledig.', 200, 'max_tokens');
  const text = (data.content || []).find((b) => b.type === 'text')?.text;
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    throw new DirectError('Antwoord van Claude was geen geldige JSON.', 200, 'json');
  }
  return { ...interpretWeetje(out, { article, personPlace, horeca }), model: data.model };
}
