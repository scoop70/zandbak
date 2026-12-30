// Vlakbij – beoordelingen (rating, aantal reviews, Michelinsterren) voor uitgaanstips.
//
// OpenStreetMap heeft geen beoordelingen, dus die komen van elders:
//   1. Google Places API (New)   – als GOOGLE_PLACES_API_KEY is ingesteld. Exact en snel.
//   2. Claude met webzoeken       – als de AI is ingesteld. Een cijfer telt alleen mee als de
//                                   bronpagina echt in de zoekresultaten zat.
// Niets gevonden → null; de app toont dan gewoon geen rating.
import { getClient, aiConfigured, MODEL } from './ai.js';
import { cleanRating, haversineKm } from '../public/js/core.js';

const PLACES_URL = 'https://places.googleapis.com/v1/places:searchText';
const MAX_MATCH_M = 300; // Google-resultaat moet binnen 300 m van het OSM-punt liggen

export function ratingProvider() {
  if (process.env.GOOGLE_PLACES_API_KEY) return 'google';
  if (process.env.VLAKBIJ_RATINGS === 'off') return null;
  return aiConfigured() ? 'websearch' : null;
}

/** Overlap van woorden in twee namen (0–1), voor het matchen van OSM ↔ Google. */
export function nameSimilarity(a, b) {
  const words = (s) => new Set(String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w.length > 1 && !STOP.has(w)));
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size);
}
const STOP = new Set(['de', 'het', 'een', 'restaurant', 'cafe', 'eetcafe', 'bar', 'grand', 'brasserie', 'the', 'van', 'en']);

// ── 1. Google Places ─────────────────────────────────────────────────────
export async function googleRating(venue, { fetchImpl = fetch, key = process.env.GOOGLE_PLACES_API_KEY } = {}) {
  const res = await fetchImpl(PLACES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'places.displayName,places.rating,places.userRatingCount,places.googleMapsUri,places.location',
    },
    body: JSON.stringify({
      textQuery: [venue.name, venue.city].filter(Boolean).join(' '),
      languageCode: 'nl',
      maxResultCount: 5,
      locationBias: { circle: { center: { latitude: venue.lat, longitude: venue.lon }, radius: 500 } },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google Places HTTP ${res.status}`);
  const data = await res.json();
  const best = (data.places || [])
    .map((p) => ({
      p,
      m: haversineKm({ lat: venue.lat, lon: venue.lon }, { lat: p.location?.latitude, lon: p.location?.longitude }) * 1000,
      s: nameSimilarity(venue.name, p.displayName?.text || ''),
    }))
    .filter((x) => x.m <= MAX_MATCH_M && x.s >= 0.5)
    .sort((a, b) => b.s - a.s || a.m - b.m)[0];
  if (!best) return null;
  return cleanRating({ value: best.p.rating, scale: 5, count: best.p.userRatingCount, source: 'Google', url: best.p.googleMapsUri });
}

// ── 2. Claude met webzoeken ──────────────────────────────────────────────
const SYSTEM = `Je zoekt voor de app "Vlakbij" de beoordeling van één horecazaak op. Gebruik de zoektool.
Regels:
- Zoek de gemiddelde beoordeling (bijv. Google, Tripadvisor, TheFork, Iens) en of de zaak Michelinsterren heeft volgens de Michelingids (guide.michelin.com).
- Neem een cijfer ALLEEN over als het letterlijk op een gevonden pagina staat, en geef de exacte URL van die pagina. Raad niets, schat niets, reken niets om.
- Controleer dat de pagina over DEZE zaak gaat (naam én plaats). Bij twijfel: null.
- Bib Gourmand of een vermelding zonder ster telt niet als ster.
Antwoord als laatste met uitsluitend dit JSON-object, zonder uitleg:
{"rating": getal of null, "rating_scale": 5 of 10 of null, "rating_count": getal of null, "rating_source": "naam van het platform" of null, "rating_url": "https://..." of null, "michelin_stars": 1, 2, 3 of null, "michelin_url": "https://..." of null}`;

const normUrl = (u) => {
  try {
    const x = new URL(u);
    return (x.host.replace(/^www\./, '') + x.pathname.replace(/\/$/, '')).toLowerCase();
  } catch {
    return '';
  }
};

/** Alle URL's die de zoektool echt heeft teruggegeven (resultaten én citaten). */
export function foundUrls(content) {
  const urls = new Set();
  for (const b of content || []) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) if (r.url) urls.add(normUrl(r.url));
    }
    if (b.type === 'text') for (const c of b.citations || []) if (c.url) urls.add(normUrl(c.url));
  }
  urls.delete('');
  return urls;
}

export function parseRatingJson(text) {
  const s = text.lastIndexOf('{"rating"') >= 0 ? text.lastIndexOf('{"rating"') : text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < s) return null;
  try {
    return JSON.parse(text.slice(s, e + 1));
  } catch {
    return null;
  }
}

export async function webSearchRating(venue) {
  const client = getClient();
  const where = [venue.street, venue.city || venue.placeName].filter(Boolean).join(', ');
  const messages = [
    {
      role: 'user',
      content: `Zaak: ${venue.name}\nAdres/plaats: ${where || 'onbekend'}\nCoördinaten: ${venue.lat?.toFixed(5)}, ${venue.lon?.toFixed(5)}${venue.website ? `\nWebsite: ${venue.website}` : ''}`,
    },
  ];
  const all = [];
  let response;
  for (let i = 0; i < 4; i++) {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'low' },
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 4, user_location: { type: 'approximate', country: 'NL' } }],
      messages,
    });
    all.push(...response.content);
    // Lange zoekbeurt gepauzeerd: antwoord ongewijzigd terugsturen, dan gaat de server verder.
    if (response.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: response.content });
  }
  if (response.stop_reason === 'refusal') return null;

  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const out = parseRatingJson(text);
  if (!out) return null;
  const seen = foundUrls(all);
  const ratingOk = out.rating_url && seen.has(normUrl(out.rating_url));
  const michelinOk = /^guide\.michelin\.com\//.test(normUrl(out.michelin_url || '')) && seen.has(normUrl(out.michelin_url));
  return cleanRating({
    value: ratingOk ? out.rating : null,
    scale: out.rating_scale,
    count: ratingOk ? out.rating_count : null,
    source: ratingOk ? out.rating_source : '',
    url: ratingOk ? out.rating_url : '',
    michelin: michelinOk ? out.michelin_stars : null,
    michelinUrl: michelinOk ? out.michelin_url : '',
  });
}

/** venue: { name, lat, lon, street?, city?, placeName?, website? } */
export async function findRating(venue, opts = {}) {
  const provider = ratingProvider();
  if (!provider || !venue?.name || !Number.isFinite(venue.lat)) return { rating: null, provider };
  const rating = provider === 'google' ? await googleRating(venue, opts) : await webSearchRating(venue);
  return { rating, provider };
}
