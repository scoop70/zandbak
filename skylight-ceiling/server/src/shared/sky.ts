// Snelle sterrenkundige omrekeningen voor sterren (J2000 -> datum -> horizon).
// Nauwkeurigheid ~0,05°: ruim voldoende voor een plafondprojectie.
import { DEG, RAD, norm360 } from './geo.js';

export function julianDate(ms: number): number {
  return ms / 86400000 + 2440587.5;
}

/** Greenwich Mean Sidereal Time in graden (IAU 1982). */
export function gmstDeg(ms: number): number {
  const jd = julianDate(ms);
  const T = (jd - 2451545.0) / 36525;
  return norm360(280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T - (T * T * T) / 38710000);
}

/** Lokale sterrentijd in graden. */
export function lstDeg(ms: number, lonDeg: number): number {
  return norm360(gmstDeg(ms) + lonDeg);
}

/** Eenvoudige precessie J2000 -> datum (rigoureus genoeg voor enkele decennia). */
export function precess(raDeg: number, decDeg: number, ms: number): [number, number] {
  const years = (julianDate(ms) - 2451545.0) / 365.25;
  const m = 46.1244 / 3600; // graden/jaar
  const n = 20.0431 / 3600;
  const ra = raDeg * DEG, dec = decDeg * DEG;
  const cosd = Math.cos(dec);
  const dRa = (m + n * Math.sin(ra) * (Math.abs(cosd) < 1e-6 ? 0 : Math.tan(dec))) * years;
  const dDec = n * Math.cos(ra) * years;
  return [norm360(raDeg + dRa), decDeg + dDec];
}

/** Equatoriaal (RA/Dec in graden) -> horizon (az vanaf noord over oost, alt) in graden. */
export function equToHor(raDeg: number, decDeg: number, latDeg: number, lstDegrees: number): [number, number] {
  const H = (lstDegrees - raDeg) * DEG;
  const d = decDeg * DEG, p = latDeg * DEG;
  const sinAlt = Math.sin(d) * Math.sin(p) + Math.cos(d) * Math.cos(p) * Math.cos(H);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const y = -Math.cos(d) * Math.sin(H);
  const x = Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.sin(p) * Math.cos(H);
  return [norm360(Math.atan2(y, x) * RAD), alt * RAD];
}

/** Atmosferische refractie (Bennett), in graden, toe te voegen aan de ware hoogte. */
export function refractionDeg(altDeg: number): number {
  if (altDeg < -1) return 0;
  return 1.02 / Math.tan((altDeg + 10.3 / (altDeg + 5.11)) * DEG) / 60;
}

/** Kleur bij B-V kleurindex (benadering zwarte straler). */
export function bvToRgb(bv: number): [number, number, number] {
  const t = Math.max(-0.4, Math.min(2.0, bv));
  if (t < 0.0) return [170, 191, 255];
  if (t < 0.4) return [202 + (t / 0.4) * 30, 215 + (t / 0.4) * 20, 255];
  if (t < 0.8) return [248, 247 - ((t - 0.4) / 0.4) * 10, 255 - ((t - 0.4) / 0.4) * 50];
  if (t < 1.4) return [255, 230 - ((t - 0.8) / 0.6) * 40, 200 - ((t - 0.8) / 0.6) * 80];
  return [255, 180, 110];
}
