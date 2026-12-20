import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, bearingDeg, lookAngles, destinationPoint, routeIsPlausible } from '../src/shared/geo.js';
import { equToHor, gmstDeg, lstDeg } from '../src/shared/sky.js';
import { parseAircraftJson } from '../src/sources/readsb.js';
import { SbsSource } from '../src/sources/sbs.js';
import { mergeKnown, sanitize, DEFAULT_CONFIG } from '../src/config.js';

const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b} (±${tol})`);

test('haversine: Schiphol – SFO ≈ 8 790 km', () => {
  near(distanceKm(52.3086, 4.7639, 37.6198, -122.3748), 8795, 15);
});

test('koers en bestemmingspunt zijn consistent', () => {
  const [lat, lon] = destinationPoint(52, 5, 63, 120);
  near(distanceKm(52, 5, lat, lon), 120, 0.01);
  near(bearingDeg(52, 5, lat, lon), 63, 0.01);
});

test('lookAngles: toestel recht boven de waarnemer op 10 km staat in het zenit', () => {
  const la = lookAngles(52, 5, 0, 52, 5, 10000);
  near(la.elDeg, 90, 0.01);
  near(la.slantKm, 10, 0.01);
});

test('lookAngles: aardkromming – 300 km ver op 0 m ligt onder de horizon', () => {
  const la = lookAngles(52, 5, 0, 52, 9.4, 0);
  assert.ok(la.elDeg < -1, `elevatie ${la.elDeg}`);
  near(la.azDeg, 88.3, 1.5);
});

test('sterrentijd en Vega boven Utrecht', () => {
  // GMST op J2000.0 = 280.46°
  near(gmstDeg(Date.UTC(2000, 0, 1, 12)), 280.46, 0.01);
  // Vega (RA 279.23°, Dec +38.78°) culmineert als LST = RA -> hoogte = 90 - |lat - dec|
  const [az, alt] = equToHor(279.23, 38.78, 52.09, 279.23);
  near(alt, 90 - (52.09 - 38.78), 0.01);
  near(az, 180, 0.01);
  assert.ok(lstDeg(Date.now(), 5.12) >= 0);
});

test('readsb aircraft.json wordt geparsed (incl. ground en emergency)', () => {
  const r = parseAircraftJson({ now: 1, messages: 1234, aircraft: [
    { hex: '484506', flight: 'KLM1234 ', alt_baro: 3500, gs: 210.4, track: 271.2, lat: 52.3, lon: 4.7, seen: 0.1, seen_pos: 0.4, category: 'A3', squawk: '7700', t: 'B738', r: 'PH-BXA' },
    { hex: '4840d6', alt_baro: 'ground', lat: 52.31, lon: 4.76, seen_pos: 1 },
    { hex: 'abc123', seen: 3 },
  ] });
  assert.ok(r);
  assert.equal(r.messages, 1234);
  assert.equal(r.aircraft[0].callsign, 'KLM1234');
  assert.equal(r.aircraft[0].emergency, true);
  assert.equal(r.aircraft[0].typeCode, 'B738');
  assert.equal(r.aircraft[1].onGround, true);
  assert.equal(r.aircraft[2].lat, null);
});

test('legacy dump1090 data.json (array) wordt geparsed', () => {
  const r = parseAircraftJson([{ hex: '3c6444', flight: 'DLH9U', lat: 52.1, lon: 5.2, altitude: 36000, track: 120, speed: 450, seen: 1 }]);
  assert.equal(r?.aircraft[0].altFt, 36000);
  assert.equal(r?.aircraft[0].gsKt, 450);
  assert.equal(r?.aircraft[0].seenPosS, 1);
});

test('SBS-berichten (BaseStation) worden samengevoegd per toestel', () => {
  const s = new SbsSource('127.0.0.1', 30003, 60);
  s.handleLine('MSG,1,1,1,4CA7B5,1,2026/12/20,10:00:00.000,2026/12/20,10:00:00.000,RYR12AB ,,,,,,,,,,,');
  s.handleLine('MSG,3,1,1,4CA7B5,1,2026/12/20,10:00:01.000,2026/12/20,10:00:01.000,,37000,,,52.01,5.02,,,0,0,0,0');
  s.handleLine('MSG,4,1,1,4CA7B5,1,2026/12/20,10:00:01.000,2026/12/20,10:00:01.000,,,445,93.5,,,64,,,,,0');
  const [a] = s.snapshot();
  assert.equal(a.hex, '4ca7b5');
  assert.equal(a.callsign, 'RYR12AB');
  assert.equal(a.altFt, 37000);
  assert.equal(a.gsKt, 445);
  assert.equal(a.lat, 52.01);
});

test('configuratie: onbekende sleutels en verkeerde types worden genegeerd, bereik begrensd', () => {
  const w: string[] = [];
  const c = sanitize(mergeKnown(structuredClone(DEFAULT_CONFIG), { foo: 1, display: { rangeKm: 99999, mirror: 'ja', layers: { stars: false } } }, '', w));
  assert.equal(c.display.rangeKm, 600);
  assert.equal(c.display.mirror, true);
  assert.equal(c.display.layers.stars, false);
  assert.equal(w.length, 2);
});

test('route-plausibiliteit: toestel boven Utrecht past bij AMS→FRA, niet bij JFK→LAX', () => {
  assert.equal(routeIsPlausible(52.09, 5.12, 52.31, 4.76, 50.03, 8.57), true);
  assert.equal(routeIsPlausible(52.09, 5.12, 40.64, -73.78, 33.94, -118.41), false);
});

test('TLE wordt geparsed en SGP4 levert een positie', async () => {
  const { SatelliteTracker } = await import('../src/satellites.js');
  const { DEFAULT_CONFIG } = await import('../src/config.js');
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.satellites.minElevationDeg = -90; // alles tonen, ook onder de horizon
  const st = new SatelliteTracker(() => cfg);
  const n = st.parse(`ISS (ZARYA)
1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992
2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442`);
  assert.equal(n, 1);
  const pos = st.positions(new Date(Date.UTC(2019, 5, 5, 12)));
  assert.equal(pos.length, 1);
  assert.equal(pos[0].name, 'ISS (ZARYA)');
  assert.ok(pos[0].rangeKm > 300 && pos[0].rangeKm < 14000, `afstand ${pos[0].rangeKm}`);
});
