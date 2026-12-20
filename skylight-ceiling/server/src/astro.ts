// Zon, maan en planeten via astronomy-engine (nauwkeurig tot ~1 boogminuut).
import * as Astronomy from 'astronomy-engine';
import type { BodyPos, SkyFrame, SkylightConfig } from './shared/types.js';

const BODIES: { id: BodyPos['id']; body: Astronomy.Body; nl: string; en: string }[] = [
  { id: 'sun', body: Astronomy.Body.Sun, nl: 'Zon', en: 'Sun' },
  { id: 'moon', body: Astronomy.Body.Moon, nl: 'Maan', en: 'Moon' },
  { id: 'mercury', body: Astronomy.Body.Mercury, nl: 'Mercurius', en: 'Mercury' },
  { id: 'venus', body: Astronomy.Body.Venus, nl: 'Venus', en: 'Venus' },
  { id: 'mars', body: Astronomy.Body.Mars, nl: 'Mars', en: 'Mars' },
  { id: 'jupiter', body: Astronomy.Body.Jupiter, nl: 'Jupiter', en: 'Jupiter' },
  { id: 'saturn', body: Astronomy.Body.Saturn, nl: 'Saturnus', en: 'Saturn' },
];

export function computeSky(cfg: SkylightConfig, date = new Date()): SkyFrame {
  const obs = new Astronomy.Observer(cfg.location.lat, cfg.location.lon, cfg.location.altitudeM);
  const time = Astronomy.MakeTime(date);
  const bodies: BodyPos[] = [];
  let sunEl = -90;
  for (const b of BODIES) {
    const eq = Astronomy.Equator(b.body, time, obs, true, true);
    const hor = Astronomy.Horizon(time, obs, eq.ra, eq.dec, 'normal');
    let mag: number | null = null;
    const pos: BodyPos = { id: b.id, name: cfg.display.language === 'nl' ? b.nl : b.en, azDeg: hor.azimuth, elDeg: hor.altitude, mag };
    if (b.id === 'sun') sunEl = hor.altitude;
    else {
      const ill = Astronomy.Illumination(b.body, time);
      pos.mag = Math.round(ill.mag * 10) / 10;
      if (b.id === 'moon') {
        const phase = Astronomy.MoonPhase(time); // 0 = nieuw, 90 = eerste kwartier, 180 = vol
        pos.phase = ill.phase_fraction;
        pos.phaseAngleDeg = phase;
        pos.waxing = phase < 180;
      }
    }
    bodies.push(pos);
  }
  return { type: 'sky', ts: date.getTime(), bodies, sunElDeg: sunEl };
}
