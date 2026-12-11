// Astronomische hulpfuncties: coördinaatstelsels, schaaltransformatie, maanpositie, opmaak.
// Wereldassen (three.js): +x = RA 0h op de evenaar, +y = hemelnoordpool, -z = RA 6h.
// Eenheid in lineaire modus: 1 = 1 lichtjaar.
import * as THREE from 'three';

export const DEG = Math.PI / 180;
export const KM_PER_LY = 9.4607e12;

/** Equatoriale cartesische vector (x→RA0, y→RA6h, z→NCP) naar three.js-assen. */
export function eqToThree(x, y, z, out = new THREE.Vector3()) {
  return out.set(x, z, -y);
}

/** Eenheidsvector voor RA/Dec in graden. */
export function radecToUnit(raDeg, decDeg, out = new THREE.Vector3()) {
  const a = raDeg * DEG, d = decDeg * DEG;
  return eqToThree(Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d), out);
}

// IAU-rotatiematrix ICRS → galactisch (Hipparcos, ESA 1997).
const G = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [ 0.4941094279, -0.4448296300,  0.7469822445],
  [-0.8676661490, -0.1980763734,  0.4559837762],
];

/** RA/Dec → galactische lengte/breedte (graden). */
export function eqToGal(raDeg, decDeg) {
  const a = raDeg * DEG, d = decDeg * DEG;
  const v = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  const g = G.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  let l = Math.atan2(g[1], g[0]) / DEG; if (l < 0) l += 360;
  return { l, b: Math.asin(g[2]) / DEG };
}

/** Galactische cartesische vector (x→GC, y→l=90°, z→NGP) naar three.js-assen. */
export function galToThree(gx, gy, gz, out = new THREE.Vector3()) {
  // equatoriaal = Gᵀ · galactisch
  const x = G[0][0] * gx + G[1][0] * gy + G[2][0] * gz;
  const y = G[0][1] * gx + G[1][1] * gy + G[2][1] * gz;
  const z = G[0][2] * gx + G[1][2] * gy + G[2][2] * gz;
  return eqToThree(x, y, z, out);
}

/* ---------- Radiale schaal ----------
 * Lineair: r = d (astronomisch correct, 1 eenheid = 1 lj).
 * Logaritmisch: r = K·log10(1 + d/d0). Richtingen blijven exact; alleen de afstand
 * langs de zichtlijn wordt gecomprimeerd (vergelijkbaar met een kaartprojectie die
 * hoeken behoudt maar afstanden vervormt). t ∈ [0,1] mengt beide voor animaties. */
export const LOG_K = 1000, LOG_D0 = 1;
export function radialLog(d) { return LOG_K * Math.log10(1 + d / LOG_D0); }
export function radial(d, t) { return t <= 0 ? d : t >= 1 ? radialLog(d) : d + (radialLog(d) - d) * t; }

/* ---------- Maan (hoofdtermen van de maanbaan, ~0,3° nauwkeurig) ---------- */
export function moonPosition(date = new Date()) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (218.316 + 13.176396 * n) * DEG;
  const M = (134.963 + 13.064993 * n) * DEG;
  const F = (93.272 + 13.229350 * n) * DEG;
  const D = (297.850 + 12.190749 * n) * DEG;      // gemiddelde elongatie
  const Ms = (357.529 + 0.98560028 * n) * DEG;     // anomalie zon
  const lon = L + DEG * (6.289 * Math.sin(M) + 1.274 * Math.sin(2 * D - M) + 0.658 * Math.sin(2 * D)
    + 0.214 * Math.sin(2 * M) - 0.186 * Math.sin(Ms) - 0.114 * Math.sin(2 * F));
  const lat = DEG * (5.128 * Math.sin(F) + 0.281 * Math.sin(M + F) + 0.278 * Math.sin(M - F) + 0.173 * Math.sin(2 * D - F));
  const km = 385001 - 20905 * Math.cos(M) - 3699 * Math.cos(2 * D - M) - 2956 * Math.cos(2 * D);
  const eps = 23.4393 * DEG;
  const x = Math.cos(lat) * Math.cos(lon);
  const y = Math.cos(eps) * Math.cos(lat) * Math.sin(lon) - Math.sin(eps) * Math.sin(lat);
  const z = Math.sin(eps) * Math.cos(lat) * Math.sin(lon) + Math.cos(eps) * Math.sin(lat);
  let ra = Math.atan2(y, x) / DEG; if (ra < 0) ra += 360;
  return { ra, dec: Math.asin(z) / DEG, km, ly: km / KM_PER_LY, lon: lon / DEG, date };
}

/* ---------- Zon (Almanac-benadering, ~0,01°) ---------- */
export const KM_PER_AU = 149597870.7;
export function sunPosition(date = new Date()) {
  const n = date.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * n) * DEG;
  const q = 280.459 + 0.98564736 * n;
  const lon = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.00000036 * n) * DEG;
  let ra = Math.atan2(Math.cos(eps) * Math.sin(lon), Math.cos(lon)) / DEG; if (ra < 0) ra += 360;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lon)) / DEG;
  const au = 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g);
  const km = au * KM_PER_AU;
  return { ra, dec, au, km, ly: km / KM_PER_LY, lon: lon / DEG, date };
}

/** Moment het dichtst bij 'date' waarop de maan een gegeven elongatie heeft
 *  (lengteverschil maan − zon: 0° = nieuw, 90° = eerste kwartier, 180° = vol, 270° = laatste kwartier). */
export function nearestPhase(date = new Date(), elongDeg = 180) {
  let t = date.getTime();
  for (let i = 0; i < 12; i++) {
    const d = ((moonPosition(new Date(t)).lon - sunPosition(new Date(t)).lon - elongDeg) % 360 + 540) % 360 - 180;
    t -= d / 12.1907 * 86400000; // synodische snelheid ≈ 12,19°/dag
    if (Math.abs(d) < 1e-4) break;
  }
  return new Date(t);
}

export const nearestFullMoon = (date = new Date()) => nearestPhase(date, 180);

/** Startmoment voor zon, maan en aardbelichting: de volle maan van de eerste maanfoto. */
export const SCENE_EPOCH = nearestFullMoon(new Date());

/** Positiehoek (N via O) van het midden van de verlichte maanrand (Meeus 48.5). */
export function brightLimbPA(moon, sun) {
  const a = (sun.ra - moon.ra) * DEG, d0 = sun.dec * DEG, d = moon.dec * DEG;
  const chi = Math.atan2(Math.cos(d0) * Math.sin(a), Math.sin(d0) * Math.cos(d) - Math.cos(d0) * Math.sin(d) * Math.cos(a)) / DEG;
  return (chi + 360) % 360;
}

/** Naam van de maanfase bij een elongatie (lengteverschil maan − zon, graden). */
export function phaseName(el) {
  el = (el % 360 + 360) % 360;
  if (el < 6 || el > 354) return 'nieuwe maan';
  if (Math.abs(el - 180) < 6) return 'volle maan';
  if (Math.abs(el - 90) < 6) return 'eerste kwartier';
  if (Math.abs(el - 270) < 6) return 'laatste kwartier';
  return el < 90 ? 'wassende sikkel' : el < 180 ? 'wassende maan' : el < 270 ? 'afnemende maan' : 'afnemende sikkel';
}

/** Zonsrichting (voor de dag/nacht-belichting van de aarde). */
export function sunDirection(date = SCENE_EPOCH, out = new THREE.Vector3()) {
  const s = sunPosition(date);
  return radecToUnit(s.ra, s.dec, out);
}

/* ---------- Opmaak (nl-NL) ---------- */
const nf = (d) => new Intl.NumberFormat('nl-NL', { maximumFractionDigits: d });
export function fmtLy(ly) {
  if (ly === 0) return '0 lj';
  if (ly < 1e-6) return `${nf(0).format(ly * KM_PER_LY)} km (${nf(2).format(ly * 31557600)} lichtseconde)`;
  if (ly < 0.1) return `${nf(ly * 63241 < 10 ? 3 : 0).format(ly * 63241)} AE (${nf(1).format(ly * 525960)} lichtminuut)`;
  if (ly >= 1e6) return `${nf(2).format(ly / 1e6)} miljoen lj`;
  return `${nf(ly < 10 ? 2 : 0).format(ly)} lj`;
}
export function fmtLyShort(ly) {
  if (ly < 1e-6) return `${nf(0).format(ly * KM_PER_LY)} km`;
  if (ly < 0.1) return `${nf(ly * 63241 < 10 ? 2 : 0).format(ly * 63241)} AE`;
  if (ly >= 1e6) return `${nf(2).format(ly / 1e6)} mln lj`;
  return `${nf(ly < 10 ? 2 : 0).format(ly)} lj`;
}
export function fmtRA(deg) {
  const h = deg / 15, hh = Math.floor(h), m = (h - hh) * 60, mm = Math.floor(m), s = (m - mm) * 60;
  return `${hh}h ${String(mm).padStart(2, '0')}m ${s.toFixed(1).padStart(4, '0')}s`;
}
export function fmtDec(deg) {
  const sg = deg < 0 ? '−' : '+', a = Math.abs(deg), d = Math.floor(a), m = (a - d) * 60, mm = Math.floor(m), s = (m - mm) * 60;
  return `${sg}${d}° ${String(mm).padStart(2, '0')}′ ${s.toFixed(0).padStart(2, '0')}″`;
}
export const fmtNum = (v, d = 0) => nf(d).format(v);
