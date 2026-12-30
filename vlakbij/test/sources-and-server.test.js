import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { wikiGeoCandidates, wikidataPeople, wikiArticle } from '../public/js/wiki.js';
import { setClient } from '../server/ai.js';

// ---------- Nagebootste externe diensten (alle data is fictief) ----------
const CENTER = { lat: 52.5, lon: 5.5 };

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const ARTICLE_TEXT =
  'Testkolk is een plas bij Proefland. Het water ontstond in 1421 tijdens een dijkdoorbraak, waarbij volgens de bronnen een heel gehucht verdween. ' +
  'Bij lage waterstand zijn nog funderingen te zien. Tegenwoordig is de plas een rustplaats voor watervogels.\n\n== Bronnen ==\nBoek X';

function fakeFetch(url) {
  const u = new URL(url);
  if (u.host.endsWith('wikipedia.org') && u.searchParams.get('generator') === 'geosearch') {
    if (!u.searchParams.get('cocontinue')) {
      return jsonResponse({
        continue: { cocontinue: 'x', continue: '||' },
        query: {
          pages: [
            { pageid: 1, title: 'Testkolk', description: 'plas ontstaan door dijkdoorbraak', length: 9000, coordinates: [{ lat: 52.51, lon: 5.51 }], pageprops: { wikibase_item: 'Q1' } },
            { pageid: 2, title: 'Station Proefland', description: 'spoorwegstation', length: 3000, coordinates: [{ lat: 52.5, lon: 5.52 }] },
            { pageid: 3, title: 'Proefland (doorverwijspagina)', pageprops: { disambiguation: '' }, coordinates: [{ lat: 52.5, lon: 5.5 }] },
            { pageid: 4, title: 'Ver weg', coordinates: [{ lat: 53.5, lon: 5.5 }] },
          ],
        },
      });
    }
    return jsonResponse({ query: { pages: [{ pageid: 5, title: 'Galgenveld Proefland', description: 'voormalige gerechtsplaats', length: 4000, coordinates: [{ lat: 52.49, lon: 5.49 }] }] } });
  }
  if (u.host.endsWith('wikipedia.org') && u.searchParams.get('prop')?.includes('extracts')) {
    return jsonResponse({
      query: {
        pages: [{ pageid: 1, title: u.searchParams.get('titles'), extract: ARTICLE_TEXT, fullurl: 'https://nl.wikipedia.org/wiki/Testkolk', thumbnail: { source: 'https://upload.wikimedia.org/x.jpg' }, pageimage: 'x.jpg' }],
      },
    });
  }
  if (u.host === 'query.wikidata.org') {
    return jsonResponse({
      results: {
        bindings: [
          { person: { value: 'http://www.wikidata.org/entity/Q9' }, personLabel: { value: 'Jan Proef' }, placeLabel: { value: 'Proefland' }, loc: { value: 'Point(5.5 52.5)' }, dist: { value: '0.4' }, article: { value: 'https://nl.wikipedia.org/wiki/Jan_Proef' } },
        ],
      },
    });
  }
  if (u.host === 'overpass-api.de') {
    return jsonResponse({ elements: [{ type: 'node', id: 77, lat: 52.5, lon: 5.5, tags: { amenity: 'restaurant', name: 'De Proefmolen', building: 'windmill', 'ref:rce': '12345', start_date: '1850' } }] });
  }
  if (u.host === 'nominatim.openstreetmap.org') {
    return jsonResponse({ name: 'Proefland', address: { village: 'Proefland', country_code: 'nl' } });
  }
  return jsonResponse({ error: 'onbekend' }, 404);
}

test('geosearch: binnen 20 km, zonder doorverwijspagina, met vervolgpagina', async () => {
  const c = await wikiGeoCandidates('nl', CENTER, { fetchImpl: fakeFetch });
  const titles = c.map((x) => x.title).sort();
  assert.deepEqual(titles, ['Galgenveld Proefland', 'Station Proefland', 'Testkolk']);
  const kolk = c.find((x) => x.title === 'Testkolk');
  const station = c.find((x) => x.title === 'Station Proefland');
  assert.ok(kolk.score > station.score);
  assert.ok(kolk.distKm > 1 && kolk.distKm < 2);
});

test('wikidata: personen geboren binnen de straal', async () => {
  const p = await wikidataPeople(CENTER, { fetchImpl: fakeFetch });
  assert.equal(p.length, 1);
  assert.equal(p[0].title, 'Jan Proef');
  assert.equal(p[0].personPlace, 'Proefland');
  assert.equal(p[0].kind, 'persoon');
});

test('artikel: opgeschoond, met afbeelding', async () => {
  const a = await wikiArticle('nl', 'Testkolk', { fetchImpl: fakeFetch });
  assert.match(a.text, /dijkdoorbraak/);
  assert.doesNotMatch(a.text, /Boek X/);
  assert.equal(a.image, 'https://upload.wikimedia.org/x.jpg');
});

// ---------- Server end-to-end met nagebootste Claude ----------
let server;
let base;
let realFetch;
let lastRequest;

before(async () => {
  process.env.VLAKBIJ_AI = 'on';
  realFetch = globalThis.fetch;
  globalThis.fetch = (url, opts) => {
    if (String(url).startsWith(base)) return realFetch(url, opts);
    return fakeFetch(String(url), opts);
  };
  setClient({
    beta: {
      messages: {
        create: async (req) => {
          lastRequest = req;
          const verzonnen = req.messages[0].content.includes('VERZIN');
          const osm = req.messages[0].content.includes('OpenStreetMap');
          return {
            model: req.model,
            stop_reason: 'end_turn',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  usable: true,
                  headline: 'Een gehucht onder water',
                  fact: 'Bij een dijkdoorbraak in 1421 verdween een gehucht.',
                  quote: verzonnen
                    ? 'In 1421 landden hier buitenaardse wezens.'
                    : osm
                    ? 'Bijzonder volgens OpenStreetMap: rijksmonument (monumentnummer 12345); zit in een molen'
                    : 'Het water ontstond in 1421 tijdens een dijkdoorbraak, waarbij volgens de bronnen een heel gehucht verdween.',
                  kind: 'feit',
                  caption: 'Wist je dat hier, vlakbij Proefland… 🌊\n\nTekst.\n\n#vlakbij #proefland #geschiedenis',
                }),
              },
            ],
          };
        },
      },
    },
  });
  ({ server } = await import('../server.js'));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  globalThis.fetch = realFetch;
  server?.close();
});

test('server: health meldt AI aan', async () => {
  const j = await (await realFetch(`${base}/api/health`)).json();
  assert.equal(j.ai, true);
  assert.equal(j.model, 'claude-opus-5-5');
});

test('server: serveert de app en blokkeert pad-ontsnapping', async () => {
  const r = await realFetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /VLAKBIJ/);
  const r2 = await realFetch(`${base}/..%2fserver.js`);
  assert.ok([403, 404].includes(r2.status));
});

test('server: weetje met gecontroleerd citaat', async () => {
  const r = await realFetch(`${base}/api/weetje`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lang: 'nl', title: 'Testkolk', placeName: 'Proefland', distanceKm: 1.3 }),
  });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.usable, true);
  assert.equal(j.verified, true);
  assert.equal(j.source.url, 'https://nl.wikipedia.org/wiki/Testkolk');
  // De server stuurt de zelf opgehaalde brontekst mee, niet iets van de client.
  assert.match(lastRequest.messages[0].content, /dijkdoorbraak/);
  assert.equal(lastRequest.output_config.format.type, 'json_schema');
  assert.equal(lastRequest.fallbacks, 'default');
});

test('server: verzonnen citaat wordt afgekeurd', async () => {
  const r = await realFetch(`${base}/api/weetje`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lang: 'nl', title: 'Testkolk', placeName: 'VERZIN', distanceKm: 1.3 }),
  });
  const j = await r.json();
  assert.equal(j.usable, false);
  assert.equal(j.verified, false);
});

test('server: ongeldige invoer geeft 400', async () => {
  const r = await realFetch(`${base}/api/weetje`, { method: 'POST', body: '{"lang":"<x>"}' });
  assert.equal(r.status, 400);
  const r2 = await realFetch(`${base}/api/geocode/reverse?lat=999&lon=5`);
  assert.equal(r2.status, 400);
});

test('server: reverse geocoding via proxy', async () => {
  const j = await (await realFetch(`${base}/api/geocode/reverse?lat=52.5&lon=5.5`)).json();
  assert.equal(j.address.village, 'Proefland');
});

test('server: uitgaanstip uit OpenStreetMap (server haalt OSM-object zelf op)', async () => {
  const r = await realFetch(`${base}/api/weetje`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'osm', osmType: 'node', osmId: 77, placeName: 'Proefland', distanceKm: 0.4 }),
  });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.usable, true);
  assert.equal(j.verified, true);
  assert.equal(j.kind, 'horeca');
  assert.equal(j.source.url, 'https://www.openstreetmap.org/node/77');
  assert.match(lastRequest.messages[0].content, /Verzin GEEN menu/);
  assert.match(lastRequest.messages[0].content, /Naam: De Proefmolen/);
});

test('server: ongeldig OSM-object geeft 400', async () => {
  const r = await realFetch(`${base}/api/weetje`, { method: 'POST', body: JSON.stringify({ source: 'osm', osmType: 'area', osmId: 1 }) });
  assert.equal(r.status, 400);
});

test('getJson: wacht en probeert opnieuw bij 429, geeft het daarna op', async () => {
  const { getJson } = await import('../public/js/wiki.js');
  let n = 0;
  const flaky = async () => (++n <= 2 ? new Response('druk', { status: 429 }) : jsonResponse({ ok: 1 }));
  const r = await getJson('https://nl.wikipedia.org/w/api.php?x=1', { fetchImpl: flaky, retryDelays: [5, 5] });
  assert.deepEqual([r.ok, n], [1, 3]);
  n = 0;
  const always = async () => (n++, new Response('druk', { status: 429 }));
  await assert.rejects(getJson('https://nl.wikipedia.org/w/api.php?x=2', { fetchImpl: always, retryDelays: [5] }), /HTTP 429/);
  assert.equal(n, 2);
});

test('geosearch: mislukte ringcirkel → resultaat gemarkeerd als "partial" (wordt niet lang bewaard)', async () => {
  let calls = 0;
  const someFail = async (url) => {
    const u = new URL(url);
    if (u.searchParams.get('generator') === 'geosearch' && ++calls === 3) return new Response('druk', { status: 500 });
    return fakeFetch(url);
  };
  const list = await wikiGeoCandidates('nl', CENTER, { fetchImpl: someFail });
  assert.ok(list.length > 0);
  assert.equal(list.partial, true);
  const full = await wikiGeoCandidates('nl', CENTER, { fetchImpl: fakeFetch });
  assert.equal(full.partial, false);
});
