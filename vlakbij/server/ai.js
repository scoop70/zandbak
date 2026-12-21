// Vlakbij – maakt met Claude van een bronartikel één weetje + tekst om te delen.
import Anthropic from '@anthropic-ai/sdk';
import { formatDistance, quoteInSource, wordCount, cleanCaption } from '../public/js/core.js';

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

const SYSTEM = `Je bent de redacteur van "Vlakbij", een app die mensen verrast met bijzondere weetjes over hun directe omgeving (binnen 10 km).

Je krijgt de tekst van één Wikipedia-artikel, of de gegevens van één plek uit OpenStreetMap. Jouw taak:
1. Kies uit de brontekst het ENE meest verrassende, plaatsgebonden weetje: iets waarvan een lokale bewoner denkt "Wauw, dat wist ik niet, en dat is gewoon hier vlakbij!". Denk aan opmerkelijke gebeurtenissen, vreemde details, records, verdwenen plekken, bijzondere personen, natuur of lokale eigenaardigheden. Vermijd saaie basisfeiten (inwonertal, oppervlakte, stichtingsjaar zonder twist) en de meest voor de hand liggende toeristische kenmerken.
2. Gebruik UITSLUITEND informatie die letterlijk in de brontekst staat. Voeg nooit feiten, jaartallen, namen, getallen, oorzaken of details toe uit eigen kennis. Overdrijf niet en trek geen conclusies die de bron niet trekt.
3. Bepaal de betrouwbaarheid:
   - "feit": de bron presenteert het als vaststaand.
   - "onzeker": de bron gebruikt woorden als vermoedelijk, waarschijnlijk, zou, naar verluidt. Formuleer dan ook in de tekst voorzichtig.
   - "legende": het is een sage, volksverhaal, overlevering of bijgeloof. Maak in de tekst ondubbelzinnig duidelijk dat het een legende is.
4. Schrijf een Nederlandstalige tekst van 50–100 woorden:
   - Begin met een pakkende openingszin (variatie! bijvoorbeeld in de stijl van de meegegeven openingssuggestie).
   - Noem de plaatsnaam of locatie.
   - Vertel het verrassende feit met een leuke invalshoek of twist.
   - Vlot, toegankelijk, enthousiast; 2–4 passende emoji's.
   - GEEN hashtags, GEEN afsluitende vraag aan de lezer, en geen opmerking als "klaar voor Instagram". Eindig gewoon met het verhaal.
5. "quote": kopieer de zin(nen) uit de brontekst waarop het weetje rust, LETTERLIJK en ongewijzigd.
6. Zet "usable" op false als de tekst geen weetje bevat dat écht aan deze plek gebonden én interessant is. Vul de andere velden dan zo kort mogelijk in.
Is de brontekst in een andere taal, schrijf dan toch in het Nederlands, maar kopieer de quote in de oorspronkelijke taal.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['usable', 'headline', 'fact', 'quote', 'kind', 'caption'],
  properties: {
    usable: { type: 'boolean' },
    headline: { type: 'string', description: 'Pakkende kop van max. 8 woorden' },
    fact: { type: 'string', description: 'Neutrale samenvatting van het weetje in één zin' },
    quote: { type: 'string', description: 'Letterlijke zin(nen) uit de brontekst' },
    kind: { type: 'string', enum: ['feit', 'onzeker', 'legende'] },
    caption: { type: 'string', description: 'De volledige tekst met emoji, zonder hashtags en zonder afsluitende vraag' },
  },
};

const OPENER_STYLES = [
  'Hier vlakbij {plaats} ligt een plek met een bijzonder verhaal…',
  'Wist je dat hier, op nog geen paar kilometer afstand…',
  'Je loopt er misschien dagelijks langs, maar wist je dat…',
  'Een opmerkelijk stukje geschiedenis, gewoon hier om de hoek!',
  'Dit is misschien wel een van de vreemdste weetjes uit deze omgeving…',
  'Wat veel mensen niet weten over deze plek…',
  'Een eigen openingszin die past bij het verhaal',
];

export class AiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export async function makeWeetje({ article, placeName, distanceKm, personPlace, horeca = false }) {
  const opener = OPENER_STYLES[Math.floor(Math.random() * OPENER_STYLES.length)];
  const context = [
    `Huidige locatie van de gebruiker: ${placeName || 'onbekend'}`,
    `Onderwerp van het artikel: ${article.title}`,
    distanceKm != null ? `Afstand vanaf de gebruiker: ${formatDistance(distanceKm)}` : null,
    personPlace
      ? `Dit artikel gaat over een persoon die volgens Wikidata geboren is in ${personPlace} (binnen 10 km). Verbind het weetje met die plek.`
      : null,
    horeca
      ? 'Dit is een bijzondere horeca- of uitgaansplek: schrijf het als uitgaanstip en vertel wat de plek bijzonder maakt. Verzin GEEN menu, gerechten, prijzen, sfeer, beoordelingen of sterren: gebruik alleen wat in de brontekst staat.'
      : null,
    article.osm
      ? 'De brontekst bestaat uit gegevens uit OpenStreetMap. Kopieer voor "quote" de regel(s) uit de brontekst waarop het weetje rust.'
      : null,
    `Openingssuggestie: ${opener}`,
  ]
    .filter(Boolean)
    .join('\n');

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
    messages: [
      {
        role: 'user',
        content: `${context}\n\n<brontekst bron="${article.url}">\n${article.text}\n</brontekst>`,
      },
    ],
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

  // Anti-hallucinatie: het citaat moet echt in de bron staan.
  const verified = out.usable ? quoteInSource(out.quote, article.text) : false;
  return {
    usable: Boolean(out.usable) && verified,
    rejectedReason: out.usable && !verified ? 'citaat niet terug te vinden in de bron' : out.usable ? null : 'geen bruikbaar weetje',
    headline: String(out.headline || '').trim(),
    fact: String(out.fact || '').trim(),
    quote: String(out.quote || '').trim(),
    kind: out.kind === 'legende' || out.kind === 'onzeker' ? out.kind : horeca ? 'horeca' : personPlace ? 'persoon' : out.kind,
    caption: cleanCaption(out.caption),
    words: wordCount(cleanCaption(out.caption)),
    verified,
    model: response.model,
  };
}
