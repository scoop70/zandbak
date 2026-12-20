// Statuspagina (/status) – diagnose van decoder, verrijking, satellieten, clients en logboek.
import { useEffect, useState } from 'react';
import { api } from '../lib/socket';
import type { StatusReport } from '../../../server/src/shared/types';

const fmtUptime = (s: number) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return `${d ? d + 'd ' : ''}${h}u ${m}m`;
};

export default function Status() {
  const [st, setSt] = useState<StatusReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api<StatusReport>('/api/status').then((s) => { if (alive) { setSt(s); setErr(null); } }).catch((e) => alive && setErr((e as Error).message));
    void load();
    const t = setInterval(load, 2000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (!st) return <div className="status"><h1>Skylight status</h1><p>{err ? `Server niet bereikbaar: ${err}` : 'Laden…'}</p></div>;
  const s = st.source;
  const ok = (b: boolean) => <span className={`dot ${b ? 'ok' : 'bad'}`} />;

  return (
    <div className="status">
      <header>
        <h1>Skylight status</h1>
        <span className="muted">v{st.version} · uptime {fmtUptime(st.uptimeS)} {err && <b className="bad">· verbinding verloren</b>}</span>
      </header>
      <div className="grid">
        <section className="card">
          <h2>{ok(s.connected)} ADS-B-ontvangst</h2>
          <dl>
            <dt>Ingesteld</dt><dd>{s.configured}</dd>
            <dt>Actief</dt><dd>{s.active}{s.active === 'demo' && ' (gesimuleerd)'}</dd>
            <dt>Details</dt><dd className="mono">{s.detail}</dd>
            <dt>Laatste data</dt><dd>{s.lastMessageAgoS !== null ? `${s.lastMessageAgoS} s geleden` : '–'}</dd>
            <dt>Berichten/s</dt><dd>{s.messagesPerSecond}</dd>
            <dt>Toestellen</dt><dd>{s.aircraftWithPosition} met positie / {s.aircraftTotal} totaal</dd>
            <dt>Max. bereik</dt><dd>{s.maxRangeKm} km</dd>
            {s.error && <><dt>Melding</dt><dd className="bad">{s.error}</dd></>}
          </dl>
        </section>
        <section className="card">
          <h2>{ok(true)} Netwerk</h2>
          <dl>
            <dt>Host</dt><dd>{st.host.hostname}</dd>
            <dt>Systeem</dt><dd>{st.host.platform} · Node {st.host.node}</dd>
            <dt>mDNS</dt><dd>{st.mdns.enabled ? st.mdns.name : 'uit'} {st.mdns.error && <span className="bad">({st.mdns.error})</span>}</dd>
            <dt>Adressen</dt><dd>{st.host.urls.map((u) => <div key={u}><a href={u}>{u}</a> · <a href={`${u}/control`}>control</a></div>)}</dd>
            <dt>Clients</dt><dd>{st.clients.projector} projector · {st.clients.control} bediening · {st.clients.status} status</dd>
            <dt>Config</dt><dd className="mono">{st.configPath}</dd>
          </dl>
        </section>
        <section className="card">
          <h2>{ok(!st.enrichment.lastError)} Verrijking</h2>
          <dl>
            <dt>Online</dt><dd>{st.enrichment.online ? 'aan (adsbdb.com)' : 'uit'}</dd>
            <dt>In cache</dt><dd>{st.enrichment.cached}</dd>
            <dt>Wachtrij</dt><dd>{st.enrichment.pending}</dd>
            {st.enrichment.lastError && <><dt>Laatste fout</dt><dd className="bad">{st.enrichment.lastError}</dd></>}
          </dl>
          <h2>{ok(st.satellites.enabled && st.satellites.count > 0)} Satellieten</h2>
          <dl>
            <dt>Geladen</dt><dd>{st.satellites.count}</dd>
            <dt>Boven horizon</dt><dd>{st.satellites.visible}</dd>
            <dt>TLE-leeftijd</dt><dd>{st.satellites.tleAgeH !== null ? `${st.satellites.tleAgeH} uur` : 'nog niet geladen'}</dd>
            {st.satellites.error && <><dt>Fout</dt><dd className="bad">{st.satellites.error}</dd></>}
          </dl>
        </section>
      </div>
      <section className="card">
        <h2>Logboek <a className="small" href="/api/logs?n=500" target="_blank" rel="noreferrer">(volledig)</a></h2>
        <pre className="log">{st.logs.slice().reverse().join('\n')}</pre>
      </section>
    </div>
  );
}
