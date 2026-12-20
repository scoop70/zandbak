// Satelliettracking op basis van TLE-data (SGP4 via satellite.js).
// TLE's worden periodiek opgehaald (standaard CelesTrak 'visual' + 'stations') en lokaal gecachet,
// zodat tracking ook zonder internet doorloopt (met afnemende nauwkeurigheid naarmate de TLE ouder wordt).
import fs from 'node:fs';
import path from 'node:path';
import * as sat from 'satellite.js';
import type { SatellitePos, SkylightConfig } from './shared/types.js';
import { CACHE_DIR } from './paths.js';
import { logger } from './logger.js';

const log = logger.scope('satellieten');
const RAD = 180 / Math.PI;
const DEG = Math.PI / 180;

interface Entry { id: string; name: string; rec: sat.SatRec; }

export class SatelliteTracker {
  private entries: Entry[] = [];
  private file = path.join(CACHE_DIR, 'tle.txt');
  private fetchedAt: number | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  lastError: string | null = null;
  visible = 0;

  constructor(private cfg: () => SkylightConfig) {}

  get count(): number {
    return this.entries.length;
  }

  get tleAgeH(): number | null {
    return this.fetchedAt ? (Date.now() - this.fetchedAt) / 3600_000 : null;
  }

  async start(): Promise<void> {
    this.loadCache();
    const c = this.cfg().satellites;
    if (!c.enabled) return;
    if (!this.fetchedAt || this.tleAgeH! > c.refreshHours) await this.refresh();
    this.refreshTimer = setInterval(() => void this.refresh(), c.refreshHours * 3600_000);
    this.refreshTimer.unref();
  }

  stop(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  private loadCache(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      this.parse(fs.readFileSync(this.file, 'utf8'));
      this.fetchedAt = fs.statSync(this.file).mtimeMs;
      log.info(`${this.entries.length} satellieten uit cache (TLE ${this.tleAgeH!.toFixed(1)} uur oud)`);
    } catch (e) {
      log.warn('TLE-cache onleesbaar', e);
    }
  }

  async refresh(): Promise<void> {
    const urls = this.cfg().satellites.tleUrls;
    const parts: string[] = [];
    for (const u of urls) {
      try {
        if (/^https?:/i.test(u)) {
          const res = await fetch(u, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'skylight-ceiling' } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          parts.push(await res.text());
        } else parts.push(fs.readFileSync(u, 'utf8')); // lokaal TLE-bestand
      } catch (e) {
        this.lastError = `${u}: ${(e as Error).message}`;
        log.warn(`TLE ophalen mislukt (${u})`, e);
      }
    }
    const text = parts.join('\n');
    if (!text.trim()) return;
    const n = this.parse(text);
    if (n > 0) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(this.file, text);
      this.fetchedAt = Date.now();
      this.lastError = null;
      log.info(`${n} satellieten bijgewerkt`);
    }
  }

  /** Parse 3-regel TLE (naam + regel 1 + regel 2). Dubbelen (zelfde NORAD-id) worden samengevoegd. */
  parse(text: string): number {
    const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
    const map = new Map<string, Entry>();
    for (let i = 0; i < lines.length - 2; i++) {
      if (lines[i + 1].startsWith('1 ') && lines[i + 2].startsWith('2 ')) {
        try {
          const rec = sat.twoline2satrec(lines[i + 1], lines[i + 2]);
          const id = lines[i + 1].slice(2, 7).trim();
          map.set(id, { id, name: lines[i].replace(/^0 /, '').trim(), rec });
        } catch {
          /* ongeldige TLE */
        }
        i += 2;
      }
    }
    if (map.size) this.entries = [...map.values()];
    return map.size;
  }

  /** Posities van zichtbare satellieten (boven minimale elevatie). */
  positions(now = new Date()): SatellitePos[] {
    const c = this.cfg();
    if (!c.satellites.enabled || !this.entries.length) {
      this.visible = 0;
      return [];
    }
    const obs = { latitude: c.location.lat * DEG, longitude: c.location.lon * DEG, height: c.location.altitudeM / 1000 };
    const later = new Date(now.getTime() + 1000);
    const gmst = sat.gstime(now);
    const gmst2 = sat.gstime(later);
    const sun = sat.sunPos(sat.jday(now)).rsun;
    const out: SatellitePos[] = [];
    for (const e of this.entries) {
      const pv = sat.propagate(e.rec, now);
      if (!pv || typeof pv.position !== 'object') continue;
      const look = sat.ecfToLookAngles(obs as never, sat.eciToEcf(pv.position, gmst));
      const el = look.elevation * RAD;
      if (el < c.satellites.minElevationDeg) continue;
      const pv2 = sat.propagate(e.rec, later);
      const look2 = pv2 && typeof pv2.position === 'object' ? sat.ecfToLookAngles(obs as never, sat.eciToEcf(pv2.position, gmst2)) : look;
      let sunlit = true;
      try {
        sunlit = sat.shadowFraction(sun, pv.position) < 0.5;
      } catch {
        /* oudere versies */
      }
      if (c.satellites.onlySunlit && !sunlit) continue;
      const az = ((look.azimuth * RAD) + 360) % 360;
      let dAz = ((look2.azimuth * RAD) + 360) % 360 - az;
      if (dAz > 180) dAz -= 360;
      if (dAz < -180) dAz += 360;
      out.push({ id: e.id, name: e.name, azDeg: az, elDeg: el, rangeKm: look.rangeSat, sunlit, azRateDegS: dAz, elRateDegS: look2.elevation * RAD - el });
    }
    out.sort((a, b) => b.elDeg - a.elDeg);
    // ISS en Tiangong altijd tonen, daarna de hoogste
    const pri = (n: string) => (/ISS|ZARYA|TIANGONG|CSS/.test(n) ? 0 : 1);
    out.sort((a, b) => pri(a.name) - pri(b.name));
    const res = out.slice(0, c.satellites.maxCount);
    this.visible = res.length;
    return res;
  }
}
