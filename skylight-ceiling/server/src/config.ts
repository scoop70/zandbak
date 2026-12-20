// Persistente JSON-configuratie met standaardwaarden, validatie, atomisch opslaan en back-ups.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { SkylightConfig } from './shared/types.js';
import { resolveAppPath } from './paths.js';
import { logger } from './logger.js';

const log = logger.scope('config');

export const DEFAULT_CONFIG: SkylightConfig = {
  version: 1,
  location: { name: 'Thuis', lat: 52.0907, lon: 5.1214, altitudeM: 5, timezone: '' },
  server: { port: 80, fallbackPort: 8088, host: '0.0.0.0', hostname: 'skylight', mdns: true },
  source: {
    type: 'auto',
    readsbPaths: [
      '/run/readsb/aircraft.json',
      '/run/dump1090-fa/aircraft.json',
      '/run/dump1090/aircraft.json',
      'http://127.0.0.1:8080/data/aircraft.json',
      'http://127.0.0.1/tar1090/data/aircraft.json',
      'http://127.0.0.1:8080/skyaware/data/aircraft.json',
      'http://127.0.0.1:8080/data.json',
    ],
    sbsHost: '127.0.0.1',
    sbsPort: 30003,
    pollIntervalMs: 1000,
    aircraftTimeoutS: 60,
    demoFallback: true,
  },
  enrichment: { online: true, apiBase: 'https://api.adsbdb.com/v0', cacheDays: 30, routePlausibility: true },
  satellites: {
    enabled: true,
    tleUrls: ['https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle', 'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle'],
    refreshHours: 12,
    minElevationDeg: 10,
    onlySunlit: false,
    maxCount: 40,
  },
  display: {
    projection: 'range',
    rangeKm: 60,
    mirror: true,
    rotationDeg: 0,
    brightness: 1,
    labelMode: 'full',
    labelScale: 1,
    iconScale: 1,
    units: 'aviation',
    theme: 'night',
    language: 'nl',
    trailSeconds: 120,
    starMagLimit: 4.8,
    minAltitudeFt: 0,
    maxAltitudeFt: 60000,
    hideGroundTraffic: true,
    realisticDaylight: false,
    layers: {
      aircraft: true,
      labels: true,
      trails: true,
      rings: true,
      compass: true,
      stars: true,
      starNames: true,
      constellations: true,
      planets: true,
      moon: true,
      sun: true,
      satellites: true,
      runways: true,
      clock: false,
      infoPanel: false,
    },
    calibration: { offsetX: 0, offsetY: 0, scale: 1, aspect: 1 },
  },
  logging: { level: 'info', file: 'logs/skylight.log', maxSizeMB: 5, keepFiles: 5 },
  backup: { dir: 'backups', keep: 30, autoOnChange: true },
};

type AnyObj = Record<string, unknown>;
const isObj = (v: unknown): v is AnyObj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Diepe merge: alleen sleutels die in `base` bestaan, met hetzelfde type. Onbekende/verkeerde waarden worden genegeerd. */
export function mergeKnown<T>(base: T, patch: unknown, pathPrefix = '', warnings: string[] = []): T {
  if (!isObj(patch)) return base;
  const out: AnyObj = Array.isArray(base) ? ([...(base as unknown[])] as unknown as AnyObj) : { ...(base as AnyObj) };
  for (const [k, v] of Object.entries(patch)) {
    const key = pathPrefix ? `${pathPrefix}.${k}` : k;
    if (!(k in out)) {
      warnings.push(`onbekende instelling '${key}' genegeerd`);
      continue;
    }
    const cur = out[k];
    if (isObj(cur)) out[k] = mergeKnown(cur, v, key, warnings);
    else if (Array.isArray(cur)) {
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = v;
      else warnings.push(`'${key}' moet een lijst met tekst zijn`);
    } else if (typeof cur === typeof v && (typeof v !== 'number' || Number.isFinite(v))) out[k] = v;
    else warnings.push(`'${key}' heeft een ongeldig type (${typeof v}), standaardwaarde behouden`);
  }
  return out as T;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const oneOf = <T extends string>(v: T, allowed: readonly T[], dflt: T): T => (allowed.includes(v) ? v : dflt);

/** Bereikcontrole na merge. */
export function sanitize(c: SkylightConfig): SkylightConfig {
  const d = c.display;
  c.location.lat = clamp(c.location.lat, -90, 90);
  c.location.lon = clamp(c.location.lon, -180, 180);
  c.location.altitudeM = clamp(c.location.altitudeM, -500, 9000);
  c.server.port = clamp(Math.round(c.server.port), 1, 65535);
  c.server.fallbackPort = clamp(Math.round(c.server.fallbackPort), 1, 65535);
  c.server.hostname = c.server.hostname.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'skylight';
  c.source.type = oneOf(c.source.type, ['auto', 'readsb', 'sbs', 'demo'] as const, 'auto');
  c.source.pollIntervalMs = clamp(c.source.pollIntervalMs, 250, 10000);
  c.source.aircraftTimeoutS = clamp(c.source.aircraftTimeoutS, 10, 600);
  c.enrichment.cacheDays = clamp(c.enrichment.cacheDays, 1, 365);
  c.satellites.refreshHours = clamp(c.satellites.refreshHours, 1, 168);
  c.satellites.maxCount = clamp(Math.round(c.satellites.maxCount), 0, 500);
  d.projection = oneOf(d.projection, ['range', 'sky'] as const, 'range');
  d.rangeKm = clamp(d.rangeKm, 2, 600);
  d.rotationDeg = ((d.rotationDeg % 360) + 360) % 360;
  d.brightness = clamp(d.brightness, 0.05, 2);
  d.labelMode = oneOf(d.labelMode, ['full', 'compact', 'callsign', 'off'] as const, 'full');
  d.labelScale = clamp(d.labelScale, 0.4, 3);
  d.iconScale = clamp(d.iconScale, 0.3, 4);
  d.units = oneOf(d.units, ['metric', 'imperial', 'aviation'] as const, 'aviation');
  d.theme = oneOf(d.theme, ['night', 'red', 'day'] as const, 'night');
  d.language = oneOf(d.language, ['nl', 'en'] as const, 'nl');
  d.trailSeconds = clamp(d.trailSeconds, 0, 900);
  d.starMagLimit = clamp(d.starMagLimit, 0, 6);
  d.calibration.scale = clamp(d.calibration.scale, 0.2, 3);
  d.calibration.aspect = clamp(d.calibration.aspect, 0.5, 2);
  c.logging.level = oneOf(c.logging.level, ['debug', 'info', 'warn', 'error'] as const, 'info');
  c.backup.keep = clamp(Math.round(c.backup.keep), 1, 1000);
  return c;
}

export class ConfigStore extends EventEmitter {
  private current: SkylightConfig;

  constructor(public readonly file: string) {
    super();
    this.current = structuredClone(DEFAULT_CONFIG);
  }

  get(): SkylightConfig {
    return this.current;
  }

  /** Laad van schijf; maakt het bestand aan als het nog niet bestaat. */
  load(): string[] {
    const warnings: string[] = [];
    if (!fs.existsSync(this.file)) {
      log.warn(`geen configuratie gevonden, standaardconfiguratie aangemaakt: ${this.file}`);
      this.current = structuredClone(DEFAULT_CONFIG);
      this.writeFile(this.current);
      return warnings;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.current = sanitize(mergeKnown(structuredClone(DEFAULT_CONFIG), raw, '', warnings));
    } catch (e) {
      const broken = `${this.file}.broken-${Date.now()}`;
      fs.copyFileSync(this.file, broken);
      log.error(`configuratie onleesbaar, kopie bewaard als ${broken}; standaardwaarden gebruikt`, e);
      this.current = structuredClone(DEFAULT_CONFIG);
    }
    warnings.forEach((w) => log.warn(w));
    return warnings;
  }

  /** Pas een (gedeeltelijke) wijziging toe, valideer, maak back-up en sla op. */
  update(patch: unknown, reason = 'wijziging'): { config: SkylightConfig; warnings: string[] } {
    const warnings: string[] = [];
    const next = sanitize(mergeKnown(structuredClone(this.current), patch, '', warnings));
    if (this.current.backup.autoOnChange) this.backup(`auto-${reason}`);
    const prev = this.current;
    this.current = next;
    this.writeFile(next);
    this.emit('change', next, prev);
    return { config: next, warnings };
  }

  /** Vervang de volledige configuratie (bijv. bij herstel/import). */
  replace(raw: unknown, reason: string): { config: SkylightConfig; warnings: string[] } {
    const warnings: string[] = [];
    const next = sanitize(mergeKnown(structuredClone(DEFAULT_CONFIG), raw, '', warnings));
    this.backup(`voor-${reason}`);
    const prev = this.current;
    this.current = next;
    this.writeFile(next);
    this.emit('change', next, prev);
    return { config: next, warnings };
  }

  private writeFile(c: SkylightConfig): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(c, null, 2) + '\n');
    fs.renameSync(tmp, this.file); // atomisch op dezelfde schijf
  }

  // ---------- back-ups ----------
  backupDir(): string {
    return resolveAppPath(this.current.backup.dir);
  }

  backup(label = 'handmatig'): string | null {
    if (!fs.existsSync(this.file)) return null;
    const dir = this.backupDir();
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    const safe = label.replace(/[^a-z0-9-]/gi, '').slice(0, 30) || 'backup';
    const name = `skylight-${stamp}-${safe}.json`;
    fs.copyFileSync(this.file, path.join(dir, name));
    this.prune();
    log.info(`back-up gemaakt: ${name}`);
    return name;
  }

  listBackups(): { name: string; size: number; mtime: string }[] {
    const dir = this.backupDir();
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => /^skylight-.*\.json$/.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(dir, f));
        return { name: f, size: st.size, mtime: st.mtime.toISOString() };
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime) || b.name.localeCompare(a.name));
  }

  backupPath(name: string): string | null {
    if (!/^skylight-[\w-]+\.json$/.test(name)) return null; // geen pad-traversal
    const p = path.join(this.backupDir(), name);
    return fs.existsSync(p) ? p : null;
  }

  restore(name: string): { config: SkylightConfig; warnings: string[] } {
    const p = this.backupPath(name);
    if (!p) throw new Error(`back-up '${name}' niet gevonden`);
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    log.info(`back-up hersteld: ${name}`);
    return this.replace(raw, 'herstel');
  }

  private prune(): void {
    const list = this.listBackups();
    for (const b of list.slice(this.current.backup.keep)) {
      try {
        fs.unlinkSync(path.join(this.backupDir(), b.name));
      } catch {
        /* negeer */
      }
    }
  }
}
