import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWeetjeDirect, looksLikeKey } from '../public/js/claude-direct.js';
import { buildUserContent } from '../public/js/prompt.js';

// Fictieve Spaanse bron.
const ARTICLE = {
  title: 'Cueva de la Mora',
  url: 'https://es.wikipedia.org/wiki/Cueva_de_la_Mora',
  lang: 'es',
  text: 'Según la leyenda, en esta cueva vivía una mora encantada que aparecía en la noche de San Juan peinando sus cabellos con un peine de oro. El lugar pertenece al municipio y se puede visitar a pie desde el pueblo cercano.',
};
const reply = (out, extra = {}) => new Response(JSON.stringify({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }], ...extra }), { status: 200 });

test('looksLikeKey', () => {
  assert.ok(looksLikeKey('sk-ant-api03-abcdefghijklmnopqrstuvwxyz'));
  assert.ok(!looksLikeKey('hallo'));
});

test('buildUserContent: vraagt bij een Spaanse bron om Nederlandse tekst', () => {
  const c = buildUserContent({ article: ARTICLE, placeName: 'Murcia', distanceKm: 3 });
  assert.match(c, /andere taal \(es\).*Nederlands/);
  assert.match(c, /<brontekst bron="https:\/\/es\.wikipedia\.org/);
});

test('makeWeetjeDirect: juiste headers en body, Nederlandse tekst, Spaans citaat gecontroleerd', async () => {
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = { url, headers: opts.headers, body: JSON.parse(opts.body) };
    return reply({
      usable: true,
      headline: 'De betoverde Moorse vrouw',
      fact: 'Volgens een legende woont in de grot een betoverde Moorse vrouw.',
      quote: 'Según la leyenda, en esta cueva vivía una mora encantada que aparecía en la noche de San Juan',
      kind: 'legende',
      caption: 'Vlak bij Murcia ligt een grot met een betoverend verhaal 👻✨\n\nVolgens de legende verschijnt hier in de nacht van San Juan een Moorse vrouw die haar haar kamt met een gouden kam.\n\nKlaar voor Instagram! #murcia',
    });
  };
  const r = await makeWeetjeDirect({ key: 'sk-ant-test', article: ARTICLE, placeName: 'Murcia', distanceKm: 3, fetchImpl });
  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent.headers['x-api-key'], 'sk-ant-test');
  assert.equal(sent.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(sent.body.model, 'claude-opus-5-5');
  assert.equal(sent.body.output_config.format.type, 'json_schema');
  assert.equal(sent.body.fallbacks, 'default');
  assert.equal(r.usable, true);
  assert.equal(r.verified, true);
  assert.equal(r.kind, 'legende');
  assert.doesNotMatch(r.caption, /#murcia|Instagram/); // hashtags en "klaar voor Instagram" eruit
});

test('makeWeetjeDirect: verzonnen citaat → niet bruikbaar', async () => {
  const fetchImpl = async () => reply({ usable: true, headline: 'x', fact: 'x', quote: 'Esta frase no está en la fuente.', kind: 'feit', caption: 'x' });
  const r = await makeWeetjeDirect({ key: 'k', article: ARTICLE, fetchImpl });
  assert.equal(r.usable, false);
  assert.match(r.rejectedReason, /citaat/);
});

test('makeWeetjeDirect: foute sleutel → duidelijke melding met status', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401 });
  await assert.rejects(makeWeetjeDirect({ key: 'k', article: ARTICLE, fetchImpl }), (e) => e.status === 401 && /sleutel klopt niet/.test(e.message));
});
