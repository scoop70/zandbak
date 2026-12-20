// Geodetische hulpfuncties (WGS84). Pure functies, gedeeld door server en client.

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const EARTH_R_KM = 6371.0088; // gemiddelde straal (IUGG)
const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);

export const KM_PER_NM = 1.852;
export const KM_PER_MI = 1.609344;
export const FT_PER_M = 3.280839895;

export function norm360(a: number): number {
  return ((a % 360) + 360) % 360;
}

/** Grootcirkelafstand (haversine) in km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initiële koers (grootcirkel) van punt 1 naar punt 2, 0..360 vanaf noord. */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return norm360(Math.atan2(y, x) * RAD);
}

/** Bestemmingspunt vanaf startpunt met koers en afstand (km) over de grootcirkel. */
export function destinationPoint(lat: number, lon: number, brgDeg: number, distKm: number): [number, number] {
  const d = distKm / EARTH_R_KM, b = brgDeg * DEG, p1 = lat * DEG, l1 = lon * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 * RAD, ((l2 * RAD + 540) % 360) - 180];
}

/** Geodetisch (lat, lon, h in m) -> ECEF (m). */
export function geodeticToEcef(lat: number, lon: number, hM: number): [number, number, number] {
  const p = lat * DEG, l = lon * DEG;
  const sp = Math.sin(p), cp = Math.cos(p);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  return [(N + hM) * cp * Math.cos(l), (N + hM) * cp * Math.sin(l), (N * (1 - WGS84_E2) + hM) * sp];
}

/** ECEF-vector -> lokaal East-North-Up t.o.v. waarnemer. */
export function ecefToEnu(dx: number, dy: number, dz: number, lat: number, lon: number): [number, number, number] {
  const p = lat * DEG, l = lon * DEG;
  const sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
  const e = -sl * dx + cl * dy;
  const n = -sp * cl * dx - sp * sl * dy + cp * dz;
  const u = cp * cl * dx + cp * sl * dy + sp * dz;
  return [e, n, u];
}

export interface LookAngles {
  azDeg: number;
  elDeg: number;
  slantKm: number;
  groundKm: number;
}

/** Azimut/elevatie/schuine afstand van een doel gezien vanaf de waarnemer (houdt rekening met aardkromming). */
export function lookAngles(obsLat: number, obsLon: number, obsHm: number, lat: number, lon: number, hM: number): LookAngles {
  const o = geodeticToEcef(obsLat, obsLon, obsHm);
  const t = geodeticToEcef(lat, lon, hM);
  const [e, n, u] = ecefToEnu(t[0] - o[0], t[1] - o[1], t[2] - o[2], obsLat, obsLon);
  const horiz = Math.hypot(e, n);
  return {
    azDeg: norm360(Math.atan2(e, n) * RAD),
    elDeg: Math.atan2(u, horiz) * RAD,
    slantKm: Math.hypot(e, n, u) / 1000,
    groundKm: distanceKm(obsLat, obsLon, lat, lon),
  };
}

/**
 * Extrapoleer een positie met grondsnelheid (kt) en koers over dt seconden.
 * Voor korte tijden (< 1 min) is dit nauwkeurig genoeg op grootcirkel.
 */
export function deadReckon(lat: number, lon: number, gsKt: number, trackDeg: number, dtS: number): [number, number] {
  const distKm = (gsKt * KM_PER_NM * dtS) / 3600;
  if (distKm <= 0) return [lat, lon];
  return destinationPoint(lat, lon, trackDeg, distKm);
}

/**
 * Plausibiliteit van een route: ligt het toestel binnen een "corridor" tussen herkomst en bestemming?
 * (som van afstanden naar beide eindpunten mag max. factor * directe afstand + marge zijn)
 */
export function routeIsPlausible(lat: number, lon: number, oLat: number, oLon: number, dLat: number, dLon: number, factor = 1.25, marginKm = 150): boolean {
  const direct = distanceKm(oLat, oLon, dLat, dLon);
  const via = distanceKm(oLat, oLon, lat, lon) + distanceKm(lat, lon, dLat, dLon);
  return via <= direct * factor + marginKm;
}
