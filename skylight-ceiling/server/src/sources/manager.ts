// Kiest en beheert de actieve bron. In 'auto' worden achtereenvolgens geprobeerd:
// 1) aircraft.json (readsb / dump1090-fa / tar1090), 2) SBS op poort 30003, 3) demo (indien toegestaan).
// Zolang demo actief is, wordt elke minuut opnieuw naar een echte decoder gezocht.
import type { SkylightConfig } from '../shared/types.js';
import type { AircraftSource, RawAircraft, SourceStatus } from './types.js';
import { ReadsbJsonSource } from './readsb.js';
import { SbsSource } from './sbs.js';
import { DemoSource } from './demo.js';
import { logger } from '../logger.js';

const log = logger.scope('bronnen');

export class SourceManager {
  private src: AircraftSource | null = null;
  private probeTimer: NodeJS.Timeout | null = null;
  private lastError: string | null = null;
  private forceDemo = false;

  constructor(private cfg: () => SkylightConfig) {}

  get activeName(): string {
    return this.src?.name ?? 'geen';
  }

  setForceDemo(v: boolean): void {
    this.forceDemo = v;
  }

  async start(): Promise<void> {
    this.stop();
    const c = this.cfg();
    const type = this.forceDemo ? 'demo' : c.source.type;
    log.info(`bron: ${type}`);
    if (type === 'demo') return this.use(this.demo());
    if (type === 'readsb') return this.use(new ReadsbJsonSource(c.source.readsbPaths, c.source.pollIntervalMs));
    if (type === 'sbs') return this.use(new SbsSource(c.source.sbsHost, c.source.sbsPort, c.source.aircraftTimeoutS));
    await this.autoSelect();
    this.probeTimer = setInterval(() => {
      if (this.src?.name === 'demo' || !this.src?.status().connected) void this.autoSelect();
    }, 60_000);
  }

  stop(): void {
    if (this.probeTimer) clearInterval(this.probeTimer);
    this.probeTimer = null;
    this.src?.stop();
    this.src = null;
  }

  private demo(): DemoSource {
    const c = this.cfg();
    return new DemoSource(c.location.lat, c.location.lon, c.display.rangeKm);
  }

  private use(s: AircraftSource): void {
    if (this.src && this.src !== s) this.src.stop();
    this.src = s;
    s.start();
  }

  private async autoSelect(): Promise<void> {
    const c = this.cfg();
    const json = new ReadsbJsonSource(c.source.readsbPaths, c.source.pollIntervalMs);
    const found = await json.probe();
    if (found) {
      if (this.src?.name !== 'readsb-json') {
        log.info(`auto: decoder gevonden via ${found}`);
        this.use(json);
      }
      return;
    }
    if (await SbsSource.probe(c.source.sbsHost, c.source.sbsPort)) {
      if (this.src?.name !== 'sbs') {
        log.info(`auto: SBS-feed gevonden op ${c.source.sbsHost}:${c.source.sbsPort}`);
        this.use(new SbsSource(c.source.sbsHost, c.source.sbsPort, c.source.aircraftTimeoutS));
      }
      return;
    }
    this.lastError = 'geen ADS-B-decoder gevonden (readsb/dump1090-fa/SBS)';
    if (c.source.demoFallback) {
      if (this.src?.name !== 'demo') {
        log.warn(`${this.lastError} – demomodus actief tot een decoder beschikbaar is`);
        this.use(this.demo());
      }
    } else if (!this.src) {
      log.warn(this.lastError);
    }
  }

  snapshot(): RawAircraft[] {
    return this.src?.snapshot() ?? [];
  }

  status(): SourceStatus & { name: string } {
    const s = this.src?.status() ?? { connected: false, detail: 'geen bron actief', error: this.lastError, messagesTotal: 0, lastDataAt: null };
    return { ...s, name: this.activeName, error: s.error ?? (this.src?.name === 'demo' && this.cfg().source.type === 'auto' ? this.lastError : null) };
  }
}
