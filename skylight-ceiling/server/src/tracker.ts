// Combineert ruwe brongegevens tot toestellen met spoor, afgeleide geometrie en verrijking.
import type { Aircraft, SkylightConfig, TrailPoint, RouteInfo } from './shared/types.js';
import type { RawAircraft } from './sources/types.js';
import { lookAngles, distanceKm, routeIsPlausible, KM_PER_NM } from './shared/geo.js';
import { typeName } from './refdata.js';
import type { Enricher } from './enrichment.js';

const FT_TO_M = 0.3048;

export class Tracker {
  private trails = new Map<string, TrailPoint[]>();
  maxRangeSeenKm = 0;
  withPosition = 0;
  total = 0;

  constructor(private cfg: () => SkylightConfig, private enricher: Enricher) {}

  update(raw: RawAircraft[], now = Date.now()): Aircraft[] {
    const c = this.cfg();
    const { lat: oLat, lon: oLon, altitudeM } = c.location;
    const keepMs = Math.max(30, c.display.trailSeconds) * 1000;
    const out: Aircraft[] = [];
    const seen = new Set<string>();
    this.total = raw.length;
    this.withPosition = 0;

    for (const r of raw) {
      if (r.lat == null || r.lon == null || r.seenPosS > Math.min(60, c.source.aircraftTimeoutS)) continue;
      this.withPosition++;
      seen.add(r.hex);
      const altFt = r.altFt ?? null;
      const la = lookAngles(oLat, oLon, altitudeM, r.lat, r.lon, (altFt ?? 0) * FT_TO_M);
      if (la.groundKm > this.maxRangeSeenKm && !r.demo) this.maxRangeSeenKm = la.groundKm;

      // spoor
      let trail = this.trails.get(r.hex);
      if (!trail) this.trails.set(r.hex, (trail = []));
      const posTime = now - r.seenPosS * 1000;
      const last = trail[trail.length - 1];
      if (!last || (last[0] !== r.lat || last[1] !== r.lon) && posTime - last[3] >= 900) trail.push([r.lat, r.lon, altFt ?? 0, posTime]);
      while (trail.length && now - trail[0][3] > keepMs) trail.shift();
      if (trail.length > 400) trail.splice(0, trail.length - 400);

      // verrijking
      let registration = r.registration ?? null;
      let typeCode = r.typeCode ?? null;
      let tName = typeName(typeCode);
      let route: RouteInfo | null = null;
      if (r.demo) {
        route = { origin: r.demo.origin, destination: r.demo.destination, plausible: true, source: 'demo' };
      } else {
        const e = this.enricher.lookup(r.hex, r.callsign ?? null);
        if (e.info) {
          registration ??= e.info.registration;
          typeCode ??= e.info.typeCode;
          tName ??= e.info.typeName ?? typeName(typeCode);
        }
        if (e.hasRoute && (e.origin || e.destination)) {
          const plausible = !c.enrichment.routePlausibility || !e.origin || !e.destination || routeIsPlausible(r.lat, r.lon, e.origin.lat, e.origin.lon, e.destination.lat, e.destination.lon);
          route = { origin: e.origin, destination: e.destination, plausible, source: 'adsbdb' };
        }
      }

      let distToGoKm: number | null = null;
      let etaMs: number | null = null;
      if (route?.destination && route.plausible) {
        distToGoKm = distanceKm(r.lat, r.lon, route.destination.lat, route.destination.lon);
        if (r.gsKt && r.gsKt > 60 && !r.onGround) etaMs = now + (distToGoKm / (r.gsKt * KM_PER_NM)) * 3600_000;
      }

      out.push({
        hex: r.hex,
        callsign: r.callsign ?? null,
        registration,
        typeCode,
        typeName: tName,
        category: r.category ?? null,
        lat: r.lat,
        lon: r.lon,
        altFt,
        onGround: !!r.onGround,
        gsKt: r.gsKt ?? null,
        trackDeg: r.trackDeg ?? null,
        vertRateFpm: r.vertRateFpm ?? null,
        squawk: r.squawk ?? null,
        emergency: !!r.emergency,
        rssi: r.rssi ?? null,
        seenPosS: r.seenPosS,
        distanceKm: Math.round(la.groundKm * 100) / 100,
        bearingDeg: Math.round(la.azDeg * 10) / 10,
        elevationDeg: Math.round(la.elDeg * 10) / 10,
        route: route && route.plausible ? route : route ? { ...route } : null,
        distToGoKm: distToGoKm !== null ? Math.round(distToGoKm) : null,
        etaMs,
        trail: trail.slice(),
        demo: !!r.demo || undefined,
      });
    }
    for (const k of this.trails.keys()) if (!seen.has(k)) this.trails.delete(k);
    return out.sort((a, b) => a.distanceKm - b.distanceKm);
  }
}
