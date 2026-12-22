// Vlakbij – maakt met Claude van een bronartikel één weetje + tekst om te delen.
import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM, SCHEMA, buildUserContent, interpretWeetje } from '../public/js/prompt.js';

export const MODEL = process.env.VLAKBIJ_MODEL || 'claude-opus-5-5';
const EFFORT = process.env.VLAKBIJ_EFFORT || 'low'; // low = snel genoeg voor een mobiele app

let client = null;
export function getClient() {
  // Leest ANTHROPIC_API_KEY (of een `ant auth login`-profiel) uit de omgeving.
  if (!client) client = new Anthropic();
  return client;
}

// Voor tests: een nagebootste client injecteren.
export function setClient(c) {
  client = c;
}

export function aiConfigured() {
  if (process.env.VLAKBIJ_AI === 'off') return false;
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.VLAKBIJ_AI === 'on');
}

export class AiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export async function makeWeetje({ article, placeName, distanceKm, personPlace, horeca = false }) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // bij een onterechte weigering neemt een ander model het over
    system: SYSTEM,
    output_config: {
      effort: EFFORT,
      format: { type: 'json_schema', schema: SCHEMA },
    },
    messages: [{ role: 'user', content: buildUserContent({ article, placeName, distanceKm, personPlace, horeca }) }],
  });

  if (response.stop_reason === 'refusal') throw new AiError('Het model wilde dit artikel niet verwerken.');
  if (response.stop_reason === 'max_tokens') throw new AiError('Antwoord van het model was onvolledig.');
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock) throw new AiError('Leeg antwoord van het model.');

  let out;
  try {
    out = JSON.parse(textBlock.text);
  } catch {
    throw new AiError('Antwoord van het model was geen geldige JSON.');
  }
  // Anti-hallucinatie (in interpretWeetje): het citaat moet echt in de bron staan.
  return { ...interpretWeetje(out, { article, personPlace, horeca }), model: response.model };
}
