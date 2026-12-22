// Vlakbij – de app: locatie → kandidaten binnen 20 km (Wikipedia, OSM-horeca) → weetje → tekst.
import {
  cleanCaption,
  formatDistance,
  haversineKm,
  weightedPick,
  pickFactSentences,
  bestSentenceScore,
  minSentenceScore,
  templateCaption,
  categoryOf,
  isPersonArticle,
  INCLUDE_PEOPLE,
  pickCategory,
  cleanRating,
  ratingLine,
  RADIUS_KM,
} from './core.js';
import { wikiGeoCandidates, wikidataPeople, wikiArticle, localLanguageFor } from './wiki.js';
import { cached, cacheGet, cacheSet, isSeen, markSeen, unmarkSeen } from './store.js';
import { getDirectKey, setDirectKey, looksLikeKey, makeWeetjeDirect } from './claude-direct.js';
import { osmHorecaCandidates, osmFactsText, osmSentences, osmUrl, parseWikipediaTag, horecaTypeNl, cuisineNl, openingHoursNl } from './osm.js';

const API = String(window.VLAKBIJ_API_BASE ?? '').replace(/\/$/, '');
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const MAX_ATTEMPTS = 6;
const HORECA_SHARE = 0.25; // ongeveer 1 op de 4 weetjes is een uitgaanstip

const $ = (id) => document.getElementById(id);
const el = {
  stage: $('stage'),
  again: $('againButton'),
  refresh: $('refreshLocation'),
  locButton: $('locButton'),
  locName: $('locName'),
  locSub: $('locSub'),
  powered: $('powered'),
  toast: $('toast'),
  sheet: $('placeSheet'),
  placeForm: $('placeForm'),
  placeInput: $('placeInput'),
  placeNote: $('placeNote'),
  placeResults: $('placeResults'),
  useGps: $('useGps'),
  closeSheet: $('closeSheet'),
  tpl: $('cardTpl'),
};

const state = {
  backend: false,
  ai: false,
  center: null, // { lat, lon }
  place: null, // { label, short, cc }
  pool: [],
  gen: 0, // verhoogt bij elke nieuwe locatie; oude verzoeken worden genegeerd
  current: null,
  prefetch: null,
  busy: false,
};

/* ================= Hulpjes ================= */

let toastTimer;
function toast(msg, ms = 2200) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(opts.timeout || 15000) });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* geen JSON */
  }
  if (!res.ok) {
    const err = new Error(body?.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

function setBusy(busy) {
  state.busy = busy;
  el.again.disabled = busy || !state.center;
  el.again.classList.toggle('busy', busy);
}

/* ================= Backend ================= */

async function detectBackend() {
  try {
    const j = await fetchJson(`${API}/api/health`, { timeout: 4000 });
    state.backend = Boolean(j?.ok);
    state.ai = Boolean(j?.ai);
    state.ratings = j?.ratings || null;
  } catch {
    state.backend = false;
    state.ai = false;
    state.ratings = null;
  }
  updatePowered();
}

function useDirect() {
  return !state.ai && Boolean(getDirectKey()) && !state.directKeyBad;
}

function updatePowered() {
  el.powered.textContent = state.ai
    ? 'Bronnen: Wikipedia & OpenStreetMap · tekst door AI, gecontroleerd tegen de bron'
    : useDirect()
      ? 'Bronnen: Wikipedia & OpenStreetMap · tekst door Claude (eigen sleutel), gecontroleerd tegen de bron ·'
      : 'Bronnen: Wikipedia & OpenStreetMap · tekst letterlijk uit de bron samengesteld ·';
  const kb = document.getElementById('keyButton');
  if (kb) {
    kb.hidden = state.ai; // met een server is er al AI
    kb.textContent = useDirect() ? '⚙️ Claude-sleutel' : '✨ Nederlandse tekst met Claude';
  }
}

/* ================= Eigen Claude-sleutel ================= */

// Weetje via Claude met de eigen sleutel; resultaat 7 dagen bewaard zodat je niet twee keer betaalt.
async function directWeetje(cand, article, { horeca = false } = {}) {
  try {
    return await cached(`ai1:${cand.key}|${state.place?.short || ''}`, 7 * DAY, () =>
      makeWeetjeDirect({ article, placeName: state.place?.short, distanceKm: cand.distKm, personPlace: cand.personPlace, horeca })
    );
  } catch (e) {
    console.warn('Vlakbij: Claude (eigen sleutel) mislukt, terugval op sjabloon', e);
    if ([401, 403].includes(e.status) || /tegoed/.test(e.message)) {
      state.directKeyBad = true; // niet blijven proberen tot de sleutel is aangepast
      updatePowered();
      toast(`${e.message} Teksten nu zonder AI – pas de sleutel aan via ⚙️.`, 5000);
    } else if (!state.directWarned) {
      state.directWarned = true;
      toast(`${e.message} Deze tekst komt letterlijk uit de bron.`, 3500);
    }
    return undefined; // undefined = val terug op het sjabloon
  }
}

function setupKeySheet() {
  const sheet = document.getElementById('keySheet');
  const input = document.getElementById('keyInput');
  const status = document.getElementById('keyStatus');
  const show = (msg, ok) => {
    status.textContent = msg;
    status.className = `key-status ${ok ? 'ok' : 'bad'}`;
  };
  document.getElementById('keyButton').addEventListener('click', () => {
    input.value = '';
    const k = getDirectKey();
    if (k) show(`Sleutel ingesteld (…${k.slice(-4)})${state.directKeyBad ? ' – werkte niet' : ''}`, !state.directKeyBad);
    else status.textContent = '';
    sheet.showModal();
  });
  document.getElementById('keyForm').addEventListener('submit', (ev) => {
    const v = input.value.trim();
    if (!looksLikeKey(v)) {
      ev.preventDefault();
      show('Dat lijkt geen Claude API-sleutel (die begint met sk-ant-).', false);
      return;
    }
    setDirectKey(v);
    state.directKeyBad = false;
    state.directWarned = false;
    state.prefetch = null; // het volgende weetje opnieuw maken, nu met Claude
    updatePowered();
    toast('Sleutel opgeslagen – nieuwe weetjes krijgen een Nederlandse tekst.', 3000);
  });
  document.getElementById('keyRemove').addEventListener('click', () => {
    setDirectKey('');
    state.directKeyBad = false;
    updatePowered();
    sheet.close();
    toast('Sleutel verwijderd.');
  });
  document.getElementById('keyClose').addEventListener('click', () => sheet.close());
}

/* ================= Geocoding ================= */

function placeFromNominatim(j) {
  const a = j?.address || {};
  const local = a.neighbourhood || a.suburb || a.quarter || a.hamlet || a.city_district;
  const town = a.village || a.town || a.city || a.municipality || a.county;
  const short = town || local || j?.name || 'Onbekende plek';
  const label = [local && local !== town ? local : null, town].filter(Boolean).join(', ') || short;
  return { label, short, cc: (a.country_code || '').toLowerCase() };
}

async function reverseGeocode(lat, lon) {
  const key = `rev:${lat.toFixed(3)},${lon.toFixed(3)}`;
  return cached(key, 30 * DAY, async () => {
    const j = state.backend
      ? await fetchJson(`${API}/api/geocode/reverse?lat=${lat}&lon=${lon}`)
      : await fetchJson(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=14&accept-language=nl&lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`
        );
    return placeFromNominatim(j);
  });
}

async function searchPlaces(q) {
  const j = state.backend
    ? await fetchJson(`${API}/api/geocode/search?q=${encodeURIComponent(q)}`)
    : await fetchJson(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&accept-language=nl&q=${encodeURIComponent(q)}`
      );
  return (j || []).map((r) => ({
    lat: Number(r.lat),
    lon: Number(r.lon),
    display: r.display_name,
    place: placeFromNominatim(r),
  }));
}

/* ================= Locatie ================= */

function getGps() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(Object.assign(new Error('Je browser ondersteunt geen GPS-locatie.'), { code: 0 }));
      return;
    }
    if (!window.isSecureContext) {
      reject(Object.assign(new Error('GPS werkt alleen via een beveiligde (https) verbinding.'), { code: 0 }));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => reject(e),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  });
}

function gpsErrorText(e) {
  switch (e?.code) {
    case 1:
      return 'Je hebt geen toestemming gegeven voor je locatie. Kies hieronder zelf een plaats, of sta locatietoegang toe in je browserinstellingen.';
    case 2:
      return 'Je locatie kon niet worden bepaald. Staat GPS/locatievoorziening aan?';
    case 3:
      return 'Het bepalen van je locatie duurde te lang.';
    default:
      return e?.message || 'GPS is niet beschikbaar.';
  }
}

async function locate() {
  el.refresh.classList.add('spinning');
  el.locName.textContent = 'Locatie bepalen…';
  el.locSub.textContent = `straal ${RADIUS_KM} km`;
  renderLoading('Waar ben je?', 'We vragen je telefoon om je locatie.');
  try {
    const pos = await getGps();
    await setCenter({ lat: pos.lat, lon: pos.lon }, null, pos.acc);
  } catch (e) {
    el.locName.textContent = 'Locatie onbekend';
    renderNotice({
      emoji: '🧭',
      title: 'Geen GPS-locatie',
      text: gpsErrorText(e),
      action: { label: 'Kies een plaats', run: () => openSheet(gpsErrorText(e)) },
    });
    openSheet(gpsErrorText(e));
  } finally {
    el.refresh.classList.remove('spinning');
  }
}

async function setCenter(center, knownPlace = null, accuracy = null) {
  const gen = ++state.gen;
  state.center = center;
  state.pool = [];
  state.prefetch = null;
  state.current = null;
  setBusy(true);

  el.locName.textContent = knownPlace?.label || 'Plaatsnaam opzoeken…';
  el.locSub.textContent = `straal ${RADIUS_KM} km${accuracy && accuracy > 200 ? ` · nauwkeurigheid ±${Math.round(accuracy)} m` : ''}`;

  let place = knownPlace;
  if (!place) {
    try {
      place = await reverseGeocode(center.lat, center.lon);
    } catch {
      place = { label: `${center.lat.toFixed(3)}, ${center.lon.toFixed(3)}`, short: 'deze plek', cc: '' };
    }
  }
  if (gen !== state.gen) return;
  state.place = place;
  el.locName.textContent = place.label;

  renderLoading(`Verhalen zoeken binnen ${RADIUS_KM} km…`, `Rond ${place.short}`);
  try {
    await buildPool(gen);
    if (gen !== state.gen) return;
    await showNext(gen);
  } catch (e) {
    if (gen !== state.gen) return;
    handleError(e);
  }
}

/* ================= Kandidaten ================= */

async function buildPool(gen) {
  const { center, place } = state;
  const cellKey = `${center.lat.toFixed(2)},${center.lon.toFixed(2)}`; // ~1 km raster voor de cache
  // Let op: bij cache per ~1 km-cel rekenen we de afstand wél opnieuw uit vanaf de echte positie.
  const recompute = (list) =>
    list
      .map((c) => ({ ...c, distKm: haversineKm(center, c) }))
      .filter((c) => c.distKm <= RADIUS_KM);

  // Nederlands + de taal van het land. Engels alleen als aanvulling als dat te weinig oplevert:
  // elke taal kost 7 zoekopdrachten (20 km = 7 cirkels) en Wikipedia remt bij te veel verzoeken af.
  const langs = ['nl'];
  const local = localLanguageFor(place?.cc);
  if (local && local !== 'nl') langs.push(local);
  // In het buitenland ook altijd Engels: beter leesbaar dan bv. Spaans, en vaak meer artikelen dan nl.
  const abroad = place?.cc && !['nl', 'be'].includes(String(place.cc).toLowerCase());
  if (abroad) langs.push('en');

  // Alleen complete resultaten 3 dagen bewaren; een half resultaat (sommige cirkels mislukt) 10 minuten.
  const geo = async (lang) => {
    const key = `c:geo${RADIUS_KM}v2:${lang}:${cellKey}`;
    const hit = cacheGet(key);
    if (hit) return recompute(hit);
    const list = await wikiGeoCandidates(lang, center);
    cacheSet(key, list, list.partial ? 10 * 60e3 : 3 * DAY);
    return recompute(list);
  };
  const wikiJobs = langs.map(geo);
  const peopleJob = INCLUDE_PEOPLE
    ? cached(`people${RADIUS_KM}:${cellKey}`, 7 * DAY, () => wikidataPeople(center)).then(recompute)
    : Promise.resolve([]);
  const horecaJob = cached(`horeca${RADIUS_KM}:${cellKey}`, 3 * DAY, () => osmHorecaCandidates(center)).then(recompute);

  const results = await Promise.allSettled(wikiJobs);
  if (gen !== state.gen) return;
  const lists = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!lists.length) {
    const err = results.find((r) => r.status === 'rejected')?.reason;
    throw Object.assign(new Error('Wikipedia is nu niet bereikbaar.'), { cause: err, kind: 'network' });
  }
  // Personen staan uit: ook Wikipedia-artikelen over mensen eruit.
  const noPeople = (l) => (INCLUDE_PEOPLE ? l : l.filter((c) => !isPersonArticle(c)));
  mergeIntoPool(noPeople(lists.flat()));
  // Weinig gevonden? Dan Engelstalige Wikipedia erbij (op de achtergrond, of erop wachten als er bijna niets is).
  if (!abroad && state.pool.length < 40) {
    const enJob = geo('en')
      .then((l) => gen === state.gen && mergeIntoPool(noPeople(l)))
      .catch((e) => console.warn('Vlakbij: Engelstalige Wikipedia niet bereikbaar', e));
    if (state.pool.length < 5) await enJob;
  }

  // Personen komen erbij zodra Wikidata antwoordt (die query is soms traag).
  peopleJob
    .then((people) => {
      if (gen === state.gen) mergeIntoPool(people);
    })
    .catch(() => {});
  // Horeca uit OpenStreetMap komt er ook bij zodra Overpass antwoordt.
  horecaJob
    .then((list) => {
      if (gen === state.gen) mergeIntoPool(list);
    })
    .catch((e) => console.warn('Vlakbij: OpenStreetMap niet bereikbaar', e));
  // Weinig plekken? Even wachten op de uitgaanstips uit OpenStreetMap.
  if (state.pool.length < 5) await Promise.allSettled([peopleJob, horecaJob]);
  if (gen !== state.gen) return;
  if (!state.pool.length) throw Object.assign(new Error('empty'), { kind: 'empty' });
}

function mergeIntoPool(list) {
  const byKey = new Map(state.pool.map((c) => [c.key, c]));
  const byQid = new Map(state.pool.filter((c) => c.qid).map((c) => [c.qid, c]));
  for (const c of list) {
    if (byKey.has(c.key)) continue;
    // Zelfde onderwerp in een andere taal? Nederlandstalig heeft voorrang.
    if (c.qid && byQid.has(c.qid)) {
      const other = byQid.get(c.qid);
      // Horeca-versie wint (die heeft extra info); verder heeft Nederlandstalig voorrang.
      const better = (c.kind === 'horeca' && other.kind !== 'horeca') || (other.kind !== 'horeca' && c.lang === 'nl' && other.lang !== 'nl');
      if (!better) continue;
      byKey.delete(other.key);
    }
    byKey.set(c.key, c);
    if (c.qid) byQid.set(c.qid, c);
  }
  state.pool = [...byKey.values()];
}

function pickCandidate() {
  let fresh = state.pool.filter((c) => !isSeen(c.key) && !c.failed);
  if (!fresh.length) {
    // Alles gezien: opnieuw beginnen, maar niet met het weetje dat nu op het scherm staat.
    unmarkSeen(state.pool.map((c) => c.key));
    state.pool.forEach((c) => (c.failed = false));
    fresh = state.pool.filter((c) => c.key !== state.current?.key);
    toast('Je hebt alle verhalen hier gezien – we beginnen opnieuw!', 3000);
  }
  // Tussendoor een uitgaanstip: ongeveer 1 op 4, en nooit twee na elkaar.
  const horeca = fresh.filter((c) => c.kind === 'horeca');
  const rest = fresh.filter((c) => c.kind !== 'horeca');
  const wantHoreca = horeca.length && (!rest.length || (state.current?.kind !== 'horeca' && Math.random() < HORECA_SHARE));
  fresh = wantHoreca ? horeca : rest;
  if (!wantHoreca) {
    // Eerst een categorie (natuur, oorlog, gebouwen, personen, …), dan een verhaal daarbinnen.
    const groups = {};
    for (const c of fresh) (groups[categoryOf(c)] ||= []).push(c);
    const cat = pickCategory(groups, state.lastCategory);
    if (cat) fresh = groups[cat];
  }
  // Binnen de categorie uit de beste helft kiezen (gewogen), zodat de kwaliteit hoog blijft maar het verrassend blijft.
  const sorted = [...fresh].sort((a, b) => b.score - a.score);
  const top = sorted.slice(0, Math.max(12, Math.ceil(sorted.length * 0.4)));
  return weightedPick(top);
}

/* ================= Weetje maken ================= */

async function produceWeetje(gen, onStage = () => {}) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (gen !== state.gen) throw Object.assign(new Error('stale'), { kind: 'stale' });
    const cand = pickCandidate();
    if (!cand) break;
    markSeen(cand.key);
    try {
      // Na 3 mislukte pogingen een soepelere drempel, zodat er altijd iets komt als er bronnen zijn.
      const w = await buildWeetje(cand, onStage, { relaxed: attempt >= 3 });
      if (w) return { ...w, category: categoryOf(cand) };
      cand.failed = true;
    } catch (e) {
      cand.failed = true;
      if (e.kind === 'network') throw e;
      console.warn('Vlakbij: kandidaat overgeslagen', cand.title, e);
    }
    onStage('Nog een verhaal proberen…', 'Dat verhaal was niet verrassend genoeg.');
  }
  throw Object.assign(new Error('Geen geschikt weetje gevonden.'), { kind: 'noweetje' });
}

async function buildWeetje(cand, onStage, { relaxed = false } = {}) {
  onStage('Het mooiste verhaal kiezen…', `${cand.title} · ${formatDistance(cand.distKm)}`);
  if (cand.source === 'osm') return buildHoreca(cand, onStage);
  let article;
  try {
    article = await cached(`art:${cand.key}`, DAY, () => wikiArticle(cand.lang, cand.title));
  } catch (e) {
    if (!navigator.onLine) throw Object.assign(e, { kind: 'network' });
    throw e;
  }
  if (!article.text || article.text.length < 200) return null;

  const base = {
    key: cand.key,
    locationName: cand.personPlace ? `${cand.title} · geboren in ${cand.personPlace}` : cand.title,
    distKm: cand.distKm,
    lat: cand.lat,
    lon: cand.lon,
    image: article.image,
    imageName: article.imageName,
    sourceTitle: article.title,
    sourceUrl: article.url,
    lang: cand.lang,
    sourceName: `Wikipedia${cand.lang !== 'nl' ? ` (${cand.lang})` : ''}`,
  };

  if (state.ai) {
    onStage('Het verhaal schrijven…', 'Het weetje wordt gecontroleerd tegen de bron.');
    try {
      const r = await fetchJson(`${API}/api/weetje`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lang: cand.lang,
          title: article.title,
          placeName: state.place?.short,
          distanceKm: cand.distKm,
          personPlace: cand.personPlace || null,
        }),
        timeout: 60000,
      });
      if (!r.usable) return null;
      return { ...base, headline: r.headline, caption: cleanCaption(r.caption), kind: r.kind, quote: r.quote, verified: r.verified, ai: true };
    } catch (e) {
      if (e.status === 503) {
        state.ai = false;
        updatePowered();
      }
      console.warn('Vlakbij: AI niet beschikbaar, terugval op sjabloon', e);
      // val door naar de sjabloontekst
    }
  }

  if (useDirect()) {
    onStage('Het verhaal schrijven…', 'Claude vertaalt en kort in; gecontroleerd tegen de bron.');
    const r = await directWeetje(cand, article);
    if (r && !r.usable) return null;
    if (r) return { ...base, headline: r.headline, caption: cleanCaption(r.caption), kind: r.kind, quote: r.quote, verified: r.verified, ai: true };
  }

  // Zonder AI: alleen gebruiken als er echt een opvallende zin in staat.
  if (bestSentenceScore(article.text) < minSentenceScore({ relaxed }) && !cand.personPlace) return null;
  const sentences = pickFactSentences(article.text);
  if (!sentences.length) return null;
  const t = templateCaption({
    title: article.title,
    placeName: state.place?.short,
    distanceKm: cand.distKm,
    sentences,
    personPlace: cand.personPlace,
  });
  return { ...base, ...t, quote: sentences.join(' '), verified: true, ai: false };
}

// Uitgaanstip uit OpenStreetMap. Met een wikipedia-tag gebruiken we dat artikel als brontekst.
// Beoordeling via de server (Google Places of Claude met webzoeken). Komt los van de tekst binnen,
// zodat de kaart niet hoeft te wachten; per plek 7 dagen in de browser bewaard.
function fetchRating(cand) {
  if (!state.backend || !state.ratings) return Promise.resolve(null);
  const ttl = state.ratings === 'google' ? DAY / 4 : 7 * DAY;
  return cached(`rating:${state.ratings}:${cand.osmType}/${cand.osmId}`, ttl, async () => {
    const r = await fetchJson(`${API}/api/rating`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ osmType: cand.osmType, osmId: cand.osmId, placeName: state.place?.short }),
      timeout: 90000,
    });
    return { rating: cleanRating(r?.rating), provider: r?.provider || null };
  })
    .then((r) => r?.rating || null)
    .catch((e) => {
      console.warn('Vlakbij: geen beoordeling', e);
      return null;
    });
}

async function buildHoreca(cand, onStage) {
  const ratingP = fetchRating(cand);
  const t = cand.tags || {};
  const wp = parseWikipediaTag(t.wikipedia);
  let article = null;
  if (wp) {
    try {
      article = await cached(`art:${wp.lang}:${wp.title}`, DAY, () => wikiArticle(wp.lang, wp.title));
    } catch {
      article = null;
    }
    if (article && article.text.length < 200) article = null;
  }
  const info = {
    type: horecaTypeNl(t),
    cuisine: cuisineNl(t),
    hours: openingHoursNl(t.opening_hours),
    website: /^https?:\/\//.test(t.website || t['contact:website'] || '') ? t.website || t['contact:website'] : '',
    osmUrl: osmUrl(cand.osmType, cand.osmId),
    rating: undefined, // undefined = nog bezig, null = niets gevonden
    ratingProvider: state.ratings,
  };
  // Zodra de beoordeling binnen is: invullen en, als deze kaart in beeld is, bijwerken.
  ratingP.then((r) => {
    info.rating = r;
    if (state.current?.horeca === info) renderRating(document.querySelector('#stage .post'), state.current);
  });
  const base = {
    key: cand.key,
    locationName: cand.title,
    distKm: cand.distKm,
    lat: cand.lat,
    lon: cand.lon,
    image: article?.image || null,
    imageName: article?.imageName || null,
    sourceTitle: article?.title || cand.title,
    sourceUrl: article?.url || info.osmUrl,
    sourceName: article ? 'Wikipedia + OpenStreetMap' : 'OpenStreetMap',
    lang: article?.lang || 'nl',
    horeca: info,
  };

  if (state.ai) {
    onStage('Een uitgaanstip schrijven…', 'Op basis van de gegevens uit de bron.');
    try {
      const payload = article
        ? { lang: article.lang, title: article.title, horeca: true }
        : { source: 'osm', osmType: cand.osmType, osmId: cand.osmId };
      const r = await fetchJson(`${API}/api/weetje`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, placeName: state.place?.short, distanceKm: cand.distKm }),
        timeout: 60000,
      });
      if (!r.usable) return null;
      return { ...base, headline: r.headline, caption: cleanCaption(r.caption), kind: r.kind === 'legende' ? 'legende' : 'horeca', quote: r.quote, verified: r.verified, ai: true };
    } catch (e) {
      if (e.status === 503) {
        state.ai = false;
        updatePowered();
      }
      console.warn('Vlakbij: AI niet beschikbaar, terugval op sjabloon', e);
    }
  }

  if (useDirect()) {
    onStage('Een uitgaanstip schrijven…', 'Claude schrijft op basis van de gegevens uit de bron.');
    const src = article || { title: cand.title, url: info.osmUrl, text: osmFactsText(t), lang: 'osm', osm: true };
    const r = await directWeetje(cand, src, { horeca: true });
    if (r && !r.usable) return null;
    if (r) return { ...base, headline: r.headline, caption: cleanCaption(r.caption), kind: r.kind === 'legende' ? 'legende' : 'horeca', quote: r.quote, verified: r.verified, ai: true };
  }

  // Zonder AI: feitelijke zinnen uit OSM, eventueel aangevuld met de beste zin uit Wikipedia.
  const sentences = osmSentences(t);
  if (article) sentences.push(...pickFactSentences(article.text, 1));
  const tc = templateCaption({ title: cand.title, placeName: state.place?.short, distanceKm: cand.distKm, sentences });
  return {
    ...base,
    ...tc,
    headline: `Uitgaanstip: ${cand.title}`,
    caption: tc.caption.replace(/^.*?\n\n/, `Op zoek naar een bijzondere plek om uit te gaan, vlakbij ${state.place?.short || 'jou'}? 🍽️\n\n`),
    kind: 'horeca',
    quote: article ? '' : osmFactsText(t),
    verified: true,
    ai: false,
  };
}

async function showNext(gen = state.gen) {
  setBusy(true);
  const stage = (t, s) => renderLoading(t, s);
  try {
    let w = null;
    if (state.prefetch) {
      const p = state.prefetch;
      state.prefetch = null;
      w = await Promise.race([p, new Promise((r) => setTimeout(() => r('pending'), 30))]);
      if (w === 'pending') {
        renderLoading('Het volgende verhaal is bijna klaar…', '');
        w = await p;
      }
    }
    if (!w) w = await produceWeetje(gen, stage);
    if (gen !== state.gen) return;
    state.current = w;
    state.lastCategory = w.category;
    renderWeetje(w);
    // Alvast het volgende weetje voorbereiden, zodat "Opnieuw" direct werkt.
    state.prefetch = produceWeetje(gen).catch(() => null);
  } catch (e) {
    if (e.kind === 'stale' || gen !== state.gen) return;
    handleError(e);
  } finally {
    if (gen === state.gen) setBusy(false);
  }
}

/* ================= Weergave ================= */

const KIND_LABEL = { feit: 'Feit', onzeker: 'Onzeker', legende: 'Legende', persoon: 'Persoon', horeca: 'Uitgaan' };

function renderLoading(title, sub = '') {
  el.stage.innerHTML = `
    <section class="loading">
      <div class="radar"><span><svg viewBox="0 0 24 24"><path d="M12 2.5a7 7 0 0 0-7 7c0 5.1 6.1 11.4 6.4 11.7a.8.8 0 0 0 1.2 0c.3-.3 6.4-6.6 6.4-11.7a7 7 0 0 0-7-7Zm0 9.7a2.7 2.7 0 1 1 0-5.4 2.7 2.7 0 0 1 0 5.4Z"/></svg></span></div>
      <p class="loading-text"></p>
      <p class="loading-sub"></p>
      <div class="skeleton"><i></i><i></i><i></i></div>
    </section>`;
  el.stage.querySelector('.loading-text').textContent = title;
  el.stage.querySelector('.loading-sub').textContent = sub;
}

function renderNotice({ emoji, title, text, action }) {
  el.stage.innerHTML = `<section class="notice"><div class="emoji"></div><h2></h2><p></p></section>`;
  const box = el.stage.firstElementChild;
  box.querySelector('.emoji').textContent = emoji;
  box.querySelector('h2').textContent = title;
  box.querySelector('p').textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.className = 'btn-small';
    b.type = 'button';
    b.textContent = action.label;
    b.addEventListener('click', action.run);
    box.appendChild(b);
  }
}

function fullText(w) {
  const r = ratingLine(w.horeca?.rating);
  return `${w.caption}${r ? `\n\n${r}` : ''}\n\nBron: ${w.sourceName || 'Wikipedia'} – ${w.sourceTitle}`;
}

const nlNum = (n, d = 0) => n.toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });

function renderRating(node, w) {
  const box = node?.querySelector('.rating');
  if (!box) return;
  box.replaceChildren();
  box.hidden = true;
  const h = w.horeca;
  if (!h || !h.ratingProvider) return;
  if (h.rating === undefined) {
    const s = document.createElement('span');
    s.className = 'rating-wait';
    s.textContent = 'Beoordeling zoeken…';
    box.append(s);
    box.hidden = false;
    return;
  }
  const r = h.rating;
  if (!r) return;
  if (r.value) {
    const stars = document.createElement('span');
    stars.className = 'stars';
    stars.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('i');
    fill.style.width = `${(r.value / r.scale) * 100}%`;
    stars.append(fill);
    const val = document.createElement('b');
    val.textContent = `${nlNum(r.value, 1)}${r.scale === 10 ? '/10' : ''}`;
    const info = document.createElement(r.url ? 'a' : 'span');
    info.textContent = [r.count ? `${nlNum(r.count)} beoordelingen` : '', `volgens ${r.source}`].filter(Boolean).join(' · ');
    if (r.url) Object.assign(info, { href: r.url, target: '_blank', rel: 'noopener' });
    box.append(stars, val, info);
    box.setAttribute('aria-label', `Beoordeling ${nlNum(r.value, 1)} van ${r.scale}`);
  }
  if (r.michelin) {
    const m = document.createElement(r.michelinUrl ? 'a' : 'span');
    m.className = 'mich';
    m.textContent = `${r.michelin} Michelinster${r.michelin > 1 ? 'ren' : ''}`;
    if (r.michelinUrl) Object.assign(m, { href: r.michelinUrl, target: '_blank', rel: 'noopener' });
    box.append(m);
  }
  box.hidden = false;
  const note = node.querySelector('.horeca-info small');
  if (note) note.textContent = horecaNote(h);
}

function horecaNote(h) {
  if (h.rating?.value || h.rating?.michelin) return 'Gegevens uit OpenStreetMap, beoordeling zoals gevonden. Controleer openingstijden en beoordeling voordat je gaat.';
  return 'Gegevens uit OpenStreetMap. Controleer openingstijden voordat je gaat.';
}

function renderWeetje(w) {
  const node = el.tpl.content.firstElementChild.cloneNode(true);
  node.querySelector('.post-where').textContent = `${w.locationName} · ${formatDistance(w.distKm)}`;
  const badge = node.querySelector('.badge');
  badge.textContent = KIND_LABEL[w.kind] || 'Feit';
  badge.classList.add(w.kind || 'feit');
  if (w.kind === 'legende') badge.title = 'Dit is een legende of volksverhaal, geen bewezen feit.';
  if (w.kind === 'onzeker') badge.title = 'De bron is hier niet zeker over.';

  if (w.image) {
    const fig = node.querySelector('.post-media');
    const img = fig.querySelector('img');
    img.src = w.image;
    img.alt = w.sourceTitle;
    img.addEventListener('error', () => (fig.hidden = true));
    const a = fig.querySelector('a');
    a.href = w.imageName
      ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(w.imageName)}`
      : w.sourceUrl;
    fig.hidden = false;
  }

  node.querySelector('.headline').textContent = w.headline;
  node.querySelector('.caption').textContent = w.caption;

  if (w.horeca) {
    const h = w.horeca;
    const box = node.querySelector('.horeca-info');
    const parts = [
      `🍽️ ${h.type.charAt(0).toUpperCase()}${h.type.slice(1)}${h.cuisine.length ? ` · ${h.cuisine.join(', ')}` : ''}`,
      h.hours ? `🕒 ${h.hours}` : '',
    ].filter(Boolean);
    for (const p of parts) {
      const span = document.createElement('span');
      span.textContent = p;
      box.appendChild(span);
    }
    if (h.website) {
      const a = document.createElement('a');
      a.href = h.website;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = '🔗 Website';
      box.appendChild(a);
    }
    const note = document.createElement('small');
    note.textContent = horecaNote(h);
    box.appendChild(note);
    box.hidden = false;
    renderRating(node, w);
  }

  if (w.quote && w.verified) {
    const proof = node.querySelector('.proof');
    proof.querySelector('blockquote').textContent = `“${w.quote}”`;
    proof.hidden = false;
  }

  node.querySelector('.meta-place').textContent = `📍 ${w.locationName.split(' · ')[0]} · ${formatDistance(w.distKm)} van je af`;
  const map = node.querySelector('.meta-map');
  map.href = `https://www.openstreetmap.org/?mlat=${w.lat}&mlon=${w.lon}#map=16/${w.lat}/${w.lon}`;
  const src = node.querySelector('.meta-source');
  src.href = w.sourceUrl;
  src.textContent = `Bron: ${w.sourceName || 'Wikipedia'}`;

  const copyBtn = node.querySelector('.btn-copy');
  copyBtn.addEventListener('click', () => copyText(fullText(w), copyBtn));

  el.stage.replaceChildren(node);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function copyText(text, btn) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // Terugval voor oudere browsers / niet-https
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
  }
  if (ok) {
    toast('Tekst gekopieerd!');
    const label = btn.querySelector('span');
    btn.classList.add('done');
    label.textContent = 'Gekopieerd ✓';
    setTimeout(() => {
      btn.classList.remove('done');
      label.textContent = 'Kopieer tekst';
    }, 1800);
  } else {
    toast('Kopiëren lukte niet – houd de tekst ingedrukt om hem te selecteren.', 3500);
  }
}

function handleError(e) {
  console.error('Vlakbij:', e);
  if (!navigator.onLine || e.kind === 'network') {
    renderNotice({
      emoji: '📡',
      title: 'Geen verbinding',
      text: 'De bronnen zijn nu niet bereikbaar. Controleer je internetverbinding en probeer het opnieuw.',
      action: { label: 'Opnieuw proberen', run: () => state.center && setCenter(state.center, state.place) },
    });
  } else if (e.kind === 'empty') {
    renderNotice({
      emoji: '🏝️',
      title: 'Hier is het stil…',
      text: `We vonden geen verhalen binnen ${RADIUS_KM} km. Kies een andere plaats om op ontdekkingstocht te gaan.`,
      action: { label: 'Andere plaats', run: () => openSheet() },
    });
  } else {
    renderNotice({
      emoji: '🔎',
      title: 'Even geen weetje gevonden',
      text: 'We hebben een paar verhalen bekeken, maar niets was verrassend of betrouwbaar genoeg. Probeer het nog eens.',
      action: { label: 'Probeer opnieuw', run: () => showNext() },
    });
  }
}

/* ================= Plaats kiezen ================= */

function openSheet(note) {
  el.placeNote.textContent = note || 'Typ een plaatsnaam, wijk of adres.';
  el.placeResults.innerHTML = '';
  if (!el.sheet.open) el.sheet.showModal();
  setTimeout(() => el.placeInput.focus(), 50);
}

el.placeForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const q = el.placeInput.value.trim();
  if (q.length < 2) return;
  el.placeResults.innerHTML = '<li class="sheet-note">Zoeken…</li>';
  try {
    const results = await searchPlaces(q);
    el.placeResults.innerHTML = '';
    if (!results.length) {
      el.placeResults.innerHTML = '<li class="sheet-note">Niets gevonden. Probeer een andere schrijfwijze.</li>';
      return;
    }
    if (results.length === 1) return choosePlace(results[0]);
    for (const r of results) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<strong></strong><small></small>';
      b.querySelector('strong').textContent = r.place.label;
      b.querySelector('small').textContent = r.display;
      b.addEventListener('click', () => choosePlace(r));
      li.appendChild(b);
      el.placeResults.appendChild(li);
    }
  } catch (e) {
    el.placeResults.innerHTML = '';
    const li = document.createElement('li');
    li.className = 'sheet-note';
    li.textContent = `Zoeken lukte niet: ${e.message}`;
    el.placeResults.appendChild(li);
  }
});

function choosePlace(r) {
  el.sheet.close();
  el.placeInput.value = '';
  setCenter({ lat: r.lat, lon: r.lon }, r.place);
}

el.useGps.addEventListener('click', () => {
  el.sheet.close();
  locate();
});
el.closeSheet.addEventListener('click', () => el.sheet.close());
el.sheet.addEventListener('click', (ev) => {
  if (ev.target === el.sheet) el.sheet.close(); // tik op de achtergrond sluit
});

/* ================= Start ================= */

el.again.addEventListener('click', () => {
  if (!state.busy && state.center) showNext();
});
el.refresh.addEventListener('click', () => locate());
el.locButton.addEventListener('click', () => openSheet());
window.addEventListener('online', () => toast('Je bent weer online'));
window.addEventListener('offline', () => toast('Je bent offline', 3000));

(async function init() {
  setupKeySheet();
  await detectBackend();
  locate();
})();
