// Vlakbij – kleine Node-server zonder framework.
//  • serveert de webapp uit ./public
//  • /api/geocode/*  → Nominatim (OpenStreetMap), met cache en max. 1 verzoek/s
//  • /api/weetje     → haalt Wikipedia-artikel of OSM-object zelf op en laat Claude het weetje + de tekst maken
//  • /api/rating     → beoordeling + Michelinsterren van een uitgaanstip (Google Places of Claude met webzoeken)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wikiArticle } from './public/js/wiki.js';
import { osmElement, osmFactsText, scoreHoreca, HORECA_MIN_SCORE } from './public/js/osm.js';
import { makeWeetje, aiConfigured, AiError, MODEL } from './server/ai.js';
import { TtlCache, RateLimiter, Throttle } from './server/util.js';
import { findRating, ratingProvider } from './server/ratings.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');
const PORT = Number(process.env.PORT || 8080);
const UA = process.env.VLAKBIJ_USER_AGENT || 'Vlakbij/1.0 (lokale-weetjes webapp)';

const geoCache = new TtlCache(2000, 7 * 24 * 3600e3);
const articleCache = new TtlCache(1000, 24 * 3600e3);
const weetjeCache = new TtlCache(1000, 7 * 24 * 3600e3);
const nominatimThrottle = new Throttle(1100);
const overpassThrottle = new Throttle(1000);
const aiLimiter = new RateLimiter(20, 60e3); // 20 weetjes per minuut per IP
const geoLimiter = new RateLimiter(30, 60e3);
const ratingLimiter = new RateLimiter(10, 60e3);
const elementCache = new TtlCache(1000, 24 * 3600e3);
// Google-gegevens kort bewaren (voorwaarden Google Maps Platform); eigen webzoekresultaten een week.
const ratingCache = new TtlCache(1000, 7 * 24 * 3600e3);
const RATING_TTL = { google: 6 * 3600e3, websearch: 7 * 24 * 3600e3 };

async function getOsmElement(osmType, osmId) {
  const key = `${osmType}/${osmId}`;
  let el = elementCache.get(key);
  if (!el) {
    await overpassThrottle.wait();
    el = await osmElement(osmType, osmId, { headers: { 'User-Agent': UA } });
    elementCache.set(key, el);
  }
  return el;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body, extra = {}) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
}

async function readBody(req, limit = 4096) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Verzoek te groot'), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('Ongeldige JSON'), { status: 400 });
  }
}

async function nominatim(pathname, params) {
  const u = new URL(`https://nominatim.openstreetmap.org/${pathname}`);
  for (const [k, v] of Object.entries({ format: 'jsonv2', 'accept-language': 'nl', addressdetails: 1, ...params })) {
    u.searchParams.set(k, String(v));
  }
  const key = u.toString();
  const hit = geoCache.get(key);
  if (hit) return hit;
  await nominatimThrottle.wait();
  const r = await fetch(key, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error(`Nominatim gaf HTTP ${r.status}`), { status: 502 });
  const data = await r.json();
  geoCache.set(key, data);
  return data;
}

async function handleApi(req, res, url) {
  const ip = clientIp(req);

  if (url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, ai: aiConfigured(), model: aiConfigured() ? MODEL : null, ratings: ratingProvider() });
  }

  if (url.pathname === '/api/geocode/reverse') {
    if (!geoLimiter.allow(ip)) return sendJson(res, 429, { error: 'Even rustig aan – probeer het zo opnieuw.' });
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return sendJson(res, 400, { error: 'Ongeldige coördinaten' });
    }
    // Afronden op ~100 m: beter voor de cache én voor privacy.
    const data = await nominatim('reverse', { lat: lat.toFixed(3), lon: lon.toFixed(3), zoom: 14 });
    return sendJson(res, 200, data);
  }

  if (url.pathname === '/api/geocode/search') {
    if (!geoLimiter.allow(ip)) return sendJson(res, 429, { error: 'Even rustig aan – probeer het zo opnieuw.' });
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (q.length < 2) return sendJson(res, 400, { error: 'Vul een plaatsnaam in' });
    const data = await nominatim('search', { q, limit: 5 });
    return sendJson(res, 200, data);
  }

  if (url.pathname === '/api/weetje' && req.method === 'POST') {
    if (!aiConfigured()) return sendJson(res, 503, { error: 'AI is niet geconfigureerd op de server.' });
    if (!aiLimiter.allow(ip)) return sendJson(res, 429, { error: 'Je vraagt wel héél veel weetjes. Probeer het over een minuut opnieuw.' });
    const body = await readBody(req);
    const placeName = String(body.placeName || '').replace(/[<>\n]/g, ' ').slice(0, 100);
    const personPlace = body.personPlace ? String(body.personPlace).replace(/[<>\n]/g, ' ').slice(0, 80) : null;
    const distanceKm = Number.isFinite(Number(body.distanceKm)) ? Number(body.distanceKm) : null;
    const horeca = body.horeca === true;

    let article;
    let cacheKey;
    if (body.source === 'osm') {
      // Horeca zonder Wikipedia-artikel: de server haalt het OSM-object zelf op bij Overpass.
      const osmType = String(body.osmType || '');
      const osmId = Number(body.osmId);
      if (!['node', 'way', 'relation'].includes(osmType) || !Number.isSafeInteger(osmId) || osmId <= 0) {
        return sendJson(res, 400, { error: 'osmType en osmId zijn verplicht' });
      }
      cacheKey = `osm:${osmType}/${osmId}|${placeName}`;
      const hit = weetjeCache.get(cacheKey);
      if (hit && !body.fresh) return sendJson(res, 200, { ...hit, cached: true });
      article = articleCache.get(`osm:${osmType}/${osmId}`);
      if (!article) {
        const el = await getOsmElement(osmType, osmId);
        if (scoreHoreca(el.tags).score < HORECA_MIN_SCORE) return sendJson(res, 200, { usable: false, rejectedReason: 'geen bijzondere horecaplek' });
        article = { title: el.tags.name, url: el.url, text: osmFactsText(el.tags), lang: 'osm', osm: true };
        articleCache.set(`osm:${osmType}/${osmId}`, article);
      }
    } else {
      const lang = String(body.lang || 'nl');
      const title = String(body.title || '').slice(0, 250);
      if (!/^[a-z]{2,3}$/.test(lang) || !title) return sendJson(res, 400, { error: 'lang en title zijn verplicht' });
      cacheKey = `${lang}:${title}|${placeName}|${horeca ? 'h' : ''}`;
      const hit = weetjeCache.get(cacheKey);
      if (hit && !body.fresh) return sendJson(res, 200, { ...hit, cached: true });
      // De server haalt de brontekst zelf op: zo kan niemand willekeurige tekst door het AI-model laten verwerken.
      article = articleCache.get(`${lang}:${title}`);
      if (!article) {
        article = await wikiArticle(lang, title, { headers: { 'User-Agent': UA } });
        articleCache.set(`${lang}:${title}`, article);
      }
      if (article.text.length < 200) return sendJson(res, 200, { usable: false, rejectedReason: 'artikel te kort' });
    }

    const result = await makeWeetje({ article, placeName, distanceKm, personPlace, horeca: horeca || Boolean(article.osm) });
    const payload = { ...result, source: { title: article.title, url: article.url, lang: article.lang } };
    if (payload.usable) weetjeCache.set(cacheKey, payload);
    return sendJson(res, 200, payload);
  }

  if (url.pathname === '/api/rating' && req.method === 'POST') {
    const provider = ratingProvider();
    if (!provider) return sendJson(res, 200, { rating: null, provider: null });
    const body = await readBody(req);
    const osmType = String(body.osmType || '');
    const osmId = Number(body.osmId);
    if (!['node', 'way', 'relation'].includes(osmType) || !Number.isSafeInteger(osmId) || osmId <= 0) {
      return sendJson(res, 400, { error: 'osmType en osmId zijn verplicht' });
    }
    const key = `${provider}:${osmType}/${osmId}`;
    const hit = ratingCache.get(key);
    if (hit && Date.now() - hit.at < RATING_TTL[provider]) return sendJson(res, 200, { ...hit.data, cached: true });
    if (!ratingLimiter.allow(ip)) return sendJson(res, 429, { error: 'Even rustig aan – probeer het zo opnieuw.' });
    // Naam en ligging komen uit OpenStreetMap zelf, niet van de client.
    const el = await getOsmElement(osmType, osmId);
    if (scoreHoreca(el.tags).score < HORECA_MIN_SCORE) return sendJson(res, 200, { rating: null, provider });
    const t = el.tags;
    const data = await findRating({
      name: t.name,
      lat: el.lat,
      lon: el.lon,
      street: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' '),
      city: t['addr:city'] || t['addr:place'] || '',
      placeName: String(body.placeName || '').replace(/[<>\n]/g, ' ').slice(0, 100),
      website: t.website || t['contact:website'] || '',
    });
    ratingCache.set(key, { at: Date.now(), data });
    return sendJson(res, 200, data);
  }

  return sendJson(res, 404, { error: 'Onbekend API-pad' });
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error('geen bestand');
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Niet gevonden');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    const status = err instanceof AiError ? err.status : err.status || 500;
    console.error(`[${new Date().toISOString()}] ${req.method} ${url.pathname}:`, err.message);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Er ging iets mis' });
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => {
    console.log(`Vlakbij draait op http://localhost:${PORT}  (AI: ${aiConfigured() ? MODEL : 'uit – sjabloonteksten'})`);
  });
}

export { server };
