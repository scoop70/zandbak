// Bron: aircraft.json van readsb / dump1090-fa / tar1090 / SkyAware (bestand of HTTP),
// plus het oude dump1090 'data.json' formaat (array) dat Windows-builds van dump1090 leveren.
import fs from 'node:fs/promises';
import type { AircraftSource, RawAircraft, SourceStatus } from './types.js';
import { num } from './types.js';
import { logger } from '../logger.js';

const log = logger.scope('bron:readsb');

export class ReadsbJsonSource implements AircraftSource {
  readonly name = 'readsb-json';
  private timer: NodeJS.Timeout | null = null;
  private active: string | null = null;
  private failures = 0;
  private last: RawAircraft[] = [];
  private st: SourceStatus = { connected: false, detail: 'nog niet gestart', error: null, messagesTotal: 0, lastDataAt: null };
  private busy = false;

  constructor(private paths: string[], private intervalMs: number) {}

  start(): void {
    this.stop();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status(): SourceStatus {
    return this.st;
  }

  snapshot(): RawAircraft[] {
    return this.last;
  }

  /** Probeer alle paden één keer; geeft het eerste werkende pad terug. */
  async probe(): Promise<string | null> {
    for (const p of this.paths) {
      try {
        const data = await readJson(p);
        if (parseAircraftJson(data)) return p;
      } catch {
        /* volgende */
      }
    }
    return null;
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (!this.active) {
        this.active = await this.probe();
        if (!this.active) {
          this.st = { ...this.st, connected: false, detail: `geen aircraft.json gevonden in: ${this.paths.join(', ')}`, error: 'decoder niet bereikbaar' };
          return;
        }
        log.info(`verbonden met ${this.active}`);
      }
      const data = await readJson(this.active);
      const parsed = parseAircraftJson(data);
      if (!parsed) throw new Error('onbekend JSON-formaat');
      this.last = parsed.aircraft;
      this.failures = 0;
      this.st = { connected: true, detail: this.active, error: null, messagesTotal: parsed.messages ?? this.st.messagesTotal, lastDataAt: Date.now() };
    } catch (e) {
      this.failures++;
      this.st = { ...this.st, connected: false, error: (e as Error).message };
      if (this.failures === 3) log.warn(`lezen van ${this.active} mislukt`, e);
      if (this.failures >= 5) {
        this.active = null; // opnieuw zoeken
        this.last = [];
      }
    } finally {
      this.busy = false;
    }
  }
}

async function readJson(p: string): Promise<unknown> {
  if (/^https?:\/\//i.test(p)) {
    const res = await fetch(p, { signal: AbortSignal.timeout(2500), headers: { 'cache-control': 'no-cache' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(await fs.readFile(p, 'utf8'));
}

/** Parse readsb/dump1090-fa aircraft.json of legacy dump1090 data.json. */
export function parseAircraftJson(data: unknown): { aircraft: RawAircraft[]; messages: number | null } | null {
  type Row = Record<string, unknown>;
  let rows: Row[];
  let messages: number | null = null;
  let legacy = false;
  if (Array.isArray(data)) {
    rows = data as Row[];
    legacy = true;
  } else if (data && typeof data === 'object' && Array.isArray((data as Row).aircraft)) {
    rows = (data as { aircraft: Row[] }).aircraft;
    messages = num((data as Row).messages);
  } else return null;

  const out: RawAircraft[] = [];
  for (const r of rows) {
    const hex = typeof r.hex === 'string' ? r.hex.trim().toLowerCase() : null;
    if (!hex) continue;
    const altBaro = r.alt_baro ?? r.altitude;
    const onGround = altBaro === 'ground';
    const emergencyField = typeof r.emergency === 'string' ? r.emergency : 'none';
    const squawk = typeof r.squawk === 'string' ? r.squawk : null;
    out.push({
      hex,
      callsign: typeof r.flight === 'string' && r.flight.trim() ? r.flight.trim() : null,
      registration: typeof r.r === 'string' ? r.r : null,
      typeCode: typeof r.t === 'string' ? r.t : null,
      category: typeof r.category === 'string' ? r.category : null,
      lat: num(r.lat),
      lon: num(r.lon),
      altFt: onGround ? 0 : num(altBaro) ?? num(r.alt_geom),
      onGround,
      gsKt: num(r.gs) ?? num(r.speed),
      trackDeg: num(r.track) ?? num(r.true_heading) ?? num(r.mag_heading),
      vertRateFpm: num(r.baro_rate) ?? num(r.geom_rate) ?? num(r.vert_rate),
      squawk,
      emergency: (emergencyField !== 'none' && emergencyField !== '') || squawk === '7500' || squawk === '7600' || squawk === '7700',
      rssi: num(r.rssi),
      seenS: num(r.seen) ?? 0,
      seenPosS: num(r.seen_pos) ?? (legacy && num(r.lat) !== null ? num(r.seen) ?? 0 : 999),
    });
  }
  return { aircraft: out, messages };
}
