// Gedeelde types tussen server en client (client importeert alleen types + pure functies).

export type SourceType = 'auto' | 'readsb' | 'sbs' | 'demo';
export type Projection = 'range' | 'sky';
export type LabelMode = 'full' | 'compact' | 'callsign' | 'off';
export type Units = 'metric' | 'imperial' | 'aviation';
export type Theme = 'night' | 'red' | 'day';
export type Language = 'nl' | 'en';

export interface Layers {
  aircraft: boolean;
  labels: boolean;
  trails: boolean;
  rings: boolean;
  compass: boolean;
  stars: boolean;
  starNames: boolean;
  constellations: boolean;
  planets: boolean;
  moon: boolean;
  sun: boolean;
  satellites: boolean;
  runways: boolean;
  clock: boolean;
  infoPanel: boolean;
}

export interface Calibration {
  offsetX: number; // pixels
  offsetY: number; // pixels
  scale: number; // 1 = cirkel past in het kortste schermformaat
  aspect: number; // correctie voor niet-vierkante pixels / schuine projectie (1 = geen)
}

export interface DisplayConfig {
  projection: Projection;
  rangeKm: number;
  mirror: boolean; // true = plafondweergave (oost links, zoals je omhoog kijkt)
  rotationDeg: number; // uitlijning noord t.o.v. kamer
  brightness: number; // 0.1 – 1.5
  labelMode: LabelMode;
  labelScale: number;
  iconScale: number;
  units: Units;
  theme: Theme;
  language: Language;
  trailSeconds: number;
  starMagLimit: number;
  minAltitudeFt: number;
  maxAltitudeFt: number;
  hideGroundTraffic: boolean;
  realisticDaylight: boolean; // sterren vervagen overdag
  layers: Layers;
  calibration: Calibration;
}

export interface LocationConfig {
  name: string;
  lat: number;
  lon: number;
  altitudeM: number;
  timezone: string; // IANA, leeg = automatisch
}

export interface SkylightConfig {
  version: number;
  location: LocationConfig;
  server: {
    port: number;
    fallbackPort: number;
    host: string;
    hostname: string; // wordt <hostname>.local via mDNS
    mdns: boolean;
  };
  source: {
    type: SourceType;
    readsbPaths: string[]; // bestanden of URL's naar aircraft.json
    sbsHost: string;
    sbsPort: number;
    pollIntervalMs: number;
    aircraftTimeoutS: number;
    demoFallback: boolean;
  };
  enrichment: {
    online: boolean;
    apiBase: string;
    cacheDays: number;
    routePlausibility: boolean;
  };
  satellites: {
    enabled: boolean;
    tleUrls: string[];
    refreshHours: number;
    minElevationDeg: number;
    onlySunlit: boolean;
    maxCount: number;
  };
  display: DisplayConfig;
  logging: {
    level: 'debug' | 'info' | 'warn' | 'error';
    file: string;
    maxSizeMB: number;
    keepFiles: number;
  };
  backup: {
    dir: string;
    keep: number;
    autoOnChange: boolean;
  };
}

export interface AirportRef {
  icao: string;
  iata: string;
  name: string;
  city: string;
  lat: number;
  lon: number;
  tz: string | null;
}

export interface RouteInfo {
  origin: AirportRef | null;
  destination: AirportRef | null;
  plausible: boolean;
  source: 'adsbdb' | 'demo' | 'cache';
}

/** [lat, lon, altFt, epoch ms] */
export type TrailPoint = [number, number, number, number];

export interface Aircraft {
  hex: string;
  callsign: string | null;
  registration: string | null;
  typeCode: string | null;
  typeName: string | null;
  category: string | null; // ADS-B emitter category, bv. A3
  lat: number;
  lon: number;
  altFt: number | null; // barometrisch, anders geometrisch
  onGround: boolean;
  gsKt: number | null;
  trackDeg: number | null;
  vertRateFpm: number | null;
  squawk: string | null;
  emergency: boolean;
  rssi: number | null;
  seenPosS: number; // seconden sinds laatste positie (op moment van snapshot)
  // afgeleid t.o.v. waarnemer
  distanceKm: number;
  bearingDeg: number;
  elevationDeg: number;
  route: RouteInfo | null;
  distToGoKm: number | null;
  etaMs: number | null; // epoch ms
  trail: TrailPoint[];
  demo?: boolean;
}

export interface AircraftFrame {
  type: 'aircraft';
  ts: number;
  source: string;
  aircraft: Aircraft[];
}

export interface SatellitePos {
  id: string;
  name: string;
  azDeg: number;
  elDeg: number;
  rangeKm: number;
  sunlit: boolean;
  azRateDegS: number; // voor interpolatie op de client
  elRateDegS: number;
}

export interface SatelliteFrame {
  type: 'satellites';
  ts: number;
  satellites: SatellitePos[];
}

export interface BodyPos {
  id: 'sun' | 'moon' | 'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn';
  name: string;
  azDeg: number;
  elDeg: number;
  mag: number | null;
  phase?: number; // maan: verlichte fractie 0..1
  phaseAngleDeg?: number; // maan: 0 = nieuw, 180 = vol
  waxing?: boolean;
}

export interface SkyFrame {
  type: 'sky';
  ts: number;
  bodies: BodyPos[];
  sunElDeg: number;
}

export interface ConfigMessage {
  type: 'config';
  config: SkylightConfig;
}

export interface CommandMessage {
  type: 'command';
  command: 'highlight' | 'testPattern' | 'reload' | 'identify';
  value?: string | boolean | null;
}

export type ServerMessage = AircraftFrame | SatelliteFrame | SkyFrame | ConfigMessage | CommandMessage | { type: 'hello'; role: string; version: string };

export interface ClientHello {
  type: 'hello';
  role: 'projector' | 'control' | 'status';
}

export interface StatusReport {
  version: string;
  uptimeS: number;
  startedAt: string;
  host: { hostname: string; platform: string; node: string; addresses: string[]; urls: string[] };
  configPath: string;
  source: {
    configured: SourceType;
    active: string;
    connected: boolean;
    lastMessageAgoS: number | null;
    messagesPerSecond: number;
    aircraftTotal: number;
    aircraftWithPosition: number;
    maxRangeKm: number;
    detail: string;
    error: string | null;
  };
  enrichment: { online: boolean; cached: number; pending: number; lastError: string | null };
  satellites: { enabled: boolean; count: number; visible: number; tleAgeH: number | null; error: string | null };
  clients: { projector: number; control: number; status: number };
  mdns: { enabled: boolean; name: string; error: string | null };
  logs: string[];
}
