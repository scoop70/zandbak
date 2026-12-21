// Vlakbij – bronnen: Wikipedia (geosearch + artikeltekst) en Wikidata (personen).
// Werkt in de browser én in Node: de fetch-functie en headers worden meegegeven.

import { RADIUS_KM, GEOSEARCH_MAX_KM, haversineKm, scoreCandidate, cleanWikiExtract, coverCenters } from './core.js';

const TIMEOUT_MS = 12000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wikipedia geeft "429 Too Many Requests" bij een piek aan verzoeken. Daarom per host:
// max. 2 tegelijk, minstens 200 ms tussen de starts, en bij 429/503 even wachten en opnieuw proberen.
const hostQueues = new Map();
function hostSlot(host) {
  let q = hostQueues.get(host);
  if (!q) hostQueues.set(host, (q = { active: 0, last: 0, waiting: [] }));
  return q;
}
async function acquire(q, max = 2, gapMs = 200) {
  while (q.active >= max) await new Promise((r) => q.waiting.push(r));
  q.active++;
  const wait = q.last + gapMs - Date.now();
  q.last = Math.max(Date.now(), q.last + gapMs);
  if (wait > 0) await sleep(wait);
}
function release(q) {
  q.active--;
  q.waiting.shift()?.();
}

export const RETRY_DELAYS_MS = [1500, 4000];

export async function getJson(url, { fetchImpl = fetch, headers = {}, timeout = TIMEOUT_MS, retryDelays = RETRY_DELAYS_MS } = {}) {
  const host = new URL(url).host;
  const throttled = /(^|\.)wikipedia\.org$/.test(host);
  for (let attempt = 0; ; attempt++) {
    const q = throttled ? hostSlot(host) : null;
    if (q) await acquire(q);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetchImpl(url, { headers, signal: ctrl.signal });
      if (res.ok) return await res.json();
    } finally {
      clearTimeout(timer);
      if (q) release(q);
    }
    if ((res.status === 429 || res.status === 503) && attempt < retryDelays.length) {
      const ra = Number(res.headers?.get?.('retry-after'));
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 8000) : retryDelays[attempt]);
      continue;
    }
    throw Object.assign(new Error(`HTTP ${res.status} bij ${host}`), { status: res.status });
  }
}

function apiUrl(lang, params) {
  const u = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  const all = { action: 'query', format: 'json', formatversion: '2', origin: '*', ...params };
  for (const [k, v] of Object.entries(all)) u.searchParams.set(k, String(v));
  return u.toString();
}

export function articleUrl(lang, title) {
  return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

/**
 * Alle Wikipedia-artikelen met coördinaten binnen RADIUS_KM.
 * Wikipedia-geosearch kapt af op 10 000 m en 500 resultaten per zoekopdracht; voor 20 km zoeken we
 * daarom in 7 cirkels van 10 km (midden + ring) en voegen de resultaten samen.
 */
export async function wikiGeoCandidates(lang, center, opts = {}) {
  const pages = new Map();
  const circles = coverCenters(center);
  // getJson verdeelt de verzoeken al over de tijd; het middelpunt eerst, dat is het belangrijkst.
  const results = await Promise.allSettled(circles.map((c) => geosearchCircle(lang, c, opts)));
  if (results[0].status === 'rejected') throw results[0].reason; // middelpunt mislukt = echte fout
  let failed = 0;
  for (const r of results) {
    if (r.status !== 'fulfilled') {
      failed++;
      continue;
    }
    for (const p of r.value) {
      const prev = pages.get(p.pageid) || {};
      pages.set(p.pageid, { ...prev, ...p, coordinates: p.coordinates || prev.coordinates });
    }
  }
  const out = toCandidates(lang, center, pages.values());
  // Niet alle cirkels gelukt? Dan mag de app dit resultaat gebruiken, maar niet lang bewaren.
  out.partial = failed > 0;
  return out;
}

async function geosearchCircle(lang, center, opts) {
  const params = {
    generator: 'geosearch',
    ggscoord: `${center.lat.toFixed(5)}|${center.lon.toFixed(5)}`,
    ggsradius: Math.min(GEOSEARCH_MAX_KM, RADIUS_KM) * 1000,
    ggslimit: 500,
    ggsnamespace: 0,
    prop: 'coordinates|description|info|pageprops',
    colimit: 'max',
    ppprop: 'disambiguation|wikibase_item',
  };
  const pages = new Map();
  let cont = {};
  for (let round = 0; round < 2; round++) {
    const data = await getJson(apiUrl(lang, { ...params, ...cont }), opts);
    for (const p of data?.query?.pages || []) {
      const prev = pages.get(p.pageid) || {};
      pages.set(p.pageid, { ...prev, ...p, coordinates: p.coordinates || prev.coordinates });
    }
    if (!data.continue) break;
    cont = data.continue;
  }
  return pages.values();
}

function toCandidates(lang, center, pages) {
  const out = [];
  for (const p of pages) {
    if (p.pageprops && 'disambiguation' in p.pageprops) continue;
    const co = p.coordinates?.[0];
    if (!co) continue;
    const distKm = haversineKm(center, { lat: co.lat, lon: co.lon });
    if (distKm > RADIUS_KM) continue;
    const c = {
      key: `${lang}:${p.title}`,
      lang,
      title: p.title,
      description: p.description || '',
      length: p.length || 0,
      qid: p.pageprops?.wikibase_item || null,
      lat: co.lat,
      lon: co.lon,
      distKm,
      kind: 'plek',
      secondary: lang !== 'nl',
    };
    c.score = scoreCandidate(c);
    out.push(c);
  }
  return out;
}

/**
 * Personen die (volgens Wikidata) geboren zijn in een plaats binnen RADIUS_KM
 * en een artikel op de Nederlandstalige Wikipedia hebben.
 */
export async function wikidataPeople(center, opts = {}) {
  const query = `
SELECT ?person ?personLabel ?placeLabel ?loc ?dist ?article WHERE {
  SERVICE wikibase:around {
    ?place wdt:P625 ?loc .
    bd:serviceParam wikibase:center "Point(${center.lon} ${center.lat})"^^geo:wktLiteral .
    bd:serviceParam wikibase:radius "${RADIUS_KM}" .
    bd:serviceParam wikibase:distance ?dist .
  }
  ?person wdt:P19 ?place ; wdt:P31 wd:Q5 .
  ?article schema:about ?person ; schema:isPartOf <https://nl.wikipedia.org/> .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "nl,en". }
} ORDER BY ?dist LIMIT 800`;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  const data = await getJson(url, { ...opts, timeout: 20000, headers: { Accept: 'application/sparql-results+json', ...(opts.headers || {}) } });
  const seen = new Set();
  const out = [];
  for (const b of data?.results?.bindings || []) {
    const articleUrl = b.article?.value;
    if (!articleUrl || seen.has(articleUrl)) continue;
    seen.add(articleUrl);
    const title = decodeURIComponent(articleUrl.split('/wiki/')[1] || '').replace(/_/g, ' ');
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.loc?.value || '');
    if (!title || !m) continue;
    const c = {
      key: `nl:${title}`,
      lang: 'nl',
      title,
      description: `geboren in ${b.placeLabel?.value || ''}`,
      personPlace: b.placeLabel?.value || '',
      length: 0,
      qid: (b.person?.value || '').split('/').pop() || null,
      lat: Number(m[2]),
      lon: Number(m[1]),
      distKm: Number(b.dist?.value ?? haversineKm(center, { lat: Number(m[2]), lon: Number(m[1]) })),
      kind: 'persoon',
    };
    c.score = scoreCandidate(c);
    out.push(c);
  }
  return out;
}

/** Volledige (opgeschoonde) artikeltekst + afbeelding van één artikel. */
export async function wikiArticle(lang, title, opts = {}) {
  const data = await getJson(
    apiUrl(lang, {
      prop: 'extracts|pageimages|info|coordinates',
      titles: title,
      redirects: 1,
      explaintext: 1,
      exsectionformat: 'wiki',
      piprop: 'thumbnail|name',
      pithumbsize: 960,
      inprop: 'url',
    }),
    opts
  );
  const p = data?.query?.pages?.[0];
  if (!p || p.missing) throw new Error(`Artikel niet gevonden: ${title}`);
  return {
    lang,
    title: p.title,
    url: p.fullurl || articleUrl(lang, p.title),
    text: cleanWikiExtract(p.extract || ''),
    image: p.thumbnail?.source || null,
    imageName: p.pageimage || null,
    lat: p.coordinates?.[0]?.lat ?? null,
    lon: p.coordinates?.[0]?.lon ?? null,
  };
}

/** Welke extra Wikipedia-taal past bij het land (voor als je op vakantie bent). */
export function localLanguageFor(countryCode) {
  const map = {
    de: 'de', at: 'de', ch: 'de', fr: 'fr', lu: 'fr', es: 'es', it: 'it', pt: 'pt',
    dk: 'da', se: 'sv', no: 'no', pl: 'pl', cz: 'cs', gr: 'el', hr: 'hr', tr: 'tr',
  };
  return map[(countryCode || '').toLowerCase()] || null;
}
