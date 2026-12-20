// Canvas-renderer voor de plafondprojectie.
//
// Projectie: azimutaal rond de waarnemer, noord boven. Met `mirror` (standaard) staat oost LINKS:
// zo zie je de hemel als je op je rug ligt en naar het plafond kijkt.
//  - 'range': vliegtuigen op grondafstand (azimutaal-equidistant, straal = rangeKm)
//  - 'sky'  : vliegtuigen op elevatiehoek (zenit in het midden, horizon aan de rand)
// Sterren, planeten en satellieten staan altijd op elevatie (horizon = rand).
import type { Aircraft, SatellitePos, SkyFrame, SkylightConfig } from '../../../server/src/shared/types';
import { DEG, bearingDeg, deadReckon, distanceKm, lookAngles } from '../../../server/src/shared/geo';
import { bvToRgb, equToHor, lstDeg, precess, refractionDeg } from '../../../server/src/shared/sky';
import { ICONS, iconFor } from './icons';
import { fmtAlt, fmtDist, fmtSpeed, fmtTime, niceStep, t, unitKm, unitLabel } from '../lib/format';

interface Catalog {
  stars: [number, number, number, number, string?][];
  constellations: { id: string; name: string; label: [number, number] | null; lines: [number, number][][] }[];
}
interface RunwayGeo { features: { properties: { airport: string; ident: string; width_ft: number }; geometry: { coordinates: [number, number][] } }[] }

interface Disp { lat: number; lon: number; alt: number; trk: number; lastFrame: number; labelPos: number; }
interface Rect { x: number; y: number; w: number; h: number; }

const ALT_STOPS: [number, [number, number, number]][] = [
  [0, [255, 112, 40]], [2000, [255, 150, 55]], [5000, [255, 196, 80]], [8000, [240, 228, 100]],
  [15000, [200, 236, 120]], [25000, [130, 226, 170]], [33000, [110, 200, 255]], [40000, [150, 160, 255]], [48000, [200, 150, 255]],
];
export function altRgb(ft: number | null): [number, number, number] {
  const a = ft ?? 0;
  if (a <= ALT_STOPS[0][0]) return ALT_STOPS[0][1];
  for (let i = 1; i < ALT_STOPS.length; i++) {
    const [a1, c1] = ALT_STOPS[i];
    if (a <= a1) {
      const [a0, c0] = ALT_STOPS[i - 1];
      const f = (a - a0) / (a1 - a0);
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return ALT_STOPS[ALT_STOPS.length - 1][1];
}
const rgba = (c: [number, number, number], a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

const PLANET_RGB: Record<string, [number, number, number]> = {
  mercury: [220, 210, 200], venus: [255, 250, 225], mars: [255, 150, 110], jupiter: [255, 235, 200], saturn: [240, 220, 160],
};

/** Databronnen; de browserdemo vervangt deze (geen server). */
export const loaders = {
  catalog: (): Promise<unknown> => fetch('/api/sky/catalog').then((r) => r.json()),
  runways: (): Promise<unknown> => fetch('/api/runways.geojson').then((r) => r.json()),
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  cfg: SkylightConfig | null = null;
  aircraft: Aircraft[] = [];
  aircraftTs = 0;
  sats: SatellitePos[] = [];
  satsTs = 0;
  sky: SkyFrame | null = null;
  connected = false;
  sourceName = '';
  highlight: string | null = null;
  highlightUntil = 0;
  testPattern = false;
  identifyUntil = 0;
  identifyText = '';

  private catalog: Catalog | null = null;
  private starCache: { at: number; key: string; stars: { az: number; alt: number; mag: number; rgb: [number, number, number]; name?: string }[]; lines: { az: number; alt: number }[][]; labels: { az: number; alt: number; name: string }[] } | null = null;
  private runways: RunwayGeo | null = null;
  private runwayKey = '';
  private disp = new Map<string, Disp>();
  private placed: Rect[] = [];
  private starNames: { name: string; x: number; y: number; alpha: number }[] = [];
  private lastDraw = performance.now();

  // afgeleide view-parameters per frame
  private cx = 0;
  private cy = 0;
  private R = 0;
  private mirror = true;
  private rot = 0;
  private aspect = 1;
  private fontBase = 12;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    void loaders.catalog().then((c) => { this.catalog = c as Catalog; this.starCache = null; }).catch(() => {});
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  private loadRunways(c: SkylightConfig): void {
    const key = `${c.location.lat},${c.location.lon},${c.display.rangeKm}`;
    if (key === this.runwayKey) return;
    this.runwayKey = key;
    void loaders.runways().then((g) => (this.runways = g as RunwayGeo)).catch(() => {});
  }

  // ---------- projectie ----------
  /** azimut (graden) + straalfractie (0 = midden, 1 = rand) -> scherm */
  private polar(azDeg: number, r: number): [number, number] {
    const a = (azDeg + this.rot) * DEG;
    const s = this.mirror ? -1 : 1;
    return [this.cx + s * Math.sin(a) * this.R * r, this.cy - Math.cos(a) * this.R * r * this.aspect];
  }
  private skyR(altDeg: number): number {
    return (90 - altDeg) / 90;
  }
  /** grondpunt (lat/lon/alt) -> scherm, volgens de gekozen projectie */
  private ground(lat: number, lon: number, altFt: number): [number, number, number] {
    const c = this.cfg!;
    if (c.display.projection === 'sky') {
      const la = lookAngles(c.location.lat, c.location.lon, c.location.altitudeM, lat, lon, altFt * 0.3048);
      const [x, y] = this.polar(la.azDeg, this.skyR(Math.max(0, la.elDeg)));
      return [x, y, la.elDeg >= 0 ? 1 : 0];
    }
    const d = distanceKm(c.location.lat, c.location.lon, lat, lon);
    const b = d < 1e-6 ? 0 : bearingDeg(c.location.lat, c.location.lon, lat, lon);
    const [x, y] = this.polar(b, d / c.display.rangeKm);
    return [x, y, d <= c.display.rangeKm * 1.02 ? 1 : 0];
  }
  /** schermhoek (radialen, 0 = omhoog, met de klok mee) voor een geografische koers */
  private screenHeading(trackDeg: number): number {
    const a = (trackDeg + this.rot) * DEG;
    const dx = (this.mirror ? -1 : 1) * Math.sin(a);
    const dy = -Math.cos(a) * this.aspect;
    return Math.atan2(dx, -dy);
  }

  // ---------- hoofdlus ----------
  draw(): void {
    const now = Date.now();
    const perf = performance.now();
    const dt = Math.min(0.25, (perf - this.lastDraw) / 1000);
    this.lastDraw = perf;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const c = this.cfg;
    const bg = c?.display.theme === 'day' ? '#0b2a4a' : '#000';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.w, this.h);
    if (!c) {
      this.centerText(this.connected ? 'Skylight laden…' : t('nl').noSignal, 0.5);
      return;
    }
    const d = c.display;
    const cal = d.calibration;
    this.mirror = d.mirror;
    this.rot = d.rotationDeg;
    this.aspect = cal.aspect;
    this.cx = this.w / 2 + cal.offsetX;
    this.cy = this.h / 2 + cal.offsetY;
    this.R = (Math.min(this.w, this.h / cal.aspect) / 2) * 0.92 * cal.scale;
    this.fontBase = Math.max(10, Math.min(this.w, this.h) / 82) * d.labelScale;
    const L = d.layers;

    if (this.testPattern) {
      this.drawTestPattern();
      return;
    }

    // daglicht: sterren vervagen als de zon op is
    const sunEl = this.sky?.sunElDeg ?? -90;
    const starFade = d.realisticDaylight ? Math.max(0, Math.min(1, (-sunEl - 0) / 12)) : 1;
    if (d.theme === 'day' || (d.realisticDaylight && sunEl > -12)) this.drawDaylight(sunEl, d.theme === 'day');

    this.placed = [];
    this.starNames = [];
    if (L.stars || L.constellations) this.drawStars(now, starFade);
    if (L.rings) this.drawRings();
    if (L.compass) this.drawCompass();
    if (L.runways && d.projection === 'range') this.drawRunways();
    if (this.sky) this.drawBodies();
    if (L.satellites) this.drawSatellites(now);
    if (L.aircraft) this.drawAircraft(now, dt);
    this.drawStarNames();
    if (L.clock || L.infoPanel) this.drawOverlay(now);
    if (!this.connected) this.banner(t(d.language).noSignal);
    else if (this.sourceName === 'demo') this.cornerTag(t(d.language).demo);
    if (now < this.identifyUntil) this.centerText(this.identifyText, 1);
  }

  // ---------- lagen ----------
  private drawDaylight(sunEl: number, forceDay: boolean): void {
    const ctx = this.ctx;
    const f = forceDay ? 1 : Math.max(0, Math.min(1, (sunEl + 12) / 18));
    const g = ctx.createRadialGradient(this.cx, this.cy, 0, this.cx, this.cy, this.R * 1.1);
    g.addColorStop(0, `rgba(30,70,120,${0.55 * f})`);
    g.addColorStop(1, `rgba(60,110,160,${0.35 * f})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  private computeStars(now: number) {
    const c = this.cfg!;
    const key = `${c.location.lat},${c.location.lon},${c.display.starMagLimit}`;
    if (this.starCache && this.starCache.key === key && now - this.starCache.at < 10_000) return this.starCache;
    const lst = lstDeg(now, c.location.lon);
    const lat = c.location.lat;
    const hor = (ra: number, dec: number) => {
      const [pra, pdec] = precess(ra, dec, now);
      const [az, alt] = equToHor(pra, pdec, lat, lst);
      return { az, alt: alt + refractionDeg(alt) };
    };
    const stars = [];
    for (const s of this.catalog!.stars) {
      if (s[2] > c.display.starMagLimit) break; // catalogus is op helderheid gesorteerd
      const h = hor(s[0], s[1]);
      if (h.alt < -1) continue;
      stars.push({ ...h, mag: s[2], rgb: bvToRgb(s[3]), name: s[4] });
    }
    const lines: { az: number; alt: number }[][] = [];
    const labels: { az: number; alt: number; name: string }[] = [];
    for (const con of this.catalog!.constellations) {
      for (const seg of con.lines) lines.push(seg.map(([ra, dec]) => hor(ra, dec)));
      if (con.label) {
        const h = hor(con.label[0], con.label[1]);
        if (h.alt > 5) labels.push({ ...h, name: con.name });
      }
    }
    this.starCache = { at: now, key, stars, lines, labels };
    return this.starCache;
  }

  private drawStars(now: number, fade: number): void {
    if (!this.catalog || fade <= 0) return;
    const ctx = this.ctx;
    const c = this.cfg!;
    const L = c.display.layers;
    const sc = this.computeStars(now);
    if (L.constellations) {
      ctx.strokeStyle = `rgba(150,170,210,${0.22 * fade})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (const seg of sc.lines) {
        let pen = false;
        for (const p of seg) {
          if (p.alt < 0) { pen = false; continue; }
          const [x, y] = this.polar(p.az, this.skyR(p.alt));
          if (pen) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
          pen = true;
        }
      }
      ctx.stroke();
    }
    if (!L.stars) return;
    const base = Math.max(0.6, this.R / 500);
    for (const s of sc.stars) {
      if (s.alt < 0) continue;
      const [x, y] = this.polar(s.az, this.skyR(s.alt));
      const ext = s.alt < 10 ? 0.4 + 0.06 * s.alt : 1; // extinctie bij de horizon
      const r = Math.max(0.5, (5 - s.mag) * 0.55 * base);
      const a = Math.max(0.15, Math.min(1, (6 - s.mag) / 5)) * fade * ext;
      ctx.fillStyle = rgba(s.rgb, a);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (s.mag < 1.5) {
        ctx.fillStyle = rgba(s.rgb, 0.12 * a);
        ctx.beginPath();
        ctx.arc(x, y, r * 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      // namen pas na de vliegtuigen tekenen, zodat ze kunnen wijken voor labels
      if (L.starNames && s.name && s.alt > 3 && s.mag <= 1.6) this.starNames.push({ name: s.name, x: x + r + 4, y, alpha: 0.7 * fade });
    }
  }

  private drawRings(): void {
    const ctx = this.ctx;
    const d = this.cfg!.display;
    ctx.save();
    ctx.strokeStyle = 'rgba(120,130,150,0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([1.5, 4]);
    ctx.font = `${this.fontBase * 0.75}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(130,140,160,0.55)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const ring = (frac: number, label: string | null) => {
      ctx.beginPath();
      ctx.ellipse(this.cx, this.cy, this.R * frac, this.R * frac * this.aspect, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (label) {
        const [x, y] = this.polar(180 - this.rot, frac); // labels altijd onderaan in beeld
        ctx.fillText(label, x, y - 2);
      }
    };
    if (d.projection === 'range') {
      const uk = unitKm(d.units);
      const step = niceStep(d.rangeKm / uk, 8);
      for (let v = step; v * uk <= d.rangeKm * 1.0001; v += step) ring((v * uk) / d.rangeKm, `${+v.toFixed(2)} ${unitLabel(d.units)}`);
      ring(1, null);
    } else {
      for (const el of [0, 15, 30, 45, 60, 75]) ring(this.skyR(el), el ? `${el}°` : null);
    }
    ctx.restore();
  }

  private drawCompass(): void {
    const ctx = this.ctx;
    const tt = t(this.cfg!.display.language);
    ctx.save();
    ctx.strokeStyle = 'rgba(140,150,170,0.35)';
    ctx.lineWidth = 1;
    for (let a = 0; a < 360; a += 10) {
      const [x1, y1] = this.polar(a, 1.0);
      const [x2, y2] = this.polar(a, a % 90 === 0 ? 1.035 : a % 30 === 0 ? 1.022 : 1.012);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.font = `${this.fontBase * 1.05}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const marks: [number, string][] = [[0, tt.N], [90, tt.E], [180, tt.S], [270, tt.W]];
    for (const [a, l] of marks) {
      const [x, y] = this.polar(a, 1.07);
      ctx.fillStyle = a === 0 ? 'rgba(200,210,230,0.8)' : 'rgba(150,160,180,0.6)';
      ctx.fillText(l, x, y);
      const s = this.fontBase * 1.3;
      this.placed.push({ x: x - s / 2, y: y - s / 2, w: s, h: s }); // namen wijken voor de windrichtingen
    }
    ctx.restore();
  }

  private drawRunways(): void {
    const c = this.cfg!;
    this.loadRunways(c);
    if (!this.runways) return;
    const ctx = this.ctx;
    const pxPerKm = this.R / c.display.rangeKm;
    ctx.save();
    ctx.lineCap = 'butt';
    const labelled = new Set<string>();
    for (const f of this.runways.features) {
      const [[lon1, lat1], [lon2, lat2]] = f.geometry.coordinates;
      const [x1, y1, v1] = this.ground(lat1, lon1, 0);
      const [x2, y2, v2] = this.ground(lat2, lon2, 0);
      if (!v1 && !v2) continue;
      const wpx = Math.max(1.2, f.properties.width_ft * 0.0003048 * pxPerKm);
      // baan als omlijnde strook (zoals op de screenshot)
      ctx.strokeStyle = 'rgba(150,160,185,0.55)';
      ctx.lineWidth = wpx + 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.strokeStyle = '#000';
      ctx.lineWidth = Math.max(0.3, wpx - 0.4);
      ctx.stroke();
      if (!labelled.has(f.properties.airport) && c.display.layers.labels) {
        labelled.add(f.properties.airport);
        ctx.font = `${this.fontBase * 0.8}px system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(150,160,185,0.6)';
        ctx.textAlign = 'center';
        ctx.fillText(f.properties.airport, (x1 + x2) / 2, (y1 + y2) / 2 + this.fontBase * 1.4);
      }
    }
    ctx.restore();
  }

  private drawBodies(): void {
    const ctx = this.ctx;
    const L = this.cfg!.display.layers;
    const sun = this.sky!.bodies.find((b) => b.id === 'sun');
    for (const b of this.sky!.bodies) {
      if (b.elDeg < -0.5) continue;
      const [x, y] = this.polar(b.azDeg, this.skyR(Math.max(0, b.elDeg)));
      if (b.id === 'sun' && L.sun) {
        const r = this.R * 0.03;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 5);
        g.addColorStop(0, 'rgba(255,240,200,0.9)');
        g.addColorStop(0.2, 'rgba(255,210,120,0.35)');
        g.addColorStop(1, 'rgba(255,180,80,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r * 5, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.id === 'moon' && L.moon) {
        this.drawMoon(x, y, this.R * 0.028, b.phaseAngleDeg ?? 180, sun);
        this.bodyLabel(b.name, x, y, this.R * 0.028);
      } else if (b.id !== 'sun' && b.id !== 'moon' && L.planets) {
        const r = Math.max(1.6, (3 - (b.mag ?? 1)) * 0.9 * Math.max(0.6, this.R / 500));
        ctx.fillStyle = rgba(PLANET_RGB[b.id] ?? [255, 255, 255], 0.95);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        this.bodyLabel(b.name, x, y, r);
      }
    }
  }

  private bodyLabel(name: string, x: number, y: number, r: number): void {
    if (!this.cfg!.display.layers.starNames) return;
    this.starNames.unshift({ name, x: x + r + 5, y, alpha: 0.8 }); // planeten gaan voor sterren
  }

  /** Maan met fase. De verlichte kant wijst naar de zon (ook als die onder de horizon staat). */
  private drawMoon(x: number, y: number, r: number, phaseAngle: number, sun: { azDeg: number; elDeg: number } | undefined): void {
    const ctx = this.ctx;
    let angle = 0;
    if (sun) {
      const [sx, sy] = this.polar(sun.azDeg, this.skyR(Math.max(-60, sun.elDeg)));
      angle = Math.atan2(sy - y, sx - x);
    }
    const illum = (1 - Math.cos(phaseAngle * DEG)) / 2; // 0 = nieuw, 1 = vol
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const g = ctx.createRadialGradient(0, 0, r, 0, 0, r * 4);
    g.addColorStop(0, `rgba(220,225,240,${0.18 * illum})`);
    g.addColorStop(1, 'rgba(220,225,240,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r * 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(60,62,70,0.9)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    // verlichte helft (naar +x = richting zon) + terminator-ellips
    ctx.fillStyle = '#e9e6dc';
    ctx.beginPath();
    ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
    const k = Math.cos(phaseAngle * DEG); // 1 = nieuw, -1 = vol
    ctx.ellipse(0, 0, Math.abs(k) * r, r, 0, Math.PI / 2, -Math.PI / 2, k > 0);
    ctx.fill();
    ctx.restore();
  }

  private drawSatellites(now: number): void {
    const ctx = this.ctx;
    const dts = Math.min(10, (now - this.satsTs) / 1000);
    const showLabels = this.cfg!.display.layers.labels;
    for (const s of this.sats) {
      const az = s.azDeg + s.azRateDegS * dts;
      const el = s.elDeg + s.elRateDegS * dts;
      if (el < 0) continue;
      const [x, y] = this.polar(az, this.skyR(el));
      const [tx, ty] = this.polar(az - s.azRateDegS * 25, this.skyR(Math.max(0, el - s.elRateDegS * 25)));
      const iss = /ISS|ZARYA/.test(s.name);
      const col = s.sunlit ? (iss ? [180, 230, 255] : [200, 215, 255]) : [110, 115, 130];
      const tail = ctx.createLinearGradient(tx, ty, x, y);
      tail.addColorStop(0, rgba(col as [number, number, number], 0));
      tail.addColorStop(1, rgba(col as [number, number, number], 0.45));
      ctx.strokeStyle = tail;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = rgba(col as [number, number, number], 1);
      ctx.beginPath();
      ctx.arc(x, y, iss ? 2.8 : 1.8, 0, Math.PI * 2);
      ctx.fill();
      if (showLabels && (iss || el > 25)) {
        ctx.font = `${this.fontBase * (iss ? 0.9 : 0.72)}px system-ui, sans-serif`;
        ctx.fillStyle = rgba(col as [number, number, number], iss ? 0.9 : 0.55);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(iss ? 'ISS' : s.name.replace(/ \(.*\)$/, ''), x + 6, y);
      }
    }
  }

  private visible(a: Aircraft): boolean {
    const d = this.cfg!.display;
    const alt = a.altFt ?? 0;
    if (d.hideGroundTraffic && a.onGround) return false;
    if (alt < d.minAltitudeFt || alt > d.maxAltitudeFt) return false;
    if (d.projection === 'range' && a.distanceKm > d.rangeKm * 1.05) return false;
    if (d.projection === 'sky' && a.elevationDeg < 0) return false;
    return true;
  }

  private drawAircraft(now: number, dt: number): void {
    const ctx = this.ctx;
    const c = this.cfg!;
    const d = c.display;
    const lang = d.language;
    const tt = t(lang);
    const frameAge = Math.min(15, (now - this.aircraftTs) / 1000);
    const placed = this.placed;
    const list = this.aircraft.filter((a) => this.visible(a));
    const seen = new Set<string>();
    const items: { a: Aircraft; x: number; y: number; size: number; rgb: [number, number, number] }[] = [];

    // posities (dead reckoning + afvlakking)
    for (const a of list) {
      seen.add(a.hex);
      const ext = Math.min(12, frameAge + a.seenPosS);
      const [tl, tn] = a.gsKt && a.trackDeg !== null && !a.onGround ? deadReckon(a.lat, a.lon, a.gsKt, a.trackDeg, ext) : [a.lat, a.lon];
      let ds = this.disp.get(a.hex);
      if (!ds) {
        ds = { lat: tl, lon: tn, alt: a.altFt ?? 0, trk: a.trackDeg ?? 0, lastFrame: this.aircraftTs, labelPos: 0 };
        this.disp.set(a.hex, ds);
      }
      const k = Math.min(1, dt * 3);
      const jump = distanceKm(ds.lat, ds.lon, tl, tn) > 5;
      ds.lat = jump ? tl : ds.lat + (tl - ds.lat) * k;
      ds.lon = jump ? tn : ds.lon + (tn - ds.lon) * k;
      ds.alt += ((a.altFt ?? 0) - ds.alt) * k;
      if (a.trackDeg !== null) {
        const diff = ((a.trackDeg - ds.trk + 540) % 360) - 180;
        ds.trk = (ds.trk + diff * k + 360) % 360;
      }
    }
    for (const k of this.disp.keys()) if (!seen.has(k)) this.disp.delete(k);

    // sporen
    if (d.layers.trails) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const a of list) {
        const ds = this.disp.get(a.hex)!;
        const pts = a.trail.filter((p) => now - p[3] <= d.trailSeconds * 1000);
        if (pts.length < 1) continue;
        let prev: [number, number, number] | null = null;
        for (let i = 0; i <= pts.length; i++) {
          const p = i < pts.length ? pts[i] : [ds.lat, ds.lon, ds.alt, now];
          const s = this.ground(p[0], p[1], p[2]);
          if (prev) {
            const age = (now - p[3]) / (d.trailSeconds * 1000);
            ctx.strokeStyle = rgba(altRgb(p[2]), Math.max(0, 0.55 * (1 - age)));
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(prev[0], prev[1]);
            ctx.lineTo(s[0], s[1]);
            ctx.stroke();
          }
          prev = s;
        }
      }
      ctx.restore();
    }

    // iconen
    const unit = Math.max(16, Math.min(this.w, this.h) / 38) * d.iconScale;
    for (const a of list) {
      const ds = this.disp.get(a.hex)!;
      const [x, y, vis] = this.ground(ds.lat, ds.lon, ds.alt);
      if (!vis) continue;
      const ic = iconFor(a.category, a.typeCode);
      const size = unit * ic.size;
      const hl = this.highlight === a.hex && now < this.highlightUntil;
      let rgb = altRgb(ds.alt);
      if (a.emergency) rgb = Math.floor(now / 400) % 2 ? [255, 60, 60] : [255, 160, 160];
      items.push({ a, x, y, size, rgb });
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(this.screenHeading(ds.trk));
      ctx.scale(size, size);
      ctx.shadowColor = rgba(rgb, 0.9);
      ctx.shadowBlur = size * 0.6;
      ctx.fillStyle = rgba(rgb, 0.95);
      ctx.fill(ICONS[ic.kind]);
      ctx.shadowBlur = 0;
      ctx.lineWidth = 0.025;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.stroke(ICONS[ic.kind]);
      if (ic.kind === 'heli') {
        ctx.rotate((now / 60) % (Math.PI * 2));
        ctx.strokeStyle = rgba(rgb, 0.7);
        ctx.lineWidth = 0.04;
        ctx.beginPath();
        ctx.moveTo(-0.55, 0);
        ctx.lineTo(0.55, 0);
        ctx.moveTo(0, -0.55);
        ctx.lineTo(0, 0.55);
        ctx.stroke();
      }
      ctx.restore();
      if (hl) {
        ctx.strokeStyle = `rgba(255,255,255,${0.5 + 0.4 * Math.sin(now / 200)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, size * 0.9, 0, Math.PI * 2);
        ctx.stroke();
      }
      placed.push({ x: x - size * 0.45, y: y - size * 0.45, w: size * 0.9, h: size * 0.9 });
    }

    // labels
    if (!d.layers.labels || d.labelMode === 'off') return;
    const fb = this.fontBase;
    // dichtstbijzijnde eerst een goede plek geven
    items.sort((p, q) => p.a.distanceKm - q.a.distanceKm);
    for (const it of items) {
      const a = it.a;
      const hl = this.highlight === a.hex && now < this.highlightUntil;
      const mode = hl ? 'full' : d.labelMode;
      const lines: { text: string; font: string; color: string }[] = [];
      const title = a.callsign || a.registration || `~${a.hex.toUpperCase()}`;
      lines.push({ text: title, font: `600 ${fb * 1.15}px system-ui, sans-serif`, color: 'rgba(235,238,245,0.95)' });
      if (mode !== 'callsign') {
        const l2 = [mode === 'full' ? a.typeName ?? a.typeCode : null, a.onGround ? tt.ground : fmtAlt(a.altFt, d.units, lang), fmtSpeed(a.gsKt, d.units, lang)].filter(Boolean).join('   ');
        if (l2) lines.push({ text: l2, font: `${fb * 0.9}px system-ui, sans-serif`, color: 'rgba(175,180,192,0.85)' });
      }
      if (mode === 'full' && a.route && a.route.plausible && (a.route.origin || a.route.destination)) {
        const o = a.route.origin?.iata || a.route.origin?.icao || '?';
        const de = a.route.destination?.iata || a.route.destination?.icao || '?';
        const city = a.route.destination?.city ? `   ${a.route.destination.city}` : '';
        lines.push({ text: `${o} → ${de}${city}`, font: `${fb * 0.9}px system-ui, sans-serif`, color: 'rgba(175,180,192,0.85)' });
        if (a.etaMs && a.distToGoKm !== null && a.distToGoKm > 1) {
          lines.push({ text: `${fmtTime(a.etaMs, a.route.destination?.tz, lang)} ${tt.local}  ·  ${fmtDist(a.distToGoKm, d.units === 'aviation' ? 'aviation' : d.units, lang)} ${tt.toGo}`, font: `${fb * 0.9}px system-ui, sans-serif`, color: 'rgba(160,165,178,0.8)' });
        }
      }
      // afmetingen
      let wMax = 0;
      for (const l of lines) {
        ctx.font = l.font;
        wMax = Math.max(wMax, ctx.measureText(l.text).width);
      }
      const lh = fb * 1.3;
      const hTot = lh * lines.length;
      const off = it.size * 0.55 + 6;
      const cands: [number, number][] = [
        [off, -off - hTot], [-off - wMax, -off - hTot], [off, off], [-off - wMax, off],
        [off * 1.8, -hTot / 2], [-off * 1.8 - wMax, -hTot / 2], [off * 2.6, -off * 2.6 - hTot], [-off * 2.6 - wMax, off * 2.6],
      ];
      const ds = this.disp.get(a.hex)!;
      const order = [ds.labelPos, ...cands.keys()].filter((v, i, arr) => arr.indexOf(v) === i);
      let chosen = -1;
      let rect: Rect | null = null;
      for (const ci of order) {
        const [ox, oy] = cands[ci];
        const r = { x: it.x + ox, y: it.y + oy, w: wMax, h: hTot };
        if (r.x < 4 || r.y < 4 || r.x + r.w > this.w - 4 || r.y + r.h > this.h - 4) continue;
        if (!placed.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y)) {
          chosen = ci;
          rect = r;
          break;
        }
      }
      if (!rect) {
        // geen vrije plek: alleen de callsign tonen (of overslaan bij grote drukte)
        if (items.length > 25 && !hl) continue;
        if (!hl) {
          lines.splice(1);
          ctx.font = lines[0].font;
          wMax = ctx.measureText(lines[0].text).width;
        }
        const h1 = lh * lines.length;
        const alt: [number, number][] = [[off, -off - h1], [-off - wMax, -off - h1], [off, off], [-off - wMax, off]];
        chosen = alt.findIndex(([ox, oy]) => {
          const r = { x: it.x + ox, y: it.y + oy, w: wMax, h: h1 };
          return !placed.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y);
        });
        if (chosen < 0) chosen = 0;
        rect = { x: it.x + alt[chosen][0], y: it.y + alt[chosen][1], w: wMax, h: h1 };
      }
      ds.labelPos = chosen;
      placed.push(rect);
      // verbindingslijntje
      const ax = rect.x < it.x ? rect.x + rect.w : rect.x;
      const ay = rect.y < it.y ? rect.y + rect.h : rect.y;
      ctx.strokeStyle = 'rgba(150,155,170,0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(it.x, it.y);
      ctx.lineTo(ax, ay);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((l, i) => {
        ctx.font = l.font;
        ctx.fillStyle = l.color;
        ctx.fillText(l.text, rect!.x, rect!.y + i * lh + (i === 0 ? 0 : fb * 0.1));
      });
    }
  }

  private drawStarNames(): void {
    const ctx = this.ctx;
    ctx.font = `${this.fontBase * 0.85}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const h = this.fontBase;
    for (const n of this.starNames) {
      const r = { x: n.x, y: n.y - h / 2, w: ctx.measureText(n.name).width, h };
      if (this.placed.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y)) continue;
      this.placed.push(r);
      ctx.fillStyle = `rgba(160,170,190,${n.alpha})`;
      ctx.fillText(n.name, n.x, n.y);
    }
  }

  private drawOverlay(now: number): void {
    const ctx = this.ctx;
    const d = this.cfg!.display;
    const fb = this.fontBase;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    let y = this.h - fb * 1.5;
    if (d.layers.clock) {
      ctx.font = `300 ${fb * 2.4}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(200,205,215,0.7)';
      ctx.fillText(fmtTime(now, this.cfg!.location.timezone || null, d.language), fb * 1.5, y);
      y -= fb * 3;
    }
    if (d.layers.infoPanel) {
      const vis = this.aircraft.filter((a) => this.visible(a));
      ctx.font = `${fb}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(160,165,178,0.7)';
      ctx.fillText(`${vis.length} ${t(d.language).aircraft} · ${this.sats.length} sat · ${this.cfg!.location.name}`, fb * 1.5, y);
    }
  }

  private drawTestPattern(): void {
    const ctx = this.ctx;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(this.cx, this.cy, this.R, this.R * this.aspect, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(this.cx, this.cy, (this.R * i) / 4, (this.R * i * this.aspect) / 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let a = 0; a < 360; a += 45) {
      const [x, y] = this.polar(a, 1);
      ctx.beginPath();
      ctx.moveTo(this.cx, this.cy);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    // noordpijl
    const [nx, ny] = this.polar(0, 0.9);
    ctx.fillStyle = '#ff5a3c';
    ctx.beginPath();
    ctx.arc(nx, ny, 10, 0, Math.PI * 2);
    ctx.fill();
    // hoekmarkers van het beeld
    ctx.strokeStyle = '#3cf';
    ctx.lineWidth = 3;
    const m = 30;
    for (const [x, y, sx, sy] of [[0, 0, 1, 1], [this.w, 0, -1, 1], [0, this.h, 1, -1], [this.w, this.h, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(x + sx * 2, y + sy * m);
      ctx.lineTo(x + sx * 2, y + sy * 2);
      ctx.lineTo(x + sx * m, y + sy * 2);
      ctx.stroke();
    }
    const lang = this.cfg!.display.language;
    ctx.fillStyle = '#fff';
    ctx.font = `${this.fontBase * 1.2}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lang === 'nl' ? 'KALIBRATIE – rode stip = noord · cirkel = horizon' : 'CALIBRATION – red dot = north · circle = horizon', this.cx, this.cy - this.fontBase * 1.2);
    ctx.fillText(`${this.w}×${this.h}px · ${lang === 'nl' ? 'oost' : 'east'} ${this.mirror ? (lang === 'nl' ? 'links' : 'left') : (lang === 'nl' ? 'rechts' : 'right')}`, this.cx, this.cy + this.fontBase * 1.2);
    const [ex, ey] = this.polar(90, 0.8);
    ctx.fillText(t(lang).E, ex, ey);
  }

  private banner(text: string): void {
    const ctx = this.ctx;
    ctx.font = `${this.fontBase}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,140,100,0.85)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(text, this.w / 2, this.fontBase);
  }

  private cornerTag(text: string): void {
    const ctx = this.ctx;
    ctx.font = `600 ${this.fontBase * 0.8}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(160,165,178,0.45)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(text, this.w - this.fontBase, this.fontBase);
  }

  private centerText(text: string, alpha: number): void {
    const ctx = this.ctx;
    ctx.font = `300 ${Math.max(18, Math.min(this.w, this.h) / 18)}px system-ui, sans-serif`;
    ctx.fillStyle = `rgba(220,225,235,${alpha})`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    text.split('\n').forEach((l, i, arr) => ctx.fillText(l, this.w / 2, this.h / 2 + (i - (arr.length - 1) / 2) * Math.min(this.w, this.h) / 14));
  }
}
