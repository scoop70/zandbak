// Bouwt server/data/sky-catalog.json uit de d3-celestial data (BSD-3, Olaf Frohn).
// Gebruik: node tools/build-sky-catalog.mjs <map-met-d3-celestial-json> [maxMag]
// Coördinaten in d3-celestial zijn GeoJSON-achtig: [RA in graden (-180..180), Dec in graden].
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
const maxMag = Number(process.argv[3] ?? 5.2);
if (!dir) { console.error('Gebruik: node tools/build-sky-catalog.mjs <dir> [maxMag]'); process.exit(1); }
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const stars = read('stars.6.json');
const names = read('starnames.json');
const lines = read('constellations.lines.json');
const consts = read('constellations.json');

const r = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
const ra = (lon) => r((lon + 360) % 360);

const outStars = [];
for (const f of stars.features) {
  const mag = f.properties.mag;
  if (mag > maxMag) continue;
  const [lon, lat] = f.geometry.coordinates;
  const n = names[f.id];
  const row = [ra(lon), r(lat), r(mag, 2), r(Number(f.properties.bv) || 0.6, 2)];
  if (n && n.name && mag <= 2.6) row.push(n.name);
  outStars.push(row);
}
outStars.sort((a, b) => a[2] - b[2]);

const cname = Object.fromEntries(consts.features.map((f) => [f.id, { name: f.properties.nl || f.properties.name, la: f.properties.la || f.properties.name, pos: f.geometry.coordinates }]));
const outConst = lines.features.map((f) => ({
  id: f.id,
  name: cname[f.id]?.la ?? f.id,
  label: cname[f.id]?.pos ? [ra(cname[f.id].pos[0]), r(cname[f.id].pos[1])] : null,
  lines: f.geometry.coordinates.map((seg) => seg.map(([lon, lat]) => [ra(lon), r(lat)])),
}));

const out = {
  source: 'd3-celestial (c) Olaf Frohn, BSD-3-Clause – https://github.com/ofrohn/d3-celestial',
  epoch: 'J2000',
  format: { stars: '[ra_deg, dec_deg, mag, b-v, name?]', constellations: 'lines: [[ra_deg, dec_deg], ...]' },
  stars: outStars,
  constellations: outConst,
};
const target = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../server/data/sky-catalog.json');
fs.writeFileSync(target, JSON.stringify(out));
console.log(`Sterren: ${outStars.length} (mag <= ${maxMag}), sterrenbeelden: ${outConst.length} -> ${target}`);
