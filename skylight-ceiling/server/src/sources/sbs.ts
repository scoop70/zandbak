// Bron: SBS/BaseStation-tekstformaat (TCP, standaard poort 30003).
// Geleverd door readsb, dump1090-fa, dump1090 (Windows-builds), Virtual Radar Server-feeds, enz.
import net from 'node:net';
import type { AircraftSource, RawAircraft, SourceStatus } from './types.js';
import { num } from './types.js';
import { logger } from '../logger.js';

const log = logger.scope('bron:sbs');

interface Track extends Omit<RawAircraft, 'seenS' | 'seenPosS'> {
  lastMsg: number;
  lastPos: number;
}

export class SbsSource implements AircraftSource {
  readonly name = 'sbs';
  private sock: net.Socket | null = null;
  private buf = '';
  private tracks = new Map<string, Track>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = true;
  private st: SourceStatus = { connected: false, detail: '', error: null, messagesTotal: 0, lastDataAt: null };

  constructor(private host: string, private port: number, private timeoutS: number) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.sock?.destroy();
    this.sock = null;
  }

  status(): SourceStatus {
    return this.st;
  }

  /** Eenmalige test of er iets luistert op host:poort. */
  static probe(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
    return new Promise((resolve) => {
      const s = net.connect({ host, port });
      const done = (ok: boolean) => { s.destroy(); resolve(ok); };
      s.setTimeout(timeoutMs, () => done(false));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
  }

  private connect(): void {
    if (this.stopped) return;
    this.st = { ...this.st, detail: `verbinden met ${this.host}:${this.port}…` };
    const s = net.connect({ host: this.host, port: this.port });
    this.sock = s;
    s.setEncoding('latin1');
    s.setKeepAlive(true, 10_000);
    s.on('connect', () => {
      log.info(`verbonden met ${this.host}:${this.port}`);
      this.st = { ...this.st, connected: true, detail: `${this.host}:${this.port}`, error: null };
    });
    s.on('data', (chunk: string) => {
      this.buf += chunk;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) this.handleLine(line);
      }
      if (this.buf.length > 65536) this.buf = '';
    });
    const retry = (why: string) => {
      if (this.sock !== s) return;
      this.sock = null;
      if (this.st.connected) log.warn(`verbinding verbroken (${why}), opnieuw over 5 s`);
      this.st = { ...this.st, connected: false, error: why };
      if (!this.stopped) this.reconnectTimer = setTimeout(() => this.connect(), 5000);
    };
    s.on('error', (e) => retry(e.message));
    s.on('close', () => retry('gesloten'));
  }

  /** MSG,type,sess,aircraftId,HEX,flightId,dateGen,timeGen,dateLog,timeLog,callsign,alt,gs,track,lat,lon,vrate,squawk,alert,emerg,spi,onGround */
  handleLine(line: string): void {
    const f = line.split(',');
    if (f[0] !== 'MSG' || f.length < 11) return;
    const hex = f[4]?.trim().toLowerCase();
    if (!hex) return;
    const now = Date.now();
    this.st.messagesTotal++;
    this.st.lastDataAt = now;
    let t = this.tracks.get(hex);
    if (!t) {
      t = { hex, lastMsg: now, lastPos: 0 };
      this.tracks.set(hex, t);
    }
    t.lastMsg = now;
    const cs = f[10]?.trim();
    if (cs) t.callsign = cs;
    const alt = num(f[11]);
    if (alt !== null) t.altFt = alt;
    const gs = num(f[12]);
    if (gs !== null) t.gsKt = gs;
    const trk = num(f[13]);
    if (trk !== null) t.trackDeg = trk;
    const lat = num(f[14]), lon = num(f[15]);
    if (lat !== null && lon !== null) {
      t.lat = lat;
      t.lon = lon;
      t.lastPos = now;
    }
    const vr = num(f[16]);
    if (vr !== null) t.vertRateFpm = vr;
    const sq = f[17]?.trim();
    if (sq) t.squawk = sq;
    if (f[19]?.trim()) t.emergency = f[19].trim() === '-1' || f[19].trim() === '1' || ['7500', '7600', '7700'].includes(t.squawk ?? '');
    if (f[21]?.trim()) t.onGround = f[21].trim() === '-1' || f[21].trim() === '1';
  }

  snapshot(): RawAircraft[] {
    const now = Date.now();
    const out: RawAircraft[] = [];
    for (const [hex, t] of this.tracks) {
      const age = (now - t.lastMsg) / 1000;
      if (age > this.timeoutS) {
        this.tracks.delete(hex);
        continue;
      }
      const { lastMsg, lastPos, ...rest } = t;
      out.push({ ...rest, seenS: age, seenPosS: lastPos ? (now - lastPos) / 1000 : 999 });
    }
    return out;
  }
}
