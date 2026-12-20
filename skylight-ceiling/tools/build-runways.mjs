// Bouwt server/data/runways.json uit OurAirports runways.csv (Public Domain)
// voor de vliegvelden die in airports.json staan. Gebruik: node tools/build-runways.mjs <runways.csv>
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const airports = JSON.parse(fs.readFileSync(path.join(here, '../server/data/airports.json'), 'utf8')).airports;
const file = process.argv[2];
function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
const head = parseCsvLine(lines[0]);
const ix = Object.fromEntries(head.map((h, i) => [h, i]));
const out = {}; let n = 0;
const r = (x) => Math.round(x * 1e5) / 1e5;
for (const l of lines.slice(1)) {
  const c = parseCsvLine(l);
  const icao = c[ix.airport_ident];
  if (!airports[icao] || c[ix.closed] === '1') continue;
  const a = [+c[ix.le_latitude_deg], +c[ix.le_longitude_deg], +c[ix.he_latitude_deg], +c[ix.he_longitude_deg]];
  if (a.some((v) => !v)) continue;
  (out[icao] ??= []).push([...a.map(r), +c[ix.width_ft] || 150, `${c[ix.le_ident]}/${c[ix.he_ident]}`]);
  n++;
}
fs.writeFileSync(path.join(here, '../server/data/runways.json'), JSON.stringify({ source: 'OurAirports (Public Domain)', format: 'ICAO: [[le_lat, le_lon, he_lat, he_lon, width_ft, ident]]', runways: out }));
console.log(`${n} banen`);
