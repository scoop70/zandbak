// Demobron: simuleert realistisch verkeer rond de waarnemer (vertrekkers, naderingen,
// overvliegers op kruishoogte, een rondcirkelende Cessna en een helikopter).
// Hiermee draait de volledige keten zonder RTL-SDR-hardware.
import type { AircraftSource, RawAircraft, SourceStatus } from './types.js';
import type { AirportRef } from '../shared/types.js';
import { airportByCode, nearestAirports, runwaysNear } from '../refdata.js';
import { bearingDeg, destinationPoint, distanceKm, deadReckon, norm360, routeIsPlausible } from '../shared/geo.js';

interface SimPlane {
  raw: Omit<RawAircraft, 'seenS' | 'seenPosS'>;
  lat: number;
  lon: number;
  alt: number;
  gs: number;
  trk: number;
  vr: number;
  kind: 'dep' | 'arr' | 'over' | 'circle' | 'heli';
  turnRate: number; // graden/s
  targetAlt: number;
  born: number;
  lifeS: number;
}

const AIRLINES: [string, string[]][] = [
  ['KLM', ['B738', 'B739', 'E75L', 'E190', 'B789', 'B772', 'A332']], ['TRA', ['B738', 'B38M']], ['EZY', ['A320', 'A20N', 'A21N']], ['RYR', ['B738', 'B38M']],
  ['DLH', ['A320', 'A20N', 'A359', 'B748']], ['BAW', ['A320', 'A35K', 'B77W']], ['AFR', ['A320', 'A359', 'B77W']], ['UAL', ['B739', 'B789', 'B772']],
  ['DAL', ['A339', 'B764']], ['THY', ['A359', 'A321', 'B77W']], ['SKW', ['E75L', 'CRJ9']], ['ASA', ['B738', 'B739']], ['UAE', ['A388', 'B77W']], ['SAS', ['A20N', 'CRJ9']],
];
const FAR_DESTS = ['KJFK', 'EGLL', 'LFPG', 'EDDF', 'LEMD', 'LIRF', 'LTFM', 'OMDB', 'KDEN', 'KLAS', 'PHOG', 'KSFO', 'KLAX', 'RJTT', 'EKCH', 'ESSA', 'LEBL', 'LPPT', 'KMFR', 'EHAM', 'EIDW', 'LSZH', 'LOWW'];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
const hex = () => Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');

export class DemoSource implements AircraftSource {
  readonly name = 'demo';
  private planes: SimPlane[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastTick = Date.now();
  private msgs = 0;
  private home: AirportRef | null = null;
  private runwayHdgs: number[] = [];

  constructor(private obsLat: number, private obsLon: number, private rangeKm: number) {
    const near = nearestAirports(obsLat, obsLon, Math.max(60, rangeKm), 3);
    this.home = near[0] ?? null;
    if (this.home) {
      const rw = runwaysNear(this.home.lat, this.home.lon, 3).filter((r) => r.airport === (this.home!.iata || this.home!.icao));
      this.runwayHdgs = rw.map((r) => bearingDeg(r.coords[0][0], r.coords[0][1], r.coords[1][0], r.coords[1][1]));
    }
  }

  start(): void {
    this.stop();
    this.lastTick = Date.now();
    for (let i = 0; i < 9; i++) this.spawn(true);
    this.timer = setInterval(() => this.tick(), 500);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status(): SourceStatus {
    return { connected: true, detail: `simulatie rond ${this.home ? `${this.home.name} (${this.home.iata || this.home.icao})` : 'waarnemer'}`, error: null, messagesTotal: this.msgs, lastDataAt: Date.now() };
  }

  private spawn(initial = false): void {
    const r = Math.random();
    const kinds: SimPlane['kind'][] = this.home ? ['dep', 'arr', 'over', 'over', 'circle', 'heli', 'dep', 'arr'] : ['over', 'over', 'circle', 'heli'];
    const kind = initial && r < 0.15 ? 'circle' : pick(kinds);
    if (kind === 'circle' && this.planes.some((p) => p.kind === 'circle')) return this.spawn(initial);
    if (kind === 'heli' && this.planes.some((p) => p.kind === 'heli')) return;
    const range = Math.min(this.rangeKm, 120);
    const [al, ty] = pick(AIRLINES);
    const typeCode = pick(ty);
    const flight = `${al}${Math.floor(rnd(10, 2999))}`;
    // bestemmingen en herkomsten altijd anders dan het eigen vliegveld
    const far = FAR_DESTS.filter((c) => c !== this.home?.icao);
    const dest = airportByCode(pick(far));
    let p: SimPlane;
    const base = { hex: hex(), registration: null, emergency: false, rssi: -20, squawk: String(Math.floor(rnd(1000, 7477))).padStart(4, '0') };
    const life = 900;
    if (kind === 'dep' && this.home) {
      const hdg = this.runwayHdgs.length ? pick(this.runwayHdgs.flatMap((h) => [h, norm360(h + 180)])) : rnd(0, 360);
      const d = initial ? rnd(2, range * 0.6) : 0.5;
      const [lat, lon] = destinationPoint(this.home.lat, this.home.lon, hdg, d);
      p = { raw: { ...base, callsign: flight, typeCode, category: typeCode.startsWith('A3') || typeCode.startsWith('B7') && !typeCode.startsWith('B73') ? 'A5' : 'A3', demo: { origin: this.home, destination: dest } }, lat, lon, alt: 300 + d * 180, gs: 150 + d * 3, trk: hdg, vr: 2200, kind, turnRate: 0, targetAlt: 34000, born: Date.now(), lifeS: life };
    } else if (kind === 'arr' && this.home) {
      const hdgIn = this.runwayHdgs.length ? pick(this.runwayHdgs.flatMap((h) => [h, norm360(h + 180)])) : rnd(0, 360);
      const d = initial ? rnd(8, range * 0.9) : range * 1.05;
      const [lat, lon] = destinationPoint(this.home.lat, this.home.lon, norm360(hdgIn + 180), d);
      const origin = airportByCode(pick(far));
      p = { raw: { ...base, callsign: flight, typeCode, category: 'A3', demo: { origin, destination: this.home } }, lat, lon, alt: Math.min(12000, d * 95), gs: 140 + d * 2, trk: hdgIn, vr: -900, kind, turnRate: 0, targetAlt: 0, born: Date.now(), lifeS: life };
    } else if (kind === 'circle') {
      const [lat, lon] = destinationPoint(this.obsLat, this.obsLon, rnd(0, 360), rnd(4, range * 0.35));
      p = { raw: { ...base, hex: hex(), callsign: `PH${String.fromCharCode(65 + Math.random() * 26)}${String.fromCharCode(65 + Math.random() * 26)}${String.fromCharCode(65 + Math.random() * 26)}`, typeCode: pick(['C172', 'P28A', 'DA40', 'PA18']), category: 'A1', demo: { origin: null, destination: null } }, lat, lon, alt: rnd(800, 2500), gs: rnd(70, 105), trk: rnd(0, 360), vr: 0, kind, turnRate: rnd(1.2, 3) * (Math.random() < 0.5 ? -1 : 1), targetAlt: 1500, born: Date.now(), lifeS: 1800 };
    } else if (kind === 'heli') {
      const [lat, lon] = destinationPoint(this.obsLat, this.obsLon, rnd(0, 360), rnd(range * 0.3, range * 0.7));
      p = { raw: { ...base, callsign: pick(['LIFE1', 'ZXP01', 'NHV12', 'POLITIE1']), typeCode: pick(['EC35', 'A139', 'EC45']), category: 'A7', demo: { origin: null, destination: null } }, lat, lon, alt: rnd(600, 1500), gs: rnd(90, 130), trk: bearingDeg(lat, lon, this.obsLat, this.obsLon) + rnd(-40, 40), vr: 0, kind, turnRate: 0, targetAlt: 1000, born: Date.now(), lifeS: life };
    } else {
      const entry = rnd(0, 360);
      const d = initial ? rnd(0, range * 0.9) : range * 1.1;
      const [lat, lon] = destinationPoint(this.obsLat, this.obsLon, entry, d);
      // kies een herkomst/bestemming waarvan de grootcirkel echt langs deze plek loopt
      let origin: AirportRef | null = null;
      let destination: AirportRef | null = null;
      for (let i = 0; i < 40 && !destination; i++) {
        const o = airportByCode(pick(far));
        const de = airportByCode(pick(far.filter((x) => x !== o?.icao)));
        if (o && de && routeIsPlausible(lat, lon, o.lat, o.lon, de.lat, de.lon, 1.08, 60)) [origin, destination] = [o, de];
      }
      const trk = destination ? bearingDeg(lat, lon, destination.lat, destination.lon) : norm360(entry + 180 + rnd(-35, 35));
      // een overvlieger moet wel over het gebied komen: draai richting waarnemer als de koers ver weg wijst
      const toObs = bearingDeg(lat, lon, this.obsLat, this.obsLon);
      const diff = ((trk - toObs + 540) % 360) - 180;
      const finalTrk = d > range * 0.6 && Math.abs(diff) > 50 ? norm360(toObs + rnd(-30, 30)) : trk;
      const alt = Math.round(rnd(24, 41)) * 1000;
      p = { raw: { ...base, callsign: flight, typeCode, category: 'A3', demo: { origin, destination } }, lat, lon, alt, gs: rnd(380, 520), trk: finalTrk, vr: 0, kind, turnRate: 0, targetAlt: alt, born: Date.now(), lifeS: life };
    }
    this.planes.push(p);
  }

  private tick(): void {
    const now = Date.now();
    const dt = (now - this.lastTick) / 1000;
    this.lastTick = now;
    const range = Math.min(this.rangeKm, 120) * 1.25;
    for (const p of this.planes) {
      if (p.kind === 'dep') {
        if (p.alt < p.targetAlt) p.alt += (p.vr / 60) * dt;
        p.gs = Math.min(460, p.gs + 1.5 * dt);
        if (p.alt > 4000 && p.raw.demo?.destination) {
          const want = bearingDeg(p.lat, p.lon, p.raw.demo.destination.lat, p.raw.demo.destination.lon);
          const diff = ((want - p.trk + 540) % 360) - 180;
          p.trk = norm360(p.trk + Math.sign(diff) * Math.min(Math.abs(diff), 2 * dt));
        }
      } else if (p.kind === 'arr' && this.home) {
        const d = distanceKm(p.lat, p.lon, this.home.lat, this.home.lon);
        const glideAlt = d * 95 * 1.0; // ~3° glijpad: ~318 ft/NM
        p.alt += Math.max(-1500, Math.min(0, (glideAlt - p.alt) / 4)) * dt;
        p.vr = Math.round(Math.max(-1500, Math.min(0, (glideAlt - p.alt) / 4)) * 60);
        p.gs = Math.max(135, Math.min(p.gs, 140 + d * 2.5));
        const want = bearingDeg(p.lat, p.lon, this.home.lat, this.home.lon);
        const diff = ((want - p.trk + 540) % 360) - 180;
        p.trk = norm360(p.trk + Math.sign(diff) * Math.min(Math.abs(diff), 1.5 * dt));
        if (d < 0.8) p.lifeS = 0; // geland
      } else if (p.kind === 'circle') {
        p.trk = norm360(p.trk + p.turnRate * dt);
        p.alt += Math.sin(now / 20000) * 2 * dt;
      } else if (p.kind === 'heli') {
        p.trk = norm360(p.trk + Math.sin(now / 9000) * 1.5 * dt);
      }
      [p.lat, p.lon] = deadReckon(p.lat, p.lon, p.gs, p.trk, dt);
      this.msgs += Math.round(dt * 8);
    }
    this.planes = this.planes.filter((p) => (now - p.born) / 1000 < p.lifeS && distanceKm(p.lat, p.lon, this.obsLat, this.obsLon) < range * 1.1 && p.alt >= -50);
    const target = Math.max(6, Math.min(14, Math.round(this.rangeKm / 6)));
    if (this.planes.length < target && Math.random() < 0.15) this.spawn();
  }

  snapshot(): RawAircraft[] {
    return this.planes.map((p) => ({
      ...p.raw,
      lat: p.lat,
      lon: p.lon,
      altFt: Math.max(0, Math.round(p.alt / 25) * 25),
      onGround: p.alt < 20,
      gsKt: Math.round(p.gs),
      trackDeg: Math.round(p.trk * 10) / 10,
      vertRateFpm: Math.round(p.vr / 64) * 64,
      seenS: 0.2,
      seenPosS: 0.4,
    }));
  }
}
