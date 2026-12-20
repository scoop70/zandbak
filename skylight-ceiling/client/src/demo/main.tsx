// Browserdemo van SKYLIGHT CEILING: draait volledig in de pagina (geen server, geen hardware).
// Hergebruikt de echte renderer, vluchtsimulator, tracker en hemelberekening.
import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import { Renderer, loaders } from '../projector/render';
import { DemoSource } from '../../../server/src/sources/demo';
import { Tracker } from '../../../server/src/tracker';
import { computeSky } from '../../../server/src/astro';
import type { Enricher } from '../../../server/src/enrichment';
import type { DisplayConfig, SkylightConfig, Layers } from '../../../server/src/shared/types';
import { runwaysNear } from './refdata-browser';
import catalog from '../../../server/data/sky-catalog.json';
import data from './demo-data.json';
import '../styles.css';
import './demo.css';

type Preset = (typeof data.presets)[number];
const PRESETS = data.presets as Preset[];

const DISPLAY: DisplayConfig = {
  projection: 'range', rangeKm: 40, mirror: true, rotationDeg: 0, brightness: 1, labelMode: 'full', labelScale: 1, iconScale: 1,
  units: 'aviation', theme: 'night', language: 'nl', trailSeconds: 120, starMagLimit: 4.8, minAltitudeFt: 0, maxAltitudeFt: 60000,
  hideGroundTraffic: true, realisticDaylight: false,
  layers: { aircraft: true, labels: true, trails: true, rings: true, compass: true, stars: true, starNames: true, constellations: true, planets: true, moon: true, sun: true, satellites: false, runways: true, clock: false, infoPanel: false },
  calibration: { offsetX: 0, offsetY: 0, scale: 1, aspect: 1 },
};

interface Settings { preset: string; display: DisplayConfig; }
const KEY = 'skylight-demo-v1';

function loadSettings(): Settings {
  // op een telefoon standaard compacte labels
  const fallback: Settings = { preset: 'ams', display: { ...DISPLAY, labelMode: innerWidth < 700 ? 'compact' : 'full' } };
  try {
    const hot = (window as unknown as { claude?: { hot?: { data?: Settings } } }).claude?.hot?.data;
    const saved = hot?.display ? hot : JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved?.display) return { preset: saved.preset ?? 'ams', display: { ...DISPLAY, ...saved.display, layers: { ...DISPLAY.layers, ...saved.display.layers }, calibration: DISPLAY.calibration } };
  } catch { /* geen opslag beschikbaar */ }
  return fallback;
}

function makeConfig(s: Settings): SkylightConfig {
  const p = PRESETS.find((x) => x.id === s.preset) ?? PRESETS[0];
  return {
    location: { name: p.name, lat: p.lat, lon: p.lon, altitudeM: 5, timezone: p.tz },
    display: s.display,
    source: { aircraftTimeoutS: 60 },
    enrichment: { routePlausibility: true },
  } as unknown as SkylightConfig;
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [s, setS] = useState<Settings>(loadSettings);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const sRef = useRef(s);
  const engine = useRef<{ r: Renderer; restart: () => void } | null>(null);

  // instellingen bewaren (deze browser) en doorgeven bij een nieuwe versie van de pagina
  useEffect(() => {
    sRef.current = s;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* negeer */ }
    const r = engine.current?.r;
    if (r) {
      const prev = r.cfg;
      r.cfg = makeConfig(s);
      applyTheme(canvasRef.current!, s.display);
      // nieuwe plek of ander bereik: verkeer opnieuw opbouwen
      if (prev?.location.name !== r.cfg.location.name || prev?.display.rangeKm !== r.cfg.display.rangeKm) engine.current!.restart();
    }
  }, [s]);
  useEffect(() => {
    (window as unknown as { claude?: { hot?: { snapshot?: (f: () => unknown) => void } } }).claude?.hot?.snapshot?.(() => sRef.current);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    let cfg = makeConfig(sRef.current);
    loaders.catalog = () => Promise.resolve(catalog);
    loaders.runways = () => {
      const c = engine.current?.r.cfg ?? cfg;
      return Promise.resolve({
        type: 'FeatureCollection',
        features: runwaysNear(c.location.lat, c.location.lon, Math.min(400, c.display.rangeKm * 1.3)).map((rw) => ({
          type: 'Feature', properties: { airport: rw.airport, ident: rw.ident, width_ft: rw.widthFt }, geometry: { type: 'LineString', coordinates: rw.coords.map(([la, lo]) => [lo, la]) },
        })),
      });
    };
    const r = new Renderer(canvas);
    r.resize();
    r.cfg = cfg;
    r.connected = true;
    r.sourceName = 'browser';
    applyTheme(canvas, cfg.display);

    const noEnrich = { lookup: () => ({ info: null, origin: null, destination: null, hasRoute: false }) } as unknown as Enricher;
    let src: DemoSource;
    let tracker: Tracker;
    const restart = () => {
      src?.stop();
      cfg = r.cfg!;
      src = new DemoSource(cfg.location.lat, cfg.location.lon, Math.max(cfg.display.rangeKm, 30));
      tracker = new Tracker(() => r.cfg!, noEnrich);
      src.start();
      r.sky = computeSky(r.cfg!);
    };
    engine.current = { r, restart };
    restart();
    const tick = () => {
      const now = Date.now();
      r.aircraft = tracker.update(src.snapshot(), now);
      r.aircraftTs = now;
      setCount(r.aircraft.length);
    };
    tick();
    const t1 = setInterval(tick, 1000);
    const t2 = setInterval(() => (r.sky = computeSky(r.cfg!)), 30_000);
    let raf = 0;
    const loop = () => { r.draw(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    const onResize = () => r.resize();
    addEventListener('resize', onResize);
    return () => { clearInterval(t1); clearInterval(t2); cancelAnimationFrame(raf); removeEventListener('resize', onResize); src.stop(); };
  }, []);

  const d = s.display;
  const set = (p: Partial<DisplayConfig>) => setS((o) => ({ ...o, display: { ...o.display, ...p } }));
  const layer = (k: keyof Layers, v: boolean) => setS((o) => ({ ...o, display: { ...o.display, layers: { ...o.display.layers, [k]: v } } }));
  const place = PRESETS.find((p) => p.id === s.preset) ?? PRESETS[0];

  return (
    <>
      <canvas ref={canvasRef} className="projector" onClick={() => open && setOpen(false)} />
      <div className="red-overlay" />
      <div className="demo-bar">
        <div>
          <strong>Skylight</strong> <span className="muted">· {place.name} · {count} toestellen</span>
          <div className="demo-note">Demo met gesimuleerde vluchten</div>
        </div>
        <button className="demo-btn" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Sluiten' : 'Instellingen'}</button>
      </div>
      {open && (
        <div className="sheet" role="dialog" aria-label="Instellingen">
          <h2>Locatie</h2>
          <div className="seg wrap">{PRESETS.map((p) => <button key={p.id} className={p.id === s.preset ? 'on' : ''} onClick={() => setS((o) => ({ ...o, preset: p.id }))}>{p.name}</button>)}</div>
          <h2>Projectie</h2>
          <Seg value={d.projection} opts={[['range', 'Afstand'], ['sky', 'Hemel']]} on={(v) => set({ projection: v as DisplayConfig['projection'] })} />
          <Slider label="Bereik" value={d.rangeKm} min={10} max={150} step={5} unit=" km" on={(v) => set({ rangeKm: v })} />
          <Slider label="Helderheid" value={d.brightness} min={0.2} max={1.5} step={0.05} pct on={(v) => set({ brightness: v })} />
          <h2>Labels</h2>
          <Seg value={d.labelMode} opts={[['full', 'Volledig'], ['compact', 'Compact'], ['callsign', 'Callsign'], ['off', 'Uit']]} on={(v) => set({ labelMode: v as DisplayConfig['labelMode'] })} />
          <Slider label="Tekstgrootte" value={d.labelScale} min={0.6} max={2} step={0.05} pct on={(v) => set({ labelScale: v })} />
          <h2>Thema en eenheden</h2>
          <Seg value={d.theme} opts={[['night', 'Nacht'], ['red', 'Rood'], ['day', 'Dag']]} on={(v) => set({ theme: v as DisplayConfig['theme'] })} />
          <Seg value={d.units} opts={[['aviation', 'ft · kt · NM'], ['metric', 'm · km/h · km'], ['imperial', 'ft · mph · mi']]} on={(v) => set({ units: v as DisplayConfig['units'] })} />
          <h2>Lagen</h2>
          {([['mirror', 'Plafondweergave (oost links)']] as const).map(([k, l]) => <Tog key={k} label={l} value={d.mirror} on={(v) => set({ mirror: v })} />)}
          {([['labels', 'Labels'], ['trails', 'Sporen'], ['runways', 'Banen'], ['rings', 'Afstandsringen'], ['stars', 'Sterren'], ['constellations', 'Sterrenbeelden'], ['starNames', 'Namen sterren/planeten'], ['moon', 'Maan'], ['clock', 'Klok']] as [keyof Layers, string][]).map(([k, l]) => <Tog key={k} label={l} value={d.layers[k]} on={(v) => layer(k, v)} />)}
          <div className="row" style={{ marginTop: 14 }}>
            <button onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>Volledig scherm</button>
            <button className="ghost" onClick={() => setS({ preset: s.preset, display: DISPLAY })}>Standaard</button>
          </div>
          <p className="hint">Dit is een demo die alleen in de browser draait: vluchten, routes en tijden zijn gesimuleerd. Sterren, planeten, maan en vliegveldbanen zijn echt voor de gekozen plek en het huidige moment. Satellieten zitten alleen in de serverversie.</p>
        </div>
      )}
    </>
  );
}

function applyTheme(canvas: HTMLCanvasElement, d: DisplayConfig) {
  canvas.style.filter = d.theme === 'red' ? `grayscale(1) brightness(${d.brightness})` : `brightness(${d.brightness})`;
  document.body.classList.toggle('theme-red', d.theme === 'red');
}

function Seg({ value, opts, on }: { value: string; opts: [string, string][]; on: (v: string) => void }) {
  return <div className="seg">{opts.map(([v, l]) => <button key={v} className={v === value ? 'on' : ''} onClick={() => on(v)}>{l}</button>)}</div>;
}
function Tog({ label, value, on }: { label: string; value: boolean; on: (v: boolean) => void }) {
  return <label className="toggle"><span>{label}</span><input type="checkbox" checked={value} onChange={(e) => on(e.target.checked)} /><i /></label>;
}
function Slider({ label, value, min, max, step, unit = '', pct, on }: { label: string; value: number; min: number; max: number; step: number; unit?: string; pct?: boolean; on: (v: number) => void }) {
  return (
    <label className="slider">
      <span>{label}<b>{pct ? `${Math.round(value * 100)}%` : `${value}${unit}`}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => on(Number(e.target.value))} />
    </label>
  );
}

document.body.dataset.page = 'projector';
createRoot(document.getElementById('root')!).render(<App />);
