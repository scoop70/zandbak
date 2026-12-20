import type { AirportRef } from '../shared/types.js';

/** Ruwe toestelgegevens zoals een bron (decoder) ze levert. */
export interface RawAircraft {
  hex: string;
  callsign?: string | null;
  registration?: string | null;
  typeCode?: string | null;
  category?: string | null;
  lat?: number | null;
  lon?: number | null;
  altFt?: number | null;
  onGround?: boolean;
  gsKt?: number | null;
  trackDeg?: number | null;
  vertRateFpm?: number | null;
  squawk?: string | null;
  emergency?: boolean;
  rssi?: number | null;
  seenS: number; // seconden sinds laatste bericht
  seenPosS: number; // seconden sinds laatste positie
  demo?: { origin: AirportRef | null; destination: AirportRef | null };
}

export interface SourceStatus {
  connected: boolean;
  detail: string;
  error: string | null;
  messagesTotal: number;
  lastDataAt: number | null;
}

export interface AircraftSource {
  readonly name: string;
  start(): void;
  stop(): void;
  status(): SourceStatus;
  /** Huidige toestellen; wordt elke seconde opgevraagd. */
  snapshot(): RawAircraft[];
}

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : null);
