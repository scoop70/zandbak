// Vlakbij – bijzondere horeca/uitgaansplekken uit OpenStreetMap (Overpass API).
// Werkt in de browser én in Node. Let op: OSM bevat géén beoordelingen of Michelinsterren;
// "bijzonder" wordt bepaald uit de OSM-tags (monument, molen, historisch gebouw, brouwerij, Wikipedia-link …).

import { RADIUS_KM, haversineKm } from './core.js';
import { getJson } from './wiki.js';

export const OVERPASS = 'https://overpass-api.de/api/interpreter';
export const HORECA_MIN_SCORE = 2.5;

const AMENITY_NL = {
  restaurant: 'restaurant', cafe: 'café', bar: 'bar', pub: 'kroeg', biergarten: 'biergarten', nightclub: 'club',
};
const CRAFT_NL = { brewery: 'brouwerij', distillery: 'stokerij', winery: 'wijnmakerij' };

// Gebouw- of objecttypen die een horecazaak bijzonder maken → Nederlandse omschrijving.
const SPECIAL_BUILDING = {
  windmill: 'een molen', watermill: 'een watermolen', mill: 'een molen', church: 'een (voormalige) kerk',
  chapel: 'een (voormalige) kapel', castle: 'een kasteel', fort: 'een fort', bunker: 'een bunker',
  lighthouse: 'een vuurtoren', water_tower: 'een watertoren', train_station: 'een (voormalig) stationsgebouw',
  farm: 'een boerderij', barn: 'een schuur', ship: 'een schip', houseboat: 'een woonboot', boathouse: 'een botenhuis',
  greenhouse: 'een kas', windpump: 'een windmotor', pumping_station: 'een gemaal', tower: 'een toren',
  manor: 'een landhuis', city_gate: 'een stadspoort', monastery: 'een klooster', school: 'een (voormalige) school',
};

const CUISINE_NL = {
  regional: 'regionaal', dutch: 'Hollands', french: 'Frans', italian: 'Italiaans', pizza: 'pizza', fish: 'vis',
  seafood: 'vis en zeevruchten', steak_house: 'steakhouse', asian: 'Aziatisch', chinese: 'Chinees', indonesian: 'Indonesisch',
  japanese: 'Japans', sushi: 'sushi', thai: 'Thais', indian: 'Indiaas', greek: 'Grieks', turkish: 'Turks',
  spanish: 'Spaans', tapas: 'tapas', mediterranean: 'mediterraan', international: 'internationaal',
  vegetarian: 'vegetarisch', vegan: 'veganistisch', pancake: 'pannenkoeken', coffee_shop: 'koffie', cake: 'gebak',
  ice_cream: 'ijs', burger: 'burgers', barbecue: 'barbecue', surinamese: 'Surinaams', german: 'Duits', belgian: 'Belgisch',
};

const NAME_RE = /\b(molen|fort|kasteel|sluis|veer|pont|boot|schip|herberg|tol|tolhuis|kerk|kapel|toren|station|boerderij|hoeve|gemaal|wijngaard|brouwerij|stokerij|oude?|aloude|vuurtoren|watertoren|bunker|klooster|poort|kluis|smidse|pakhuis)\b/i;

export function overpassAroundQuery(center, radiusM = RADIUS_KM * 1000) {
  const a = `(around:${Math.round(radiusM)},${center.lat.toFixed(5)},${center.lon.toFixed(5)})`;
  return `[out:json][timeout:40];
(
  nwr["amenity"~"^(restaurant|cafe|bar|pub|biergarten|nightclub)$"]["name"][!"brand"][!"brand:wikidata"]${a};
  nwr["craft"~"^(brewery|distillery|winery)$"]["name"][!"brand"]${a};
  nwr["microbrewery"="yes"]["name"]${a};
);
out center tags 4000;`;
}

export function overpassByIdQuery(type, id) {
  return `[out:json][timeout:15];${type}(${Number(id)});out center tags;`;
}

function overpassUrl(query) {
  return `${OVERPASS}?data=${encodeURIComponent(query)}`;
}

export function osmUrl(type, id) {
  return `https://www.openstreetmap.org/${type}/${id}`;
}

function yearOf(startDate) {
  const m = /\b(1[0-9]{3}|20[0-2][0-9])\b/.exec(startDate || '');
  return m ? Number(m[1]) : null;
}

function specialBuilding(t) {
  for (const k of [t.building, t['building:use:original'], t.man_made, t.historic, t['historic:building']]) {
    if (k && SPECIAL_BUILDING[k]) return SPECIAL_BUILDING[k];
  }
  if (t.historic === 'mill' || t.man_made === 'windmill') return 'een molen';
  if (t.floating === 'yes' || t.boat === 'yes') return 'een schip of drijvend paviljoen';
  return null;
}

/** Hoe bijzonder is deze horecaplek? Geeft score + leesbare redenen (alleen op basis van tags). */
export function scoreHoreca(t = {}) {
  const reasons = [];
  let score = 0;
  if (t.brand || t['brand:wikidata']) return { score: -99, reasons: ['keten'] };
  if (t.wikipedia || t.wikidata) { score += 4; reasons.push('heeft een eigen Wikipedia/Wikidata-vermelding'); }
  if (t['ref:rce']) { score += 3; reasons.push(`rijksmonument (monumentnummer ${t['ref:rce']})`); }
  else if (t.heritage) { score += 3; reasons.push('beschermd monument'); }
  else if (t.historic && t.historic !== 'yes') { score += 2; reasons.push('historisch object'); }
  const b = specialBuilding(t);
  if (b) { score += 3; reasons.push(`zit in ${b}`); }
  const y = yearOf(t.start_date);
  if (y && y < 1900) { score += 2; reasons.push(`startjaar volgens OpenStreetMap: ${t.start_date}`); }
  else if (y && y < 1950) { score += 1; reasons.push(`startjaar volgens OpenStreetMap: ${t.start_date}`); }
  if (CRAFT_NL[t.craft]) { score += 2; reasons.push(`is een ${CRAFT_NL[t.craft]}`); }
  if (t.microbrewery === 'yes') { score += 2; reasons.push('brouwt zelf bier'); }
  if (t.amenity === 'biergarten') score += 1;
  if (NAME_RE.test(t.name || '')) score += 1.5;
  return { score, reasons };
}

export function horecaTypeNl(t = {}) {
  return AMENITY_NL[t.amenity] || CRAFT_NL[t.craft] || (t.microbrewery === 'yes' ? 'brouwerij' : 'horecazaak');
}

export function cuisineNl(t = {}) {
  return (t.cuisine || '')
    .split(';')
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((c) => CUISINE_NL[c] || c.replace(/_/g, ' '));
}

const DAYS = { Mo: 'ma', Tu: 'di', We: 'wo', Th: 'do', Fr: 'vr', Sa: 'za', Su: 'zo', PH: 'feestdagen' };
export function openingHoursNl(oh) {
  if (!oh) return '';
  if (oh.trim() === '24/7') return 'dag en nacht open';
  return oh
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, (d) => DAYS[d])
    .replace(/\boff\b/g, 'gesloten')
    .replace(/;\s*/g, '; ');
}

function address(t) {
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  return [street, t['addr:city'] || t['addr:place']].filter(Boolean).join(', ');
}

/** Korte, feitelijke Nederlandse zinnen uit de OSM-tags (voor de sjabloontekst). */
export function osmSentences(t = {}) {
  const type = horecaTypeNl(t);
  const b = specialBuilding(t);
  const out = [];
  let first = `${t.name} is een ${type}`;
  if (b) first += ` in ${b}`;
  const cuisine = cuisineNl(t);
  if (cuisine.length && type === 'restaurant') first += ` (keuken: ${cuisine.join(', ')})`;
  out.push(first + '.');
  if (t['ref:rce']) out.push(`Het pand is een rijksmonument (monumentnummer ${t['ref:rce']}).`);
  else if (t.heritage) out.push('Het pand is een beschermd monument.');
  const y = yearOf(t.start_date);
  if (y && y < 1950) out.push(`Als startjaar staat in OpenStreetMap ${t.start_date} vermeld.`);
  if (t.microbrewery === 'yes') out.push('Er wordt ter plekke bier gebrouwen.');
  return out;
}

/** Alle OSM-gegevens als brontekst voor de AI (alleen feiten uit de tags). */
export function osmFactsText(t = {}) {
  const { reasons } = scoreHoreca(t);
  const lines = [
    `Naam: ${t.name}`,
    `Soort: ${horecaTypeNl(t)}`,
    cuisineNl(t).length ? `Keuken: ${cuisineNl(t).join(', ')}` : null,
    reasons.length ? `Bijzonder volgens OpenStreetMap: ${reasons.join('; ')}` : null,
    t.description ? `Omschrijving in OpenStreetMap: ${t.description}` : null,
    t['description:nl'] ? `Omschrijving in OpenStreetMap: ${t['description:nl']}` : null,
    t.start_date ? `Startdatum in OpenStreetMap: ${t.start_date}` : null,
    address(t) ? `Adres: ${address(t)}` : null,
    t.opening_hours ? `Openingstijden: ${openingHoursNl(t.opening_hours)}` : null,
    t.outdoor_seating === 'yes' ? 'Heeft een terras.' : null,
    t.website || t['contact:website'] ? `Website: ${t.website || t['contact:website']}` : null,
  ].filter(Boolean);
  return lines.join('\n');
}

/** Bijzondere horeca binnen RADIUS_KM, ketens uitgesloten. */
export async function osmHorecaCandidates(center, opts = {}) {
  const data = await getJson(overpassUrl(overpassAroundQuery(center)), { ...opts, timeout: 30000 });
  const out = [];
  const seenNames = new Set();
  for (const el of data?.elements || []) {
    const t = el.tags || {};
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (!t.name || lat == null) continue;
    const { score, reasons } = scoreHoreca(t);
    if (score < HORECA_MIN_SCORE) continue;
    const distKm = haversineKm(center, { lat, lon });
    if (distKm > RADIUS_KM) continue;
    const dedupe = `${t.name.toLowerCase()}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (seenNames.has(dedupe)) continue;
    seenNames.add(dedupe);
    out.push({
      key: `osm:${el.type}/${el.id}`,
      source: 'osm',
      osmType: el.type,
      osmId: el.id,
      lang: null,
      title: t.name,
      description: reasons.join('; '),
      qid: t.wikidata || null,
      lat,
      lon,
      distKm,
      kind: 'horeca',
      score: Math.round((score - distKm * 0.12) * 100) / 100,
      tags: t,
    });
  }
  return out;
}

/** Eén OSM-object ophalen (de server doet dit zelf, zodat de AI alleen echte OSM-data krijgt). */
export async function osmElement(type, id, opts = {}) {
  if (!['node', 'way', 'relation'].includes(type) || !Number.isInteger(Number(id))) throw new Error('Ongeldig OSM-object');
  const data = await getJson(overpassUrl(overpassByIdQuery(type, id)), opts);
  const el = data?.elements?.[0];
  if (!el?.tags?.name) throw new Error('OSM-object niet gevonden');
  return { tags: el.tags, lat: el.lat ?? el.center?.lat, lon: el.lon ?? el.center?.lon, url: osmUrl(type, id) };
}

/** "nl:Titel" uit de wikipedia-tag → { lang, title } */
export function parseWikipediaTag(v) {
  const m = /^([a-z]{2,3}):(.+)$/.exec(v || '');
  return m ? { lang: m[1], title: m[2] } : null;
}
