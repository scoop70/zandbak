// Bouwt client/src/demo/demo-data.json: een kleine subset vliegvelden + banen voor de browserdemo.
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const A = JSON.parse(fs.readFileSync(path.join(here, '../server/data/airports.json'), 'utf8')).airports;
const R = JSON.parse(fs.readFileSync(path.join(here, '../server/data/runways.json'), 'utf8')).runways;
export const PRESETS = [
  { id: 'ams', name: 'Schiphol', lat: 52.33, lon: 4.80, tz: 'Europe/Amsterdam' },
  { id: 'utr', name: 'Utrecht', lat: 52.0907, lon: 5.1214, tz: 'Europe/Amsterdam' },
  { id: 'sfo', name: 'San Francisco', lat: 37.60, lon: -122.35, tz: 'America/Los_Angeles' },
  { id: 'lhr', name: 'Londen', lat: 51.48, lon: -0.40, tz: 'Europe/London' },
  { id: 'fra', name: 'Frankfurt', lat: 50.06, lon: 8.60, tz: 'Europe/Berlin' },
];
const FAR = ['KJFK','EGLL','LFPG','EDDF','LEMD','LIRF','LTFM','OMDB','KDEN','KLAS','PHOG','KSFO','KLAX','RJTT','EKCH','ESSA','LEBL','LPPT','KMFR','EHAM','EIDW','LSZH','LOWW'];
const d = (a, b, c, e) => { const r = Math.PI / 180; const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((e - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
const airports = {}, runways = {};
for (const [icao, row] of Object.entries(A)) {
  const near = PRESETS.some((p) => d(p.lat, p.lon, row[3], row[4]) < 160);
  if (near || FAR.includes(icao)) airports[icao] = row;
  if (near && R[icao]) runways[icao] = R[icao];
}
fs.writeFileSync(path.join(here, '../client/src/demo/demo-data.json'), JSON.stringify({ presets: PRESETS, airports, runways }));
console.log(Object.keys(airports).length, 'vliegvelden,', Object.keys(runways).length, 'met banen');
