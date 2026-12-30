import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineKm,
  formatDistance,
  scoreCandidate,
  weightedPick,
  cleanWikiExtract,
  splitSentences,
  pickFactSentences,
  templateCaption,
  quoteInSource,
  hashtagify,
  wordCount,
  cleanCaption,
} from '../public/js/core.js';

// Let op: alle teksten hieronder zijn verzonnen testdata over het fictieve "Testdorp".
const ARTICLE = `Testdorp is een dorp in de fictieve gemeente Proefland. Het dorp telt 1200 inwoners.

== Geschiedenis ==
In 1653 werd bij Testdorp een walvis aangespoeld, wat honderden nieuwsgierigen trok. Het skelet hing daarna jarenlang in de kerk.

=== Middeleeuwen ===
Over de middeleeuwen is weinig bekend.

== Sagen ==
Volgens de legende spookt er bij de oude brug een witte dame.

== Externe link ==
Website van de gemeente`;

test('haversine: Lelystad → Almere ± 24 km', () => {
  const d = haversineKm({ lat: 52.5185, lon: 5.4714 }, { lat: 52.3508, lon: 5.2647 });
  assert.ok(d > 22 && d < 25, `afstand ${d}`);
});

test('afstand netjes geformatteerd', () => {
  assert.equal(formatDistance(0.234), '230 m');
  assert.equal(formatDistance(3.26), '3,3 km');
});

test('scoren: verrassende onderwerpen boven saaie', () => {
  const wreck = scoreCandidate({ title: 'Scheepswrak bij Testdorp', description: 'wrak', length: 6000, distKm: 3 });
  const station = scoreCandidate({ title: 'Station Testdorp', description: 'spoorwegstation in Nederland', length: 6000, distKm: 3 });
  const list = scoreCandidate({ title: 'Lijst van rijksmonumenten in Testdorp', length: 50000, distKm: 1 });
  assert.ok(wreck > station, `${wreck} > ${station}`);
  assert.ok(station > list);
});

test('gewogen keuze geeft altijd een item terug en is deterministisch met vaste rng', () => {
  const items = [{ score: 0 }, { score: 5 }, { score: -3 }];
  assert.equal(weightedPick(items, () => 0.99), items[2]);
  assert.equal(weightedPick(items, () => 0.5), items[1]);
  assert.equal(weightedPick([]), null);
});

test('wiki-extract: bronnen/externe links weg, subsecties blijven', () => {
  const clean = cleanWikiExtract(ARTICLE);
  assert.match(clean, /## Geschiedenis/);
  assert.match(clean, /## Middeleeuwen/);
  assert.doesNotMatch(clean, /Externe link|Website van de gemeente/);
});

test('zinnen splitsen respecteert jaartallen en hoofdletters', () => {
  const s = splitSentences('In 1653 gebeurde iets. Daarna niets meer! Klaar?');
  assert.deepEqual(s, ['In 1653 gebeurde iets.', 'Daarna niets meer!', 'Klaar?']);
});

test('beste feitzin is een opvallende zin, niet het inwonertal', () => {
  const s = pickFactSentences(cleanWikiExtract(ARTICLE));
  assert.ok(/walvis|witte dame/.test(s[0]), s.join(' | '));
  assert.ok(!s.join(' ').includes('inwoners'));
});

test('sjabloontekst: plaatsnaam, bronzin, max 5 hashtags, legende gemarkeerd', () => {
  const t = templateCaption(
    {
      title: 'Oude brug (Testdorp)',
      placeName: 'Testdorp',
      distanceKm: 2.4,
      sentences: ['Volgens de legende spookt er bij de oude brug een witte dame.'],
    },
    () => 0
  );
  assert.equal(t.kind, 'legende');
  assert.match(t.caption, /Testdorp/);
  assert.match(t.caption, /witte dame/);
  assert.equal(t.caption.match(/#\S+/g), null, 'geen hashtags');
  assert.ok(!/\?\s*\S{0,3}$/.test(t.caption.trim()), 'geen afsluitende vraag');
  assert.ok(wordCount(t.caption) <= 110);
});

test('citaatcontrole: echt citaat ja, verzonnen citaat nee', () => {
  const src = cleanWikiExtract(ARTICLE);
  assert.equal(quoteInSource('In 1653 werd bij Testdorp een walvis aangespoeld, wat honderden nieuwsgierigen trok.', src), true);
  assert.equal(quoteInSource('“In 1653 werd bij Testdorp een walvis aangespoeld”', src), true);
  assert.equal(quoteInSource('In 1712 landde er een luchtballon op het kerkplein van Testdorp.', src), false);
  assert.equal(quoteInSource('kort', src), false);
});

test('hashtags zonder accenten of spaties', () => {
  assert.equal(hashtagify("'s-Hertogenbosch"), '#sHertogenbosch');
  assert.equal(hashtagify('Zuid-Scharwoude'), '#zuidScharwoude');
});

test('opschonen: hashtags, slotvraag en Instagram-opmerking verdwijnen', () => {
  const raw = 'Wist je dat hier vlakbij Testdorp een walvis aanspoelde? 🐋\n\nIn 1653 trok dat honderden kijkers.\n\nWist jij dit al? 👇\n\n#vlakbij #testdorp #wistjedat\n\n📲 Klaar om te delen op Instagram!';
  assert.equal(cleanCaption(raw), 'Wist je dat hier vlakbij Testdorp een walvis aanspoelde? 🐋\n\nIn 1653 trok dat honderden kijkers.');
  // Een vraag middenin blijft staan, net als de eerste alinea.
  assert.equal(cleanCaption('Wie had dat gedacht?'), 'Wie had dat gedacht?');
});

test('coverCenters: 7 zoekcirkels van 10 km dekken de hele 20 km-cirkel', async () => {
  const { coverCenters, destination, haversineKm, RADIUS_KM } = await import('../public/js/core.js');
  assert.equal(RADIUS_KM, 20);
  const c = { lat: 52.37, lon: 4.89 };
  const circles = coverCenters(c);
  assert.equal(circles.length, 7);
  let worst = 0;
  for (let km = 0; km <= 20; km += 0.5) {
    for (let b = 0; b < 360; b += 2) {
      const p = destination(c, km, b);
      worst = Math.max(worst, Math.min(...circles.map((x) => haversineKm(p, x))));
    }
  }
  assert.ok(worst <= 10.01, `slechtst gedekte punt ligt ${worst.toFixed(3)} km van een zoekcirkel`);
  assert.equal(coverCenters(c, 8, 10).length, 1);
});

test('categorieën: personen staan uit, ook al zijn het er honderden', async () => {
  const { categoryOf, pickCategory } = await import('../public/js/core.js');
  assert.equal(categoryOf({ kind: 'persoon', title: 'Jan' }), 'persoon');
  assert.equal(categoryOf({ title: 'Galgenveld', description: 'voormalige gerechtsplaats' }), 'ramp');
  assert.equal(categoryOf({ title: 'Fort bij Proefland', description: '' }), 'oorlog');
  assert.equal(categoryOf({ title: 'De Groene Plas', description: 'natuurgebied' }), 'natuur');
  assert.equal(categoryOf({ title: 'Iets', description: '' }), 'overig');

  // 800 personen tegenover 10 verhalen per andere categorie.
  const groups = { persoon: Array(800).fill(1) };
  for (const k of ['legende', 'ramp', 'oorlog', 'oudheid', 'natuur', 'bouw', 'plaats', 'overig']) groups[k] = Array(10).fill(1);
  let seed = 7;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const n = 10000;
  const count = {};
  let prev = null;
  for (let i = 0; i < n; i++) {
    prev = pickCategory(groups, prev, rng);
    count[prev] = (count[prev] || 0) + 1;
  }
  const share = (k) => count[k] / n;
  assert.equal(count.persoon, undefined, 'personen staan uit');
  for (const k of ['natuur', 'bouw', 'oorlog']) assert.ok(share(k) > 0.09, `${k} ${(share(k) * 100).toFixed(1)}%`);
  console.log('verdeling:', Object.entries(count).map(([k, v]) => `${k} ${((v / n) * 100).toFixed(0)}%`).join(', '));
});

test('isPersonArticle: herkent artikelen over mensen aan de Wikidata-beschrijving', async () => {
  const { isPersonArticle } = await import('../public/js/core.js');
  assert.ok(isPersonArticle({ description: 'Nederlands kunstschilder (1850-1920)' }));
  assert.ok(isPersonArticle({ description: 'Duits politicus' }));
  assert.ok(isPersonArticle({ description: 'voetballer' }));
  assert.ok(isPersonArticle({ kind: 'persoon', description: '' }));
  assert.ok(!isPersonArticle({ description: 'molen in Proefland' }));
  assert.ok(!isPersonArticle({ description: 'Nederlands dorp' }));
  assert.ok(!isPersonArticle({ description: 'Nederlands museum' }));
  assert.ok(isPersonArticle({ description: 'Nederlandse zangeres (1960)' }));
  assert.ok(!isPersonArticle({ description: 'rijksmonument in Lelystad' }));
  assert.ok(!isPersonArticle({ description: 'plas ontstaan door dijkdoorbraak' }));
});

test('zonder AI ook bruikbaar in het buitenland: Spaanse en Engelse zinnen herkend', async () => {
  const { bestSentenceScore, minSentenceScore, categoryOf, isPersonArticle } = await import('../public/js/core.js');
  const es = 'El castillo de Monteagudo es una de las fortalezas más antiguas de la región. Según la leyenda, en la cueva vivía una mora encantada que aparecía en la noche de San Juan.';
  const en = 'The oldest surviving water wheel in the region was built here in 1450.';
  assert.ok(bestSentenceScore(es) >= minSentenceScore());
  assert.ok(bestSentenceScore(en) >= minSentenceScore());
  assert.ok(bestSentenceScore('La población tiene 2.345 habitantes.') < minSentenceScore({ relaxed: true }));
  assert.ok(bestSentenceScore('La iglesia fue construida en 1750 por el arquitecto local.') >= minSentenceScore({ relaxed: true }));
  assert.notEqual(categoryOf({ title: 'Castillo de Monteagudo', description: 'castillo en Murcia' }), 'overig');
  assert.notEqual(categoryOf({ title: 'Parque regional El Valle', description: 'espacio natural protegido' }), 'overig');
  assert.ok(isPersonArticle({ description: 'pintor español' }));
  assert.ok(!isPersonArticle({ description: 'pedanía de Murcia' }));
});
