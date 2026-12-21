import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRating, ratingLine } from '../public/js/core.js';
import { nameSimilarity, googleRating, webSearchRating, foundUrls, parseRatingJson } from '../server/ratings.js';
import { setClient } from '../server/ai.js';

// Alle data hieronder is fictief.
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const VENUE = { name: 'De Proefmolen', lat: 52.5, lon: 5.5, city: 'Proefland' };

test('cleanRating: alleen plausibele waarden, cijfer alleen met bron', () => {
  assert.deepEqual(cleanRating({ value: 4.63, scale: 5, count: 1234, source: 'Google', url: 'https://maps.google.com/x' }), {
    value: 4.6, scale: 5, count: 1234, source: 'Google', url: 'https://maps.google.com/x', michelin: null, michelinUrl: '',
  });
  assert.equal(cleanRating({ value: 7, scale: 5, source: 'Google' }), null); // buiten de schaal
  assert.equal(cleanRating({ value: 4.5, scale: 5, source: '' }), null); // geen bron
  assert.equal(cleanRating({ michelin: 4 }), null);
  assert.equal(cleanRating({ michelin: 1, url: 'javascript:alert(1)' }).url, '');
  assert.equal(cleanRating({ value: 8.4, scale: 10, source: 'TheFork' }).scale, 10);
});

test('ratingLine: Nederlandse notatie voor in de deeltekst', () => {
  assert.equal(ratingLine({ value: 4.6, scale: 5, count: 1234, source: 'Google', michelin: null }), '⭐ 4,6 van 5 op Google (1.234 beoordelingen)');
  assert.equal(ratingLine({ value: null, michelin: 2 }), '⭐ 2 Michelinsterren');
  assert.equal(ratingLine(null), '');
});

test('nameSimilarity: OSM- en Google-namen matchen, ook met accenten en "Restaurant"', () => {
  assert.equal(nameSimilarity('De Proefmolen', 'Restaurant De Proefmolen'), 1);
  assert.equal(nameSimilarity('Café ’t Hoekje', 'Cafe t Hoekje'), 1);
  assert.equal(nameSimilarity('De Proefmolen', 'Pizzeria Napoli'), 0);
});

test('googleRating: kiest de zaak op de juiste plek en negeert naamgenoten ver weg', async () => {
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = { url, headers: opts.headers, body: JSON.parse(opts.body) };
    return jsonResponse({
      places: [
        { displayName: { text: 'De Proefmolen' }, rating: 3.1, userRatingCount: 9, googleMapsUri: 'https://maps.google.com/?cid=2', location: { latitude: 52.6, longitude: 5.5 } },
        { displayName: { text: 'Restaurant De Proefmolen' }, rating: 4.6, userRatingCount: 1234, googleMapsUri: 'https://maps.google.com/?cid=1', location: { latitude: 52.5005, longitude: 5.5003 } },
      ],
    });
  };
  const r = await googleRating(VENUE, { fetchImpl, key: 'test' });
  assert.equal(sent.headers['X-Goog-Api-Key'], 'test');
  assert.match(sent.headers['X-Goog-FieldMask'], /places\.rating/);
  assert.equal(sent.body.locationBias.circle.center.latitude, 52.5);
  assert.deepEqual([r.value, r.count, r.source, r.url], [4.6, 1234, 'Google', 'https://maps.google.com/?cid=1']);

  const none = await googleRating(VENUE, { fetchImpl: async () => jsonResponse({ places: [{ displayName: { text: 'Pizzeria Napoli' }, rating: 4.9, location: { latitude: 52.5, longitude: 5.5 } }] }), key: 'x' });
  assert.equal(none, null);
});

test('foundUrls en parseRatingJson', () => {
  const urls = foundUrls([
    { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://www.tripadvisor.nl/Restaurant-x/' }] },
    { type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
    { type: 'text', text: 'x', citations: [{ type: 'web_search_result_location', url: 'https://guide.michelin.com/nl/nl/x' }] },
  ]);
  assert.deepEqual([...urls].sort(), ['guide.michelin.com/nl/nl/x', 'tripadvisor.nl/restaurant-x']);
  assert.equal(parseRatingJson('Gevonden!\n{"rating": 4.5, "michelin_stars": null}').rating, 4.5);
  assert.equal(parseRatingJson('niets'), null);
});

test('webSearchRating: hervat pause_turn en neemt alleen cijfers over van gevonden pagina’s', async () => {
  const calls = [];
  setClient({
    beta: {
      messages: {
        create: async (req) => {
          calls.push(req);
          if (calls.length === 1) {
            return {
              stop_reason: 'pause_turn',
              content: [
                { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'De Proefmolen Proefland' } },
                { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://www.tripadvisor.nl/Restaurant-proefmolen', title: 'x' }] },
              ],
            };
          }
          return {
            stop_reason: 'end_turn',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  rating: 4.5, rating_scale: 5, rating_count: 321, rating_source: 'Tripadvisor', rating_url: 'https://www.tripadvisor.nl/Restaurant-proefmolen',
                  // Michelin-URL zat NIET in de zoekresultaten → moet vervallen.
                  michelin_stars: 1, michelin_url: 'https://guide.michelin.com/nl/nl/verzonnen',
                }),
              },
            ],
          };
        },
      },
    },
  });
  const r = await webSearchRating(VENUE);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].tools[0].type, 'web_search_20260318');
  assert.equal(calls[1].messages.at(-1).role, 'assistant'); // gepauzeerde beurt ongewijzigd teruggestuurd
  assert.deepEqual([r.value, r.count, r.source, r.michelin], [4.5, 321, 'Tripadvisor', null]);
});

test('webSearchRating: verzonnen bron-URL → geen rating', async () => {
  setClient({
    beta: {
      messages: {
        create: async () => ({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: '{"rating": 4.9, "rating_scale": 5, "rating_count": 10, "rating_source": "Google", "rating_url": "https://example.org/nep", "michelin_stars": null, "michelin_url": null}' }],
        }),
      },
    },
  });
  assert.equal(await webSearchRating(VENUE), null);
});

// ---------- Server-route /api/rating (met Google Places, nagebootst) ----------
let server, base;
const realFetch = globalThis.fetch;
before(async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'test';
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    if (u.host === 'overpass-api.de') {
      return jsonResponse({ elements: [{ type: 'node', id: 77, lat: 52.5, lon: 5.5, tags: { amenity: 'restaurant', name: 'De Proefmolen', building: 'windmill', 'ref:rce': '12345', 'addr:city': 'Proefland' } }] });
    }
    if (u.host === 'places.googleapis.com') {
      return jsonResponse({ places: [{ displayName: { text: 'De Proefmolen' }, rating: 4.6, userRatingCount: 1234, googleMapsUri: 'https://maps.google.com/?cid=1', location: { latitude: 52.5001, longitude: 5.5 } }] });
    }
    return realFetch(url, opts);
  };
  ({ server } = await import('../server.js'));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  globalThis.fetch = realFetch;
  delete process.env.GOOGLE_PLACES_API_KEY;
});

test('server: /api/health meldt de rating-bron, /api/rating geeft de Google-beoordeling', async () => {
  const h = await (await realFetch(`${base}/api/health`)).json();
  assert.equal(h.ratings, 'google');
  const r = await realFetch(`${base}/api/rating`, { method: 'POST', body: JSON.stringify({ osmType: 'node', osmId: 77, placeName: 'Proefland' }) });
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual([j.provider, j.rating.value, j.rating.count, j.rating.source], ['google', 4.6, 1234, 'Google']);
  const again = await (await realFetch(`${base}/api/rating`, { method: 'POST', body: JSON.stringify({ osmType: 'node', osmId: 77 }) })).json();
  assert.equal(again.cached, true);
  const bad = await realFetch(`${base}/api/rating`, { method: 'POST', body: JSON.stringify({ osmType: 'area', osmId: 1 }) });
  assert.equal(bad.status, 400);
});
