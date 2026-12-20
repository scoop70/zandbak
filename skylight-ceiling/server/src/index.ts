// SKYLIGHT CEILING – centrale server.
// Leest ADS-B (readsb/dump1090-fa/SBS/demo), berekent sterren-, planeet- en satellietposities
// en stuurt alles realtime via WebSockets naar de projector (/), bediening (/control) en status (/status).
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { ConfigStore } from './config.js';
import { logger } from './logger.js';
import { APP_ROOT, CLIENT_DIST, DATA_DIR, DEFAULT_CONFIG_PATH, VERSION, resolveAppPath } from './paths.js';
import { SourceManager } from './sources/manager.js';
import { Tracker } from './tracker.js';
import { Enricher } from './enrichment.js';
import { SatelliteTracker } from './satellites.js';
import { computeSky } from './astro.js';
import { MdnsResponder, lanAddresses } from './mdns.js';
import { runwaysNear } from './refdata.js';
import type { AircraftFrame, ClientHello, SatelliteFrame, ServerMessage, SkyFrame, SkylightConfig, StatusReport } from './shared/types.js';

// ---------- argumenten ----------
const args = process.argv.slice(2);
const argVal = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
if (args.includes('--help') || args.includes('-h')) {
  console.log(`SKYLIGHT CEILING ${VERSION}
Gebruik: node dist/server/index.js [opties]
  --config <pad>   configuratiebestand (standaard: config/skylight.json, of $SKYLIGHT_CONFIG)
  --port <nr>      poort overschrijven (standaard uit config, 80)
  --demo           demomodus forceren (geen hardware nodig)
  --no-mdns        geen <hostname>.local aankondigen`);
  process.exit(0);
}

const configPath = argVal('--config') ? path.resolve(argVal('--config')!) : DEFAULT_CONFIG_PATH;
const store = new ConfigStore(configPath);
const loadWarnings = store.load();
const cfg = (): SkylightConfig => store.get();

const applyLogging = (c: SkylightConfig) => logger.configure({ level: c.logging.level, file: c.logging.file ? resolveAppPath(c.logging.file) : null, maxSizeMB: c.logging.maxSizeMB, keepFiles: c.logging.keepFiles });
applyLogging(cfg());
const log = logger.scope('server');
log.info(`SKYLIGHT CEILING ${VERSION} start (${process.platform}, Node ${process.version})`);
log.info(`configuratie: ${configPath}`);
if (loadWarnings.length) log.warn(`${loadWarnings.length} waarschuwing(en) bij laden configuratie`);

const startedAt = new Date();
const enricher = new Enricher(cfg);
const tracker = new Tracker(cfg, enricher);
const sources = new SourceManager(cfg);
if (args.includes('--demo')) sources.setForceDemo(true);
const satellites = new SatelliteTracker(cfg);
let mdns: MdnsResponder | null = null;
let boundPort = 0;

// ---------- websocket-hub ----------
type Role = ClientHello['role'];
const clients = new Map<WebSocket, Role>();
let lastAircraft: AircraftFrame = { type: 'aircraft', ts: Date.now(), source: 'geen', aircraft: [] };
let lastSats: SatelliteFrame = { type: 'satellites', ts: Date.now(), satellites: [] };
let lastSky: SkyFrame = computeSky(cfg());
let msgRate = 0;
let lastMsgCount = 0;
let lastMsgTime = Date.now();

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerMessage, roles?: Role[]): void {
  const data = JSON.stringify(msg);
  for (const [ws, role] of clients) if (ws.readyState === WebSocket.OPEN && (!roles || roles.includes(role))) ws.send(data);
}

// ---------- periodieke taken ----------
let aircraftTimer: NodeJS.Timeout | null = null;
function startLoops(): void {
  if (aircraftTimer) clearInterval(aircraftTimer);
  aircraftTimer = setInterval(() => {
    const now = Date.now();
    const list = tracker.update(sources.snapshot(), now);
    lastAircraft = { type: 'aircraft', ts: now, source: sources.activeName, aircraft: list };
    broadcast(lastAircraft, ['projector', 'control']);
    const st = sources.status();
    const dt = (now - lastMsgTime) / 1000;
    if (dt >= 5) {
      msgRate = Math.max(0, (st.messagesTotal - lastMsgCount) / dt);
      lastMsgCount = st.messagesTotal;
      lastMsgTime = now;
    }
  }, cfg().source.pollIntervalMs);
}
setInterval(() => {
  lastSats = { type: 'satellites', ts: Date.now(), satellites: satellites.positions() };
  broadcast(lastSats, ['projector', 'control']);
}, 2000);
setInterval(() => {
  lastSky = computeSky(cfg());
  broadcast(lastSky, ['projector', 'control']);
}, 30_000);

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

function status(): StatusReport {
  const st = sources.status();
  const roleCount = (r: Role) => [...clients.values()].filter((x) => x === r).length;
  const c = cfg();
  const portPart = boundPort === 80 ? '' : `:${boundPort}`;
  const addrs = lanAddresses();
  return {
    version: VERSION,
    uptimeS: Math.round(process.uptime()),
    startedAt: startedAt.toISOString(),
    host: {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()} (${process.arch})`,
      node: process.version,
      addresses: addrs,
      urls: [...(c.server.mdns ? [`http://${c.server.hostname}.local${portPart}`] : []), ...addrs.map((a) => `http://${a}${portPart}`)],
    },
    configPath,
    source: {
      configured: c.source.type,
      active: st.name,
      connected: st.connected,
      lastMessageAgoS: st.lastDataAt ? Math.round((Date.now() - st.lastDataAt) / 100) / 10 : null,
      messagesPerSecond: Math.round(msgRate * 10) / 10,
      aircraftTotal: tracker.total,
      aircraftWithPosition: tracker.withPosition,
      maxRangeKm: Math.round(tracker.maxRangeSeenKm),
      detail: st.detail,
      error: st.error,
    },
    enrichment: { online: c.enrichment.online, ...enricher.stats(), lastError: enricher.lastError },
    satellites: { enabled: c.satellites.enabled, count: satellites.count, visible: satellites.visible, tleAgeH: satellites.tleAgeH !== null ? Math.round(satellites.tleAgeH * 10) / 10 : null, error: satellites.lastError },
    clients: { projector: roleCount('projector'), control: roleCount('control'), status: roleCount('status') },
    mdns: { enabled: c.server.mdns, name: `${c.server.hostname}.local`, error: mdns?.error ?? null },
    logs: logger.recent(150),
  };
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, version: VERSION });
});
app.get('/api/status', (_req, res) => {
  res.json(status());
});
app.get('/api/config', (_req, res) => {
  res.json(cfg());
});
app.patch('/api/config', (req, res) => {
  const r = store.update(req.body, 'bediening');
  res.json(r);
});
app.put('/api/config', (req, res) => {
  const r = store.replace(req.body, 'import');
  res.json(r);
});
app.get('/api/config/export', (_req, res) => {
  res.setHeader('content-disposition', `attachment; filename="skylight-config-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(cfg());
});
app.get('/api/backups', (_req, res) => {
  res.json(store.listBackups());
});
app.post('/api/backups', (req, res) => {
  res.json({ name: store.backup(String(req.body?.label ?? 'handmatig')) });
});
app.get('/api/backups/:name', (req, res) => {
  const p = store.backupPath(req.params.name);
  if (!p) {
    res.status(404).json({ error: 'niet gevonden' });
    return;
  }
  res.download(p);
});
app.post('/api/backups/:name/restore', (req, res) => {
  try {
    res.json(store.restore(req.params.name));
  } catch (e) {
    res.status(404).json({ error: (e as Error).message });
  }
});
app.get('/api/logs', (req, res) => {
  res.type('text/plain').send(logger.recent(Math.min(500, Number(req.query.n) || 200)).join('\n'));
});
app.get('/api/aircraft', (_req, res) => {
  res.json(lastAircraft);
});
// GIS-export van de actuele situatie (EPSG:4326, [lon, lat])
app.get('/api/aircraft.geojson', (_req, res) => {
  res.json({
    type: 'FeatureCollection',
    features: lastAircraft.aircraft.flatMap((a) => {
      const props = { hex: a.hex, callsign: a.callsign, type: a.typeCode, alt_ft: a.altFt, gs_kt: a.gsKt, track: a.trackDeg, distance_km: a.distanceKm, origin: a.route?.origin?.icao ?? null, destination: a.route?.destination?.icao ?? null };
      const f: object[] = [{ type: 'Feature', id: a.hex, properties: props, geometry: { type: 'Point', coordinates: [a.lon, a.lat, a.altFt !== null ? Math.round(a.altFt * 0.3048) : 0] } }];
      if (a.trail.length > 1) f.push({ type: 'Feature', id: `${a.hex}-trail`, properties: { ...props, kind: 'trail' }, geometry: { type: 'LineString', coordinates: a.trail.map((p) => [p[1], p[0], Math.round(p[2] * 0.3048)]) } });
      return f;
    }),
  });
});
app.get('/api/sky/catalog', (_req, res) => {
  res.setHeader('cache-control', 'public, max-age=86400');
  res.sendFile(path.join(DATA_DIR, 'sky-catalog.json'));
});
app.get('/api/runways.geojson', (_req, res) => {
  const c = cfg();
  const list = runwaysNear(c.location.lat, c.location.lon, Math.min(400, c.display.rangeKm * 1.3));
  res.json({
    type: 'FeatureCollection',
    features: list.map((r) => ({ type: 'Feature', properties: { airport: r.airport, ident: r.ident, width_ft: r.widthFt }, geometry: { type: 'LineString', coordinates: r.coords.map(([la, lo]) => [lo, la]) } })),
  });
});
app.post('/api/command', (req, res) => {
  const { command, value } = req.body ?? {};
  if (!['highlight', 'testPattern', 'reload', 'identify'].includes(command)) {
    res.status(400).json({ error: 'onbekend commando' });
    return;
  }
  broadcast({ type: 'command', command, value: value ?? null });
  res.json({ ok: true });
});
app.post('/api/source/restart', async (_req, res) => {
  await sources.start();
  res.json({ ok: true, active: sources.activeName });
});
app.post('/api/satellites/refresh', async (_req, res) => {
  await satellites.refresh();
  res.json({ ok: true, count: satellites.count, error: satellites.lastError });
});

// statische client (gebouwd door Vite) + SPA-routes
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
  const indexHtml = path.join(CLIENT_DIST, 'index.html');
  app.get(['/', '/control', '/status', '/control/*rest', '/status/*rest'], (_req, res) => {
    res.setHeader('cache-control', 'no-cache');
    res.sendFile(indexHtml);
  });
} else {
  app.get('/', (_req, res) => {
    res.type('text/plain').send(`Client niet gebouwd. Voer 'npm run build' uit in ${APP_ROOT} (of gebruik 'npm run dev').`);
  });
}
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  log.error('API-fout', err);
  res.status(500).json({ error: err.message });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  clients.set(ws, 'projector');
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(String(data));
      if (msg.type === 'hello' && ['projector', 'control', 'status'].includes(msg.role)) {
        clients.set(ws, msg.role);
        log.info(`${msg.role} verbonden (${req.socket.remoteAddress})`);
        send(ws, { type: 'hello', role: msg.role, version: VERSION });
        send(ws, { type: 'config', config: cfg() });
        send(ws, lastSky);
        send(ws, lastSats);
        send(ws, lastAircraft);
      } else if (msg.type === 'command') {
        broadcast({ type: 'command', command: msg.command, value: msg.value ?? null });
      }
    } catch {
      /* negeer ongeldige berichten */
    }
  });
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
});
// dode verbindingen opruimen (bijv. iPhone in slaapstand)
setInterval(() => {
  for (const ws of clients.keys()) {
    if ((ws as WebSocket & { alive?: boolean }).alive === false) {
      ws.terminate();
      clients.delete(ws);
      continue;
    }
    (ws as WebSocket & { alive?: boolean }).alive = false;
    ws.ping();
  }
}, 20_000);
wss.on('connection', (ws) => ws.on('pong', () => ((ws as WebSocket & { alive?: boolean }).alive = true)));

// ---------- reageren op configuratiewijzigingen ----------
store.on('change', (next: SkylightConfig, prev: SkylightConfig) => {
  applyLogging(next);
  broadcast({ type: 'config', config: next });
  const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  if (changed(next.source, prev.source) || changed(next.location, prev.location) || (next.source.type === 'auto' || next.source.type === 'demo') && next.display.rangeKm !== prev.display.rangeKm && sources.activeName === 'demo') {
    log.info('bron/locatie gewijzigd – bron wordt herstart');
    void sources.start();
    if (next.source.pollIntervalMs !== prev.source.pollIntervalMs) startLoops();
  }
  if (changed(next.location, prev.location) || next.display.language !== prev.display.language) {
    lastSky = computeSky(next);
    broadcast(lastSky);
  }
  if (next.satellites.enabled && (!prev.satellites.enabled || changed(next.satellites.tleUrls, prev.satellites.tleUrls))) void satellites.refresh();
  if (changed(next.server, prev.server)) log.warn('serverinstellingen (poort/hostnaam/mDNS) gelden na een herstart van Skylight');
});

// ---------- starten ----------
function listen(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      reject(e);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, cfg().server.host);
  });
}

async function main(): Promise<void> {
  const c = cfg();
  const wanted = argVal('--port') ? Number(argVal('--port')) : Number(process.env.PORT) || c.server.port;
  try {
    boundPort = await listen(wanted);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    const why = err.code === 'EACCES' ? 'geen rechten voor deze poort (poort < 1024 vereist beheerrechten/capability)' : err.code === 'EADDRINUSE' ? 'poort al in gebruik' : err.message;
    log.warn(`poort ${wanted} niet beschikbaar: ${why} – uitwijken naar ${c.server.fallbackPort}`);
    boundPort = await listen(c.server.fallbackPort);
  }
  const portPart = boundPort === 80 ? '' : `:${boundPort}`;
  log.info(`luistert op poort ${boundPort}`);
  if (c.server.mdns && !args.includes('--no-mdns')) {
    mdns = new MdnsResponder(c.server.hostname, boundPort);
    mdns.start();
  }
  for (const a of lanAddresses()) log.info(`  projector: http://${a}${portPart}/   bediening: http://${a}${portPart}/control   status: http://${a}${portPart}/status`);
  await sources.start();
  startLoops();
  void satellites.start().catch((e) => log.warn('satellieten starten mislukt', e));
}

function shutdown(sig: string): void {
  log.info(`${sig} ontvangen – afsluiten`);
  enricher.flush();
  sources.stop();
  satellites.stop();
  mdns?.stop();
  for (const ws of clients.keys()) ws.close(1001, 'server stopt');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (e) => log.error('onverwachte fout', e));
process.on('unhandledRejection', (e) => log.error('onafgehandelde promise', e));

main().catch((e) => {
  log.error('starten mislukt', e);
  process.exit(1);
});
