// Referentiedata: vliegvelden, banen en ICAO-typecodes.
import fs from 'node:fs';
import path from 'node:path';
import type { AirportRef } from './shared/types.js';
import { DATA_DIR } from './paths.js';
import { distanceKm } from './shared/geo.js';

type AirportRow = [string, string, string, number, number, number, string, string | null];
let airports: Record<string, AirportRow> | null = null;
let iataIndex: Map<string, string> | null = null;
let runways: Record<string, [number, number, number, number, number, string][]> | null = null;

function loadAirports() {
  if (!airports) {
    airports = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'airports.json'), 'utf8')).airports;
    iataIndex = new Map();
    for (const [icao, row] of Object.entries(airports!)) if (row[0]) iataIndex.set(row[0], icao);
  }
  return airports!;
}

export function airportByCode(code: string | null | undefined): AirportRef | null {
  if (!code) return null;
  const a = loadAirports();
  const c = code.toUpperCase();
  const icao = a[c] ? c : iataIndex!.get(c);
  if (!icao) return null;
  const r = a[icao];
  return { icao, iata: r[0], name: r[1], city: r[2], lat: r[3], lon: r[4], tz: r[7] };
}

export function nearestAirports(lat: number, lon: number, maxKm: number, limit = 10): (AirportRef & { distKm: number })[] {
  const a = loadAirports();
  const out: (AirportRef & { distKm: number })[] = [];
  for (const [icao, r] of Object.entries(a)) {
    if (Math.abs(r[3] - lat) > maxKm / 100 + 1) continue; // snelle voorselectie
    const d = distanceKm(lat, lon, r[3], r[4]);
    if (d <= maxKm) out.push({ icao, iata: r[0], name: r[1], city: r[2], lat: r[3], lon: r[4], tz: r[7], distKm: d });
  }
  return out.sort((x, y) => x.distKm - y.distKm).slice(0, limit);
}

export function allAirportCodes(): string[] {
  return Object.keys(loadAirports());
}

export interface RunwayFeature {
  airport: string;
  ident: string;
  widthFt: number;
  coords: [[number, number], [number, number]]; // [[lat, lon], [lat, lon]]
}

/** Banen van vliegvelden binnen straal (voor de projectie). */
export function runwaysNear(lat: number, lon: number, maxKm: number): RunwayFeature[] {
  if (!runways) runways = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'runways.json'), 'utf8')).runways;
  const out: RunwayFeature[] = [];
  for (const ap of nearestAirports(lat, lon, maxKm, 50)) {
    for (const r of runways![ap.icao] ?? []) out.push({ airport: ap.iata || ap.icao, ident: r[5], widthFt: r[4], coords: [[r[0], r[1]], [r[2], r[3]]] });
  }
  return out;
}

export { typeName } from './shared/aircraft-types.js';
