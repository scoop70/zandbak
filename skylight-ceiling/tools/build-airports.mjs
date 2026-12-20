// Bouwt server/data/airports.json uit OurAirports airports.csv (Public Domain).
// Bevat large/medium airports met lijndiensten + IATA- of ICAO-code, incl. tijdzone.
// Gebruik: node tools/build-airports.mjs <pad/naar/airports.csv>
import fs from 'node:fs';
import path from 'node:path';
import tzlookup from '@photostructure/tz-lookup';

const file = process.argv[2];
if (!file) { console.error('Gebruik: node tools/build-airports.mjs <airports.csv>'); process.exit(1); }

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
const out = {};
let n = 0;
for (const l of lines.slice(1)) {
  const c = parseCsvLine(l);
  const type = c[ix.type];
  if (!['large_airport', 'medium_airport'].includes(type)) continue;
  if (c[ix.scheduled_service] !== 'yes') continue;
  const icao = c[ix.icao_code] || c[ix.gps_code] || c[ix.ident];
  const iata = c[ix.iata_code];
  if (!icao || icao.length !== 4) continue;
  const lat = +c[ix.latitude_deg], lon = +c[ix.longitude_deg];
  let tz = null; try { tz = tzlookup(lat, lon); } catch { /* oceaan */ }
  out[icao] = [iata || '', c[ix.name], c[ix.municipality] || '', Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4, +c[ix.elevation_ft] || 0, c[ix.iso_country], tz];
  n++;
}
const target = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../server/data/airports.json');
fs.writeFileSync(target, JSON.stringify({ source: 'OurAirports (Public Domain) – https://ourairports.com/data/', format: 'ICAO: [iata, naam, plaats, lat, lon, elev_ft, land, tijdzone]', airports: out }));
console.log(`${n} vliegvelden -> ${target}`);
