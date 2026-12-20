// Bediening (/control) – geoptimaliseerd voor iPhone/iPad (toevoegen aan beginscherm = app-gevoel).
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, useLive } from '../lib/socket';
import { fmtAlt, fmtDist, fmtSpeed } from '../lib/format';
import type { SkylightConfig, Layers } from '../../../server/src/shared/types';

type Tab = 'view' | 'layers' | 'aircraft' | 'calibrate' | 'system';
type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function deepMerge<T>(a: T, b: DeepPartial<T>): T {
  const out = { ...a } as Record<string, unknown>;
  for (const [k, v] of Object.entries(b as object)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge((a as Record<string, unknown>)[k], v as never) : v;
  }
  return out as T;
}

const LAYER_LABELS: [keyof Layers, string][] = [
  ['aircraft', 'Vliegtuigen'], ['labels', 'Labels'], ['trails', 'Sporen'], ['runways', 'Start-/landingsbanen'],
  ['rings', 'Afstandsringen'], ['compass', 'Kompas'], ['stars', 'Sterren'], ['starNames', 'Namen sterren/planeten'],
  ['constellations', 'Sterrenbeelden'], ['planets', 'Planeten'], ['moon', 'Maan'], ['sun', 'Zon'],
  ['satellites', 'Satellieten'], ['clock', 'Klok'], ['infoPanel', 'Inforegel'],
];

export default function Control() {
  const [live, sock] = useLive('control');
  const [cfg, setCfg] = useState<SkylightConfig | null>(null);
  const [tab, setTab] = useState<Tab>('view');
  const [toast, setToast] = useState<string | null>(null);
  const lastEdit = useRef(0);
  const pending = useRef<DeepPartial<SkylightConfig>>({});
  const timer = useRef<number>(0);

  useEffect(() => {
    if (live.config && Date.now() - lastEdit.current > 1200) setCfg(live.config);
  }, [live.config]);

  const flash = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2500);
  };

  const change = (p: DeepPartial<SkylightConfig>, immediate = false) => {
    if (!cfg) return;
    lastEdit.current = Date.now();
    setCfg(deepMerge(cfg, p));
    pending.current = deepMerge(pending.current as SkylightConfig, p);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const body = pending.current;
      pending.current = {};
      try {
        const r = await api<{ warnings: string[] }>('/api/config', { method: 'PATCH', json: body });
        if (r.warnings.length) flash(r.warnings[0]);
      } catch (e) {
        flash(`Opslaan mislukt: ${(e as Error).message}`);
      }
    }, immediate ? 0 : 350);
  };
  const disp = (p: DeepPartial<SkylightConfig['display']>, immediate = false) => change({ display: p }, immediate);

  if (!cfg) return <div className="ctl"><div className="ctl-loading">{live.connected ? 'Laden…' : 'Verbinden met Skylight…'}</div></div>;
  const d = cfg.display;
  const ac = live.aircraft?.aircraft ?? [];

  return (
    <div className="ctl">
      <header className="ctl-head">
        <div>
          <div className="ctl-title">Skylight</div>
          <div className="ctl-sub">
            <span className={`dot ${live.connected ? 'ok' : 'bad'}`} /> {live.connected ? `${ac.length} toestellen · ${live.satellites?.satellites.length ?? 0} satellieten` : 'geen verbinding'}
            {live.aircraft?.source === 'demo' && <span className="pill">demo</span>}
          </div>
        </div>
        <button className="ghost" onClick={() => sock?.command('identify')}>Identificeer</button>
      </header>

      <nav className="tabs">
        {([['view', 'Weergave'], ['layers', 'Lagen'], ['aircraft', 'Toestellen'], ['calibrate', 'Kalibratie'], ['system', 'Systeem']] as [Tab, string][]).map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>

      <main className="ctl-body">
        {tab === 'view' && (
          <>
            <Card title="Projectie">
              <Segmented value={d.projection} options={[['range', 'Afstand'], ['sky', 'Hemel (elevatie)']]} onChange={(v) => disp({ projection: v as never }, true)} />
              <Hint>Afstand: azimutaal-equidistant rond je locatie. Hemel: zoals je de toestellen echt boven je ziet.</Hint>
              <Slider label="Bereik" value={d.rangeKm} min={5} max={400} step={5} fmt={(v) => fmtDist(v, d.units, 'nl')} onChange={(v) => disp({ rangeKm: v })} disabled={d.projection === 'sky'} />
              <Slider label="Helderheid" value={d.brightness} min={0.1} max={1.5} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => disp({ brightness: v })} />
            </Card>
            <Card title="Labels">
              <Segmented value={d.labelMode} options={[['full', 'Volledig'], ['compact', 'Compact'], ['callsign', 'Callsign'], ['off', 'Uit']]} onChange={(v) => disp({ labelMode: v as never }, true)} />
              <Slider label="Tekstgrootte" value={d.labelScale} min={0.6} max={2.5} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => disp({ labelScale: v })} />
              <Slider label="Icoongrootte" value={d.iconScale} min={0.4} max={3} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => disp({ iconScale: v })} />
              <Slider label="Spoorlengte" value={d.trailSeconds} min={0} max={600} step={10} fmt={(v) => `${v} s`} onChange={(v) => disp({ trailSeconds: v })} />
            </Card>
            <Card title="Thema & eenheden">
              <Segmented value={d.theme} options={[['night', 'Nacht'], ['red', 'Rood'], ['day', 'Dag']]} onChange={(v) => disp({ theme: v as never }, true)} />
              <Segmented value={d.units} options={[['aviation', 'ft · kt · NM'], ['metric', 'm · km/h · km'], ['imperial', 'ft · mph · mi']]} onChange={(v) => disp({ units: v as never }, true)} />
              <Segmented value={d.language} options={[['nl', 'Nederlands'], ['en', 'English']]} onChange={(v) => disp({ language: v as never }, true)} />
            </Card>
            <Card title="Filters">
              <Slider label="Min. hoogte" value={d.minAltitudeFt} min={0} max={20000} step={250} fmt={(v) => fmtAlt(v, d.units, 'nl')} onChange={(v) => disp({ minAltitudeFt: v })} />
              <Slider label="Max. hoogte" value={d.maxAltitudeFt} min={1000} max={60000} step={500} fmt={(v) => fmtAlt(v, d.units, 'nl')} onChange={(v) => disp({ maxAltitudeFt: v })} />
              <Toggle label="Verkeer op de grond verbergen" value={d.hideGroundTraffic} onChange={(v) => disp({ hideGroundTraffic: v }, true)} />
              <Slider label="Sterren tot magnitude" value={d.starMagLimit} min={1} max={5.2} step={0.1} fmt={(v) => v.toFixed(1)} onChange={(v) => disp({ starMagLimit: v })} />
              <Toggle label="Realistisch daglicht (sterren overdag vervagen)" value={d.realisticDaylight} onChange={(v) => disp({ realisticDaylight: v }, true)} />
            </Card>
          </>
        )}

        {tab === 'layers' && (
          <Card title="Lagen">
            {LAYER_LABELS.map(([k, l]) => (
              <Toggle key={k} label={l} value={d.layers[k]} onChange={(v) => disp({ layers: { [k]: v } }, true)} />
            ))}
          </Card>
        )}

        {tab === 'aircraft' && (
          <Card title={`Toestellen (${ac.length})`}>
            {ac.length === 0 && <Hint>Nog geen toestellen ontvangen.</Hint>}
            <ul className="aclist">
              {ac.map((a) => (
                <li key={a.hex} onClick={() => { sock?.command('highlight', a.hex); flash(`${a.callsign ?? a.hex} gemarkeerd op projectie`); }}>
                  <div className="ac-main">
                    <strong>{a.callsign ?? a.registration ?? a.hex.toUpperCase()}</strong>
                    <span>{a.typeName ?? a.typeCode ?? ''}</span>
                  </div>
                  <div className="ac-sub">
                    {a.onGround ? 'grond' : fmtAlt(a.altFt, d.units, 'nl')} · {fmtSpeed(a.gsKt, d.units, 'nl')} · {fmtDist(a.distanceKm, d.units, 'nl', 1)} · {Math.round(a.bearingDeg)}° · elev {a.elevationDeg.toFixed(0)}°
                  </div>
                  {a.route && (a.route.origin || a.route.destination) && (
                    <div className="ac-sub">{a.route.origin?.iata || a.route.origin?.icao || '?'} → {a.route.destination?.iata || a.route.destination?.icao || '?'} {a.route.destination?.city}{!a.route.plausible && ' (route onzeker)'}</div>
                  )}
                  {a.emergency && <div className="ac-emerg">NOOD · squawk {a.squawk}</div>}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {tab === 'calibrate' && (
          <>
            <Card title="Uitlijning">
              <Toggle label="Plafondweergave (oost links)" value={d.mirror} onChange={(v) => disp({ mirror: v }, true)} />
              <Hint>Liggend naar boven kijkend staat oost links van noord. Zet uit voor een kaartweergave (oost rechts).</Hint>
              <Slider label="Draaiing (noord)" value={d.rotationDeg} min={0} max={359} step={1} fmt={(v) => `${v}°`} onChange={(v) => disp({ rotationDeg: v })} />
              <Hint>Tip: gebruik het kompas van je iPhone en draai tot de rode stip van het testbeeld naar het noorden wijst.</Hint>
            </Card>
            <Card title="Projectorkalibratie">
              <div className="row">
                <button onClick={() => sock?.command('testPattern', true)}>Testbeeld aan</button>
                <button className="ghost" onClick={() => sock?.command('testPattern', false)}>Uit</button>
              </div>
              <Slider label="Schaal" value={d.calibration.scale} min={0.3} max={2.5} step={0.01} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => disp({ calibration: { scale: v } })} />
              <Slider label="Verschuiving X" value={d.calibration.offsetX} min={-800} max={800} step={2} fmt={(v) => `${v}px`} onChange={(v) => disp({ calibration: { offsetX: v } })} />
              <Slider label="Verschuiving Y" value={d.calibration.offsetY} min={-600} max={600} step={2} fmt={(v) => `${v}px`} onChange={(v) => disp({ calibration: { offsetY: v } })} />
              <Slider label="Verhouding (ovaal-correctie)" value={d.calibration.aspect} min={0.6} max={1.6} step={0.01} fmt={(v) => v.toFixed(2)} onChange={(v) => disp({ calibration: { aspect: v } })} />
              <button className="ghost" onClick={() => disp({ calibration: { scale: 1, offsetX: 0, offsetY: 0, aspect: 1 } }, true)}>Kalibratie resetten</button>
            </Card>
          </>
        )}

        {tab === 'system' && <SystemTab cfg={cfg} change={change} flash={flash} sourceActive={live.aircraft?.source ?? '–'} sock={sock} />}
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function SystemTab({ cfg, change, flash, sourceActive, sock }: { cfg: SkylightConfig; change: (p: DeepPartial<SkylightConfig>, i?: boolean) => void; flash: (m: string) => void; sourceActive: string; sock: ReturnType<typeof useLive>[1] }) {
  const [backups, setBackups] = useState<{ name: string; mtime: string }[]>([]);
  const [loc, setLoc] = useState(cfg.location);
  const [paths, setPaths] = useState(cfg.source.readsbPaths.join('\n'));
  const refresh = () => api<{ name: string; mtime: string }[]>('/api/backups').then(setBackups).catch(() => {});
  useEffect(() => { void refresh(); }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  return (
    <>
      <Card title="Locatie (waarnemer)">
        <Field label="Naam"><input value={loc.name} onChange={(e) => setLoc({ ...loc, name: e.target.value })} /></Field>
        <Field label="Breedtegraad (°N, WGS84)"><input inputMode="decimal" value={loc.lat} onChange={(e) => setLoc({ ...loc, lat: Number(e.target.value.replace(',', '.')) })} /></Field>
        <Field label="Lengtegraad (°O, WGS84)"><input inputMode="decimal" value={loc.lon} onChange={(e) => setLoc({ ...loc, lon: Number(e.target.value.replace(',', '.')) })} /></Field>
        <Field label="Hoogte antenne (m boven ellipsoïde/NAP)"><input inputMode="decimal" value={loc.altitudeM} onChange={(e) => setLoc({ ...loc, altitudeM: Number(e.target.value.replace(',', '.')) })} /></Field>
        <Field label="Tijdzone (IANA, leeg = automatisch)"><input value={loc.timezone} placeholder={tz} onChange={(e) => setLoc({ ...loc, timezone: e.target.value })} /></Field>
        <div className="row">
          <button onClick={() => { change({ location: loc }, true); flash('Locatie opgeslagen'); }}>Opslaan</button>
          <button className="ghost" onClick={() => {
            if (!navigator.geolocation) return flash('Geen GPS beschikbaar');
            navigator.geolocation.getCurrentPosition(
              (p) => setLoc({ ...loc, lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5), altitudeM: Math.round(p.coords.altitude ?? loc.altitudeM) }),
              () => flash('Locatie geweigerd – iOS staat GPS alleen toe via https. Vul handmatig in.'),
            );
          }}>GPS van dit toestel</button>
        </div>
      </Card>

      <Card title="ADS-B-bron">
        <Segmented value={cfg.source.type} options={[['auto', 'Auto'], ['readsb', 'aircraft.json'], ['sbs', 'SBS 30003'], ['demo', 'Demo']]} onChange={(v) => change({ source: { type: v as never } }, true)} />
        <Hint>Actief: <b>{sourceActive}</b>. Auto zoekt readsb/dump1090-fa, daarna SBS, en valt terug op demo.</Hint>
        <Field label="aircraft.json-paden of URL's (één per regel)"><textarea rows={4} value={paths} onChange={(e) => setPaths(e.target.value)} onBlur={() => change({ source: { readsbPaths: paths.split('\n').map((s) => s.trim()).filter(Boolean) } }, true)} /></Field>
        <div className="row">
          <Field label="SBS-host"><input value={cfg.source.sbsHost} onChange={(e) => change({ source: { sbsHost: e.target.value } })} /></Field>
          <Field label="Poort"><input inputMode="numeric" value={cfg.source.sbsPort} onChange={(e) => change({ source: { sbsPort: Number(e.target.value) || 30003 } })} /></Field>
        </div>
        <Toggle label="Demo als er geen decoder is" value={cfg.source.demoFallback} onChange={(v) => change({ source: { demoFallback: v } }, true)} />
        <Toggle label="Online verrijking (type & route via adsbdb.com)" value={cfg.enrichment.online} onChange={(v) => change({ enrichment: { online: v } }, true)} />
        <button className="ghost" onClick={() => api('/api/source/restart', { method: 'POST' }).then(() => flash('Bron herstart'))}>Bron opnieuw verbinden</button>
      </Card>

      <Card title="Satellieten">
        <Toggle label="Satellieten volgen (TLE)" value={cfg.satellites.enabled} onChange={(v) => change({ satellites: { enabled: v } }, true)} />
        <Toggle label="Alleen door de zon verlicht (zichtbaar)" value={cfg.satellites.onlySunlit} onChange={(v) => change({ satellites: { onlySunlit: v } }, true)} />
        <Slider label="Min. elevatie" value={cfg.satellites.minElevationDeg} min={0} max={45} step={1} fmt={(v) => `${v}°`} onChange={(v) => change({ satellites: { minElevationDeg: v } })} />
        <Slider label="Max. aantal" value={cfg.satellites.maxCount} min={0} max={150} step={5} fmt={(v) => `${v}`} onChange={(v) => change({ satellites: { maxCount: v } })} />
        <button className="ghost" onClick={() => api<{ count: number; error: string | null }>('/api/satellites/refresh', { method: 'POST' }).then((r) => flash(r.error ? `Fout: ${r.error}` : `${r.count} satellieten geladen`))}>TLE nu verversen</button>
      </Card>

      <Card title="Back-up & herstel">
        <div className="row">
          <button onClick={() => api('/api/backups', { method: 'POST', json: { label: 'iphone' } }).then(() => { flash('Back-up gemaakt'); void refresh(); })}>Back-up maken</button>
          <a className="btn ghost" href="/api/config/export">Downloaden</a>
          <button className="ghost" onClick={() => fileRef.current?.click()}>Importeren</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const r = await api<{ warnings: string[] }>('/api/config', { method: 'PUT', json: JSON.parse(await f.text()) });
              flash(r.warnings.length ? `Geïmporteerd met ${r.warnings.length} waarschuwing(en)` : 'Geïmporteerd');
              void refresh();
            } catch (err) { flash(`Import mislukt: ${(err as Error).message}`); }
          }} />
        </div>
        <ul className="backups">
          {backups.slice(0, 15).map((b) => (
            <li key={b.name}>
              <span>{new Date(b.mtime).toLocaleString('nl-NL')}<br /><small>{b.name.replace(/^skylight-[\d_-]+-?/, '').replace('.json', '')}</small></span>
              <span className="row">
                <a className="btn ghost small" href={`/api/backups/${encodeURIComponent(b.name)}`}>↓</a>
                <button className="small" onClick={() => { if (confirm(`Instellingen herstellen naar ${b.name}?`)) api(`/api/backups/${encodeURIComponent(b.name)}/restore`, { method: 'POST' }).then(() => { flash('Hersteld'); void refresh(); }); }}>Herstel</button>
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Systeem">
        <div className="row">
          <a className="btn ghost" href="/status">Statuspagina</a>
          <button className="ghost" onClick={() => sock?.command('reload')}>Projector herladen</button>
        </div>
        <Hint>Poort/hostnaam: {cfg.server.hostname}.local:{cfg.server.port} (wijzigen in config/skylight.json, daarna herstarten).</Hint>
      </Card>
    </>
  );
}

// ---------- kleine UI-componenten ----------
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="card"><h2>{title}</h2>{children}</section>;
}
function Hint({ children }: { children: React.ReactNode }) {
  return <p className="hint">{children}</p>;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <i />
    </label>
  );
}
function Slider({ label, value, min, max, step, fmt, onChange, disabled }: { label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className={`slider ${disabled ? 'disabled' : ''}`}>
      <span>{label}<b>{fmt(value)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
function Segmented({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="seg">
      {options.map(([v, l]) => <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}
