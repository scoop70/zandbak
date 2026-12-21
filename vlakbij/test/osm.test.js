import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreHoreca,
  osmSentences,
  osmFactsText,
  osmHorecaCandidates,
  openingHoursNl,
  overpassAroundQuery,
  parseWikipediaTag,
  HORECA_MIN_SCORE,
} from '../public/js/osm.js';

// Fictieve testdata.
const MOLEN = { amenity: 'restaurant', name: 'De Proefmolen', building: 'windmill', 'ref:rce': '12345', start_date: '1850', cuisine: 'french;regional', opening_hours: 'Tu-Su 12:00-22:00; Mo off' };
const KETEN = { amenity: 'restaurant', name: 'Burgerketen', brand: 'Burgerketen', 'brand:wikidata': 'Q1' };
const GEWOON = { amenity: 'cafe', name: 'Café Centraal' };
const BROUWERIJ = { craft: 'brewery', name: 'Brouwerij Het Testvat', microbrewery: 'yes' };

test('scoring: molen-restaurant hoog, keten uitgesloten, gewoon café onder de drempel', () => {
  assert.ok(scoreHoreca(MOLEN).score >= 8);
  assert.equal(scoreHoreca(KETEN).score < 0, true);
  assert.ok(scoreHoreca(GEWOON).score < HORECA_MIN_SCORE);
  assert.ok(scoreHoreca(BROUWERIJ).score >= HORECA_MIN_SCORE);
});

test('feitzinnen komen alleen uit de tags', () => {
  const s = osmSentences(MOLEN).join(' ');
  assert.match(s, /De Proefmolen is een restaurant in een molen \(keuken: Frans, regionaal\)\./);
  assert.match(s, /rijksmonument \(monumentnummer 12345\)/);
  assert.match(s, /startjaar staat in OpenStreetMap 1850/);
  const f = osmFactsText(MOLEN);
  assert.match(f, /Openingstijden: di-zo 12:00-22:00; ma gesloten/);
  assert.doesNotMatch(f, /beoordeling|ster/i);
});

test('openingstijden leesbaar in het Nederlands', () => {
  assert.equal(openingHoursNl('Mo-Fr 09:00-17:00; PH off'), 'ma-vr 09:00-17:00; feestdagen gesloten');
  assert.equal(openingHoursNl('24/7'), 'dag en nacht open');
});

test('overpass-query: straal 10 km, ketens eruit', () => {
  const q = overpassAroundQuery({ lat: 52.5, lon: 5.5 });
  assert.match(q, /around:10000,52\.50000,5\.50000/);
  assert.match(q, /\[!"brand"\]/);
});

test('kandidaten: alleen bijzondere plekken binnen 10 km', async () => {
  const fake = async (url) => {
    assert.match(decodeURIComponent(url), /overpass-api\.de\/api\/interpreter\?data=/);
    return new Response(
      JSON.stringify({
        elements: [
          { type: 'node', id: 1, lat: 52.51, lon: 5.5, tags: MOLEN },
          { type: 'way', id: 2, center: { lat: 52.49, lon: 5.51 }, tags: BROUWERIJ },
          { type: 'node', id: 3, lat: 52.5, lon: 5.5, tags: GEWOON },
          { type: 'node', id: 4, lat: 52.5, lon: 5.5, tags: KETEN },
          { type: 'node', id: 5, lat: 53.5, lon: 5.5, tags: { ...MOLEN, name: 'Te ver weg' } },
        ],
      })
    );
  };
  const c = await osmHorecaCandidates({ lat: 52.5, lon: 5.5 }, { fetchImpl: fake });
  assert.deepEqual(c.map((x) => x.title).sort(), ['Brouwerij Het Testvat', 'De Proefmolen']);
  const molen = c.find((x) => x.title === 'De Proefmolen');
  assert.equal(molen.kind, 'horeca');
  assert.equal(molen.key, 'osm:node/1');
  assert.ok(Math.abs(molen.distKm - 1.11) < 0.05);
});

test('wikipedia-tag ontleden', () => {
  assert.deepEqual(parseWikipediaTag('nl:De Proefmolen'), { lang: 'nl', title: 'De Proefmolen' });
  assert.equal(parseWikipediaTag('rommel'), null);
});
