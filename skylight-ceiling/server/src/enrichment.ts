// Verrijking: toesteltype/registratie (per ICAO-hex) en route (per callsign).
// Bron: adsbdb.com (gratis, optioneel). Alles wordt persistent gecachet zodat het systeem
// ook offline blijft werken. Zonder internet valt het terug op typecodes uit de decoder (readsb --db-file).
import fs from 'node:fs';
import path from 'node:path';
import type { AirportRef, SkylightConfig } from './shared/types.js';
import { airportByCode, typeName } from './refdata.js';
import { CACHE_DIR } from './paths.js';
import { logger } from './logger.js';

const log = logger.scope('verrijking');

interface AircraftInfo { registration: string | null; typeCode: string | null; typeName: string | null; t: number; }
interface RouteEntry { origin: string | null; destination: string | null; t: number; }
interface CacheFile { aircraft: Record<string, AircraftInfo | null>; routes: Record<string, RouteEntry | null>; failedAt: Record<string, number>; }

const NEG_TTL_MS = 6 * 3600 * 1000;
const RATE_MS = 1100;

export class Enricher {
  private cache: CacheFile = { aircraft: {}, routes: {}, failedAt: {} };
  private file = path.join(CACHE_DIR, 'enrichment.json');
  private queue: { hex: string; callsign: string | null }[] = [];
  private queued = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;
  lastError: string | null = null;

  constructor(private cfg: () => SkylightConfig) {
    try {
      if (fs.existsSync(this.file)) this.cache = { aircraft: {}, routes: {}, failedAt: {}, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch (e) {
      log.warn('cache onleesbaar, opnieuw begonnen', e);
    }
    this.expire();
    setInterval(() => this.flush(), 30_000).unref();
    this.timer = setInterval(() => void this.work(), RATE_MS);
    this.timer.unref();
  }

  stats() {
    return { cached: Object.keys(this.cache.aircraft).length + Object.keys(this.cache.routes).length, pending: this.queue.length };
  }

  private expire(): void {
    const ttl = this.cfg().enrichment.cacheDays * 86400 * 1000;
    const now = Date.now();
    for (const [k, v] of Object.entries(this.cache.aircraft)) if (!v || now - v.t > ttl) delete this.cache.aircraft[k];
    for (const [k, v] of Object.entries(this.cache.routes)) if (!v || now - v.t > ttl) delete this.cache.routes[k];
    for (const [k, t] of Object.entries(this.cache.failedAt)) if (now - t > NEG_TTL_MS) delete this.cache.failedAt[k];
  }

  flush(): void {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.cache));
      fs.renameSync(this.file + '.tmp', this.file);
      this.dirty = false;
    } catch (e) {
      log.warn('cache opslaan mislukt', e);
    }
  }

  /** Synchrone lookup uit cache; plant zo nodig een online opvraging in. */
  lookup(hex: string, callsign: string | null): { info: AircraftInfo | null; origin: AirportRef | null; destination: AirportRef | null; hasRoute: boolean } {
    const h = hex.toLowerCase();
    const cs = callsign?.trim().toUpperCase() || null;
    const info = this.cache.aircraft[h] ?? null;
    const route = cs ? this.cache.routes[cs] ?? null : null;
    const needAircraft = !(h in this.cache.aircraft) && !this.cache.failedAt['a:' + h];
    const needRoute = !!cs && !(cs in this.cache.routes) && !this.cache.failedAt['r:' + cs];
    if ((needAircraft || needRoute) && this.cfg().enrichment.online && !h.startsWith('~') && !this.queued.has(h)) {
      if (this.queue.length < 500) {
        this.queue.push({ hex: h, callsign: needRoute ? cs : null });
        this.queued.add(h);
      }
    }
    return { info, origin: airportByCode(route?.origin), destination: airportByCode(route?.destination), hasRoute: !!route };
  }

  private async work(): Promise<void> {
    const job = this.queue.shift();
    if (!job) return;
    this.queued.delete(job.hex);
    const base = this.cfg().enrichment.apiBase.replace(/\/$/, '');
    const url = `${base}/aircraft/${encodeURIComponent(job.hex)}${job.callsign ? `?callsign=${encodeURIComponent(job.callsign)}` : ''}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'skylight-ceiling' } });
      if (res.status === 429) {
        this.queue.unshift(job); // later opnieuw
        this.queued.add(job.hex);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { response?: unknown };
      const r = body.response as { aircraft?: Record<string, string>; flightroute?: { origin?: { icao_code?: string }; destination?: { icao_code?: string } } } | string | undefined;
      const now = Date.now();
      if (r && typeof r === 'object' && r.aircraft) {
        const a = r.aircraft;
        const code = a.icao_type || null;
        this.cache.aircraft[job.hex] = {
          registration: a.registration || null,
          typeCode: code,
          typeName: typeName(code) ?? ([a.manufacturer, a.type].filter(Boolean).join(' ') || null),
          t: now,
        };
      } else {
        this.cache.failedAt['a:' + job.hex] = now;
      }
      if (job.callsign) {
        const fr = r && typeof r === 'object' ? r.flightroute : undefined;
        if (fr) this.cache.routes[job.callsign] = { origin: fr.origin?.icao_code ?? null, destination: fr.destination?.icao_code ?? null, t: now };
        else if (job.callsign) {
          // tweede poging: alleen de callsign (het toestel kan onbekend zijn terwijl de route wel bekend is)
          const r2 = await fetch(`${base}/callsign/${encodeURIComponent(job.callsign)}`, { signal: AbortSignal.timeout(8000) }).then((x) => x.json()).catch(() => null) as { response?: { flightroute?: { origin?: { icao_code?: string }; destination?: { icao_code?: string } } } } | null;
          const fr2 = r2?.response && typeof r2.response === 'object' ? r2.response.flightroute : undefined;
          if (fr2) this.cache.routes[job.callsign] = { origin: fr2.origin?.icao_code ?? null, destination: fr2.destination?.icao_code ?? null, t: now };
          else this.cache.failedAt['r:' + job.callsign] = now;
        }
      }
      this.dirty = true;
      this.lastError = null;
    } catch (e) {
      this.lastError = (e as Error).message;
      this.cache.failedAt['a:' + job.hex] = Date.now();
      if (job.callsign) this.cache.failedAt['r:' + job.callsign] = Date.now();
      log.debug(`opvragen ${job.hex} mislukt`, e);
    }
  }
}
