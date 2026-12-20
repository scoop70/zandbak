// Projectorweergave (/) – volledig scherm, 60 fps, cursor verborgen, scherm blijft aan.
import { useEffect, useRef } from 'react';
import { Renderer } from './render';
import { SkylightSocket } from '../lib/socket';

export default function Projector() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const r = new Renderer(canvas);
    r.resize();
    const sock = new SkylightSocket('projector');
    sock.onChange = (s) => {
      r.connected = s.connected;
      if (s.config && s.config !== r.cfg) {
        r.cfg = s.config;
        applyFilters(canvas, s.config.display.brightness, s.config.display.theme);
      }
      if (s.aircraft && s.aircraft.ts !== r.aircraftTs) {
        r.aircraft = s.aircraft.aircraft;
        r.aircraftTs = s.aircraft.ts;
        r.sourceName = s.aircraft.source;
      }
      if (s.satellites && s.satellites.ts !== r.satsTs) {
        r.sats = s.satellites.satellites;
        r.satsTs = s.satellites.ts;
      }
      r.sky = s.sky;
    };
    sock.onCommand = (c) => {
      if (c.command === 'highlight') {
        r.highlight = typeof c.value === 'string' ? c.value : null;
        r.highlightUntil = Date.now() + 60_000;
      } else if (c.command === 'testPattern') r.testPattern = !!c.value;
      else if (c.command === 'identify') {
        r.identifyText = `SKYLIGHT\n${location.host}`;
        r.identifyUntil = Date.now() + 8000;
      }
    };

    let raf = 0;
    const loop = () => {
      r.draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onResize = () => r.resize();
    window.addEventListener('resize', onResize);

    // scherm aan houden
    let wake: { release(): Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
    const requestWake = () => nav.wakeLock?.request('screen').then((w) => (wake = w)).catch(() => {});
    requestWake();
    const onVis = () => document.visibilityState === 'visible' && requestWake();
    document.addEventListener('visibilitychange', onVis);

    // cursor verbergen na 3 s stilstand; dubbelklik of F = volledig scherm
    let hideTimer = 0;
    const onMove = () => {
      document.body.style.cursor = 'default';
      clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => (document.body.style.cursor = 'none'), 3000);
    };
    const toggleFs = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'f' || e.key === 'F') toggleFs();
      if (e.key === 't' || e.key === 'T') r.testPattern = !r.testPattern;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('dblclick', toggleFs);
    window.addEventListener('keydown', onKey);
    onMove();

    return () => {
      cancelAnimationFrame(raf);
      sock.close();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('dblclick', toggleFs);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      void wake?.release();
    };
  }, []);

  return (
    <>
      <canvas ref={canvasRef} className="projector" />
      <div className="red-overlay" />
    </>
  );
}

function applyFilters(canvas: HTMLCanvasElement, brightness: number, theme: string): void {
  // 'red' = nachtzicht-modus: alles in rood (behoudt donkeradaptatie van de ogen)
  canvas.style.filter = theme === 'red' ? `grayscale(1) brightness(${brightness})` : `brightness(${brightness})`;
  document.body.classList.toggle('theme-red', theme === 'red');
}
