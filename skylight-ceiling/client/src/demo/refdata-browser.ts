// Browservervanger voor server/src/refdata.ts (geen bestandssysteem): gebruikt de kleine demo-dataset.
import type { AirportRef } from '../../../server/src/shared/types';
import { distanceKm } from '../../../server/src/shared/geo';
import data from './demo-data.json';
export { typeName } from '../../../server/src/shared/aircraft-types';

type Row = [string, string, string, number, number, number, string, string | null];
const airports = data.airports as unknown as Record<string, Row>;
const runways = data.runways as unknown as Record<string, [number, number, number, number, number, string][]>;
const iata = new Map(Object.entries(airports).filter(([, r]) => r[0]).map(([k, r]) => [r[0], k]));
const ref = (icao: string, r: Row): AirportRef => ({ icao, iata: r[0], name: r[1], city: r[2], lat: r[3], lon: r[4], tz: r[7] });

export function airportByCode(code: string | null | undefined): AirportRef | null {
  if (!code) return null;
  const c = code.toUpperCase();
  const icao = airports[c] ? c : iata.get(c);
  return icao ? ref(icao, airports[icao]) : null;
}
export function nearestAirports(lat: number, lon: number, maxKm: number, limit = 10) {
  return Object.entries(airports)
    .map(([k, r]) => ({ ...ref(k, r), distKm: distanceKm(lat, lon, r[3], r[4]) }))
    .filter((a) => a.distKm <= maxKm)
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, limit);
}
export function allAirportCodes(): string[] {
  return Object.keys(airports);
}
export interface RunwayFeature { airport: string; ident: string; widthFt: number; coords: [[number, number], [number, number]]; }
export function runwaysNear(lat: number, lon: number, maxKm: number): RunwayFeature[] {
  const out: RunwayFeature[] = [];
  for (const ap of nearestAirports(lat, lon, maxKm, 50))
    for (const r of runways[ap.icao] ?? []) out.push({ airport: ap.iata || ap.icao, ident: r[5], widthFt: r[4], coords: [[r[0], r[1]], [r[2], r[3]]] });
  return out;
}
