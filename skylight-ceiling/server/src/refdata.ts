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

// Veelvoorkomende ICAO-typeaanduidingen (Doc 8643) -> leesbare naam.
const TYPES: Record<string, string> = {
  A19N: 'Airbus A319neo', A20N: 'Airbus A320neo', A21N: 'Airbus A321neo', A318: 'Airbus A318', A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321',
  A332: 'Airbus A330-200', A333: 'Airbus A330-300', A338: 'Airbus A330-800neo', A339: 'Airbus A330-900neo', A343: 'Airbus A340-300', A346: 'Airbus A340-600',
  A359: 'Airbus A350-900', A35K: 'Airbus A350-1000', A388: 'Airbus A380-800', A306: 'Airbus A300-600', A310: 'Airbus A310', A400: 'Airbus A400M',
  BCS1: 'Airbus A220-100', BCS3: 'Airbus A220-300',
  B712: 'Boeing 717', B733: 'Boeing 737-300', B734: 'Boeing 737-400', B735: 'Boeing 737-500', B736: 'Boeing 737-600', B737: 'Boeing 737-700', B738: 'Boeing 737-800', B739: 'Boeing 737-900',
  B37M: 'Boeing 737 MAX 7', B38M: 'Boeing 737 MAX 8', B39M: 'Boeing 737 MAX 9', B3XM: 'Boeing 737 MAX 10',
  B744: 'Boeing 747-400', B748: 'Boeing 747-8', B74F: 'Boeing 747F', B752: 'Boeing 757-200', B753: 'Boeing 757-300', B762: 'Boeing 767-200', B763: 'Boeing 767-300', B764: 'Boeing 767-400',
  B772: 'Boeing 777-200', B77L: 'Boeing 777-200LR', B773: 'Boeing 777-300', B77W: 'Boeing 777-300ER', B778: 'Boeing 777-8', B779: 'Boeing 777-9',
  B788: 'Boeing 787-8', B789: 'Boeing 787-9', B78X: 'Boeing 787-10',
  E170: 'Embraer 170', E75L: 'Embraer 175', E75S: 'Embraer 175', E190: 'Embraer 190', E195: 'Embraer 195', E290: 'Embraer E190-E2', E295: 'Embraer E195-E2', E135: 'Embraer ERJ-135', E145: 'Embraer ERJ-145',
  CRJ2: 'Bombardier CRJ200', CRJ7: 'Bombardier CRJ700', CRJ9: 'Bombardier CRJ900', CRJX: 'Bombardier CRJ1000',
  AT43: 'ATR 42-300', AT45: 'ATR 42-500', AT46: 'ATR 42-600', AT72: 'ATR 72', AT75: 'ATR 72-500', AT76: 'ATR 72-600', DH8A: 'Dash 8-100', DH8C: 'Dash 8-300', DH8D: 'Dash 8 Q400',
  F70: 'Fokker 70', F100: 'Fokker 100', F50: 'Fokker 50', SF34: 'Saab 340', SB20: 'Saab 2000', JS41: 'Jetstream 41', D328: 'Dornier 328', J328: 'Dornier 328JET',
  MD11: 'McDonnell Douglas MD-11', MD82: 'MD-82', MD83: 'MD-83', MD88: 'MD-88', DC10: 'Douglas DC-10',
  C172: 'Cessna 172', C152: 'Cessna 152', C150: 'Cessna 150', C182: 'Cessna 182', C206: 'Cessna 206', C208: 'Cessna 208 Caravan', C210: 'Cessna 210', C25A: 'Cessna Citation CJ2', C25B: 'Cessna Citation CJ3', C25C: 'Cessna Citation CJ4', C510: 'Cessna Citation Mustang', C525: 'Cessna CitationJet', C560: 'Cessna Citation V', C56X: 'Cessna Citation Excel', C680: 'Cessna Citation Sovereign', C68A: 'Cessna Citation Latitude', C700: 'Cessna Citation Longitude', C750: 'Cessna Citation X',
  P28A: 'Piper PA-28 Cherokee', P28R: 'Piper PA-28R Arrow', PA18: 'Piper PA-18 Super Cub', PA34: 'Piper PA-34 Seneca', PA44: 'Piper PA-44 Seminole', PA46: 'Piper PA-46', P46T: 'Piper M500/M600', J3: 'Piper J-3 Cub',
  SR20: 'Cirrus SR20', SR22: 'Cirrus SR22', SF50: 'Cirrus Vision Jet', DA40: 'Diamond DA40', DA42: 'Diamond DA42', DA62: 'Diamond DA62', DV20: 'Diamond DA20', BE20: 'Beechcraft King Air 200', B350: 'Beechcraft King Air 350', BE36: 'Beechcraft Bonanza', BE58: 'Beechcraft Baron', BE9L: 'Beechcraft King Air 90',
  PC12: 'Pilatus PC-12', PC24: 'Pilatus PC-24', PC6T: 'Pilatus PC-6', TBM7: 'Daher TBM 700', TBM8: 'Daher TBM 850', TBM9: 'Daher TBM 900', RV7: "Van's RV-7", RV8: "Van's RV-8", RV10: "Van's RV-10",
  GLF4: 'Gulfstream IV', GLF5: 'Gulfstream V', GLF6: 'Gulfstream G650', GL5T: 'Bombardier Global 5000', GLEX: 'Bombardier Global Express', GL7T: 'Bombardier Global 7500', CL30: 'Bombardier Challenger 300', CL35: 'Bombardier Challenger 350', CL60: 'Bombardier Challenger 600',
  FA7X: 'Dassault Falcon 7X', FA8X: 'Dassault Falcon 8X', F2TH: 'Dassault Falcon 2000', F900: 'Dassault Falcon 900', E55P: 'Embraer Phenom 300', E50P: 'Embraer Phenom 100', LJ45: 'Learjet 45', LJ75: 'Learjet 75', H25B: 'Hawker 800',
  EC35: 'Airbus H135', EC45: 'Airbus H145', EC30: 'Airbus H130', EC55: 'Airbus H155', EC75: 'Airbus H175', AS50: 'Airbus AS350', AS65: 'Airbus AS365 Dauphin', A109: 'Leonardo AW109', A139: 'Leonardo AW139', A169: 'Leonardo AW169', A189: 'Leonardo AW189',
  B06: 'Bell 206', B407: 'Bell 407', B429: 'Bell 429', R22: 'Robinson R22', R44: 'Robinson R44', R66: 'Robinson R66', S76: 'Sikorsky S-76', S92: 'Sikorsky S-92', H60: 'Sikorsky UH-60', NH90: 'NH90', CH47: 'Boeing CH-47 Chinook',
  C130: 'Lockheed C-130 Hercules', C30J: 'Lockheed C-130J', C17: 'Boeing C-17', K35R: 'Boeing KC-135', A3ST: 'Airbus Beluga', A337: 'Airbus BelugaXL', F16: 'F-16', F35: 'F-35', EUFI: 'Eurofighter Typhoon', P8: 'Boeing P-8',
  GLID: 'Zweefvliegtuig', BALL: 'Ballon', ULAC: 'Ultralight',
};

export function typeName(code: string | null | undefined): string | null {
  if (!code) return null;
  return TYPES[code.toUpperCase()] ?? null;
}
