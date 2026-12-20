// Eenheden en teksten (nl/en).
import type { Language, Units } from '../../../server/src/shared/types';
import { KM_PER_MI, KM_PER_NM } from '../../../server/src/shared/geo';

const T = {
  nl: { local: 'lokaal', toGo: 'te gaan', ground: 'grond', N: 'N', E: 'O', S: 'Z', W: 'W', aircraft: 'toestellen', noSignal: 'Geen verbinding met de Skylight-server…', demo: 'DEMO' },
  en: { local: 'local', toGo: 'to go', ground: 'ground', N: 'N', E: 'E', S: 'S', W: 'W', aircraft: 'aircraft', noSignal: 'No connection to the Skylight server…', demo: 'DEMO' },
};
export const t = (lang: Language) => T[lang];

const nf = (lang: Language, digits = 0) => new Intl.NumberFormat(lang === 'nl' ? 'nl-NL' : 'en-US', { maximumFractionDigits: digits });

export function fmtAlt(ft: number | null, units: Units, lang: Language): string {
  if (ft === null) return '';
  if (units === 'metric') return `${nf(lang).format(Math.round((ft * 0.3048) / 10) * 10)} m`;
  return `${nf(lang).format(Math.round(ft / 25) * 25)} ft`;
}

export function fmtSpeed(kt: number | null, units: Units, lang: Language): string {
  if (kt === null) return '';
  if (units === 'metric') return `${nf(lang).format(Math.round(kt * 1.852))} km/h`;
  if (units === 'imperial') return `${nf(lang).format(Math.round(kt * 1.15078))} mph`;
  return `${Math.round(kt)} kt`;
}

export function fmtDist(km: number, units: Units, lang: Language, digits = 0): string {
  if (units === 'metric') return `${nf(lang, digits).format(km)} km`;
  if (units === 'imperial') return `${nf(lang, digits).format(km / KM_PER_MI)} mi`;
  return `${nf(lang, digits).format(km / KM_PER_NM)} NM`;
}

/** km per weergave-eenheid */
export function unitKm(units: Units): number {
  return units === 'metric' ? 1 : units === 'imperial' ? KM_PER_MI : KM_PER_NM;
}
export function unitLabel(units: Units): string {
  return units === 'metric' ? 'km' : units === 'imperial' ? 'mi' : 'NM';
}

const timeFmtCache = new Map<string, Intl.DateTimeFormat>();
export function fmtTime(ms: number, tz: string | null | undefined, lang: Language): string {
  const key = `${tz}|${lang}`;
  let f = timeFmtCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz || undefined });
    } catch {
      f = new Intl.DateTimeFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
    }
    timeFmtCache.set(key, f);
  }
  return f.format(ms);
}

/** "Mooie" stapgrootte voor afstandsringen (1-2-5 reeks). */
export function niceStep(rangeUnits: number, targetRings = 6): number {
  const raw = rangeUnits / targetRings;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}
