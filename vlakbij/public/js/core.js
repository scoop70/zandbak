// Vlakbij – pure functies, gedeeld door browser, server en tests.
// Geen DOM, geen netwerk: alleen rekenen, scoren en tekst bewerken.

export const RADIUS_KM = 20;
export const GEOSEARCH_MAX_KM = 10; // Wikipedia-geosearch zoekt per keer maximaal 10 km rond een punt

/** Punt op `km` afstand in richting `bearingDeg` (0 = noord), op de bol. */
export function destination(p, km, bearingDeg) {
  const R = 6371.0088, d = km / R, b = (bearingDeg * Math.PI) / 180;
  const la1 = (p.lat * Math.PI) / 180, lo1 = (p.lon * Math.PI) / 180;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: (la2 * 180) / Math.PI, lon: ((((lo2 * 180) / Math.PI) + 540) % 360) - 180 };
}

/**
 * Zoekcirkels (straal r) die samen een cirkel met straal R afdekken.
 * R ≤ r: alleen het midden. R ≤ 2r: midden + 6 cirkels op √3·r (precies sluitend bij R = 2r).
 */
export function coverCenters(center, R = RADIUS_KM, r = GEOSEARCH_MAX_KM) {
  if (R <= r) return [center];
  if (R > 2 * r) throw new Error('coverCenters: straal te groot voor één ring');
  const d = Math.sqrt(3) * r * Math.min(1, R / (2 * r));
  return [center, ...[0, 60, 120, 180, 240, 300].map((b) => destination(center, d, b))];
}

/* ---------- Geo ---------- */

export function haversineKm(a, b) {
  const R = 6371.0088;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(km) {
  if (km == null || Number.isNaN(km)) return '';
  if (km < 0.95) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toFixed(1).replace('.', ',')} km`;
}

/* ---------- Kandidaten scoren ---------- */

// Woorden die wijzen op een verrassend, plaatsgebonden verhaal.
const BOOSTS = [
  [/\b(ramp|schipbreuk|scheepswrak|wrak|neergestort|vliegtuigcrash|crash|bommenwerper|explosie|ontploffing|watersnood|overstroming|dijkdoorbraak|aardbeving|stormvloed)/, 3],
  [/\b(legende|sage|volksverhaal|spook|heks|duivel|kabouter|witte wieven|weerwolf|mysterie|raadsel)/, 3],
  [/\b(galg|gerechtsplaats|executie|moord|smokkel|roof|bende|gevangenis|tuchthuis)/, 3],
  [/\b(verdronken|verdwenen|ondergelopen|vergeten|geheime?|verborgen|onderaardse?)/, 3],
  [/\b(kleinste|oudste|grootste|langste|hoogste|diepste|enige|eerste|laatste|record|curiosum|unieke?)/, 3],
  [/\b(meteoriet|zwerfkei|fossiel|mammoet|hunebed|grafheuvel|urnenveld|terp|wierde|vliedberg|motte|ringwalburg)/, 3],
  [/\b(kasteel|ruïne|burcht|fort|schans|linie|bunker|kazemat|vesting|stelling|tankgracht|vliegveld)/, 2],
  [/\b(slag bij|beleg|oorlog|verzet|onderduik|bevrijding|razzia|kamp\b|oorlogsgraf|gedenkteken|monument)/, 2],
  [/\b(vondst|opgraving|archeolog|romein|middeleeuw|viking|klooster|abdij|kapel|bedevaart)/, 2],
  [/\b(eendenkooi|molen|gemaal|sluis|vuurtoren|watertoren|tolhuis|herberg|veerpont|pont|brug|tunnel|toren)/, 2],
  [/\b(natuurgebied|natuurreservaat|landgoed|buitenplaats|ven\b|veen|duin|heide|moeras|bron\b|kwelder|oerbos|boom\b|eik\b|linde\b)/, 2],
  [/\b(kunstwerk|beeld\b|standbeeld|kunstenaar|schrijver|schilder|uitvind|ontdekk)/, 1],
  [/\b(buurtschap|gehucht|rijksmonument|gemeentelijk monument|begraafplaats|kerkhof|museum)/, 1],
  // Anderstalige titels en beschrijvingen (buitenland)
  [/\b(castle|castillo|castell|burg\b|château|castello|fortress|fortaleza|alcazaba|alcázar|ruins?|ruinas?|tower|torre|watchtower|atalaya)/, 2],
  [/\b(battle|batalla|schlacht|bataille|war\b|guerra|siege|asedio)/, 2],
  [/\b(archaeolog|arqueol|yacimiento|roman\b|romano|romana|ibér|iber|necrópolis|necropolis|dolmen|cave|cueva|abrigo|rock art|arte rupestre)/, 2],
  [/\b(monastery|monasterio|convent|convento|hermitage|ermita|santuario|sanctuary|abbey|abadía|church|iglesia|cathedral|catedral)/, 1],
  [/\b(mill|molino|noria|aqueduct|acueducto|bridge|puente|lighthouse|faro|dam\b|presa|embalse|reservoir|canal|acequia)/, 2],
  [/\b(natural park|parque natural|parque regional|nature reserve|reserva natural|sierra|mountain|monte|gorge|cañón|garganta|lagoon|laguna|wetland|humedal|river|río|spring|manantial|fuente)/, 2],
  [/\b(legend|leyenda|ghost|fantasma|mystery|misterio|disaster|desastre|shipwreck|naufragio|earthquake|terremoto|flood|riada|inundación)/, 3],
];

// Onderwerpen die zelden een "wauw"-verhaal opleveren.
const PENALTIES = [
  [/^lijst van\b/, 8],
  [/\b(doorverwijspagina|disambiguation)/, 8],
  [/\b(station|spoorwegstation|spoorlijn|metrostation|bushalte|tramhalte|busstation)\b/, 3],
  [/\b(rijksweg|autosnelweg|provinciale weg|snelweg|afrit|verkeersknooppunt|knooppunt|rotonde)\b/, 3],
  [/\b(voetbalclub|sportclub|sportvereniging|sportpark|stadion|hockeyclub|korfbalvereniging|tennisclub|zwembad)\b/, 3],
  [/\b(basisschool|middelbare school|scholengemeenschap|lyceum|college|hogeschool)\b/, 2],
  [/\b(supermarkt|winkelcentrum|bedrijventerrein|bedrijf|onderneming|omroep|radiozender|krant|muziekgroep|band)\b/, 3],
  [/\b(kieskring|postcode|waterschap|gemeentebestuur|politieke partij)\b/, 3],
];

export function scoreCandidate(c) {
  const hay = `${c.title || ''} | ${c.description || ''}`.toLowerCase();
  let score = 0;
  for (const [re, w] of BOOSTS) if (re.test(hay)) score += w;
  for (const [re, w] of PENALTIES) if (re.test(hay)) score -= w;
  if (c.length) score += Math.max(-1, Math.min(3, Math.log2(c.length / 2500)));
  if (c.kind === 'persoon') score += 1.5;
  if (c.secondary) score -= 1; // anderstalige Wikipedia: alleen als aanvulling
  if (typeof c.distKm === 'number') score -= c.distKm * 0.07; // dichterbij = iets beter (max. −1,4 op 20 km)
  return Math.round(score * 100) / 100;
}

// Gewogen willekeurige keuze: hoge score vaker, maar nooit voorspelbaar.
export function weightedPick(items, rng = Math.random) {
  if (!items.length) return null;
  const weights = items.map((it) => Math.exp((it.score ?? 0) / 2));
  const total = weights.reduce((s, w) => s + w, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

/* ---------- Wikipedia-tekst opschonen ---------- */

const DROP_SECTIONS =
  /^(externe? links?|zie ook|bronnen|bronvermelding|referenties|noten|voetnoten|literatuur|afbeeldingen|galerij|fotogalerij|weblinks?|see also|references|external links|further reading|notes|bibliography|gallery|einzelnachweise|literatur|enlaces externos|referencias|véase también)$/i;

// Verwacht een extract met exsectionformat=wiki ("== Kop ==").
export function cleanWikiExtract(raw, maxChars = 14000) {
  if (!raw) return '';
  const parts = raw.split(/\n(={2,6})\s*(.+?)\s*\1\n/);
  // parts: [intro, '==', 'Kop', tekst, '==', 'Kop', tekst, ...]
  const out = [];
  const intro = parts[0].trim();
  if (intro) out.push(intro);
  let skipLevel = 0;
  for (let i = 1; i < parts.length; i += 3) {
    const level = parts[i].length;
    const heading = parts[i + 1].trim();
    const body = (parts[i + 2] || '').trim();
    if (skipLevel && level > skipLevel) continue;
    skipLevel = 0;
    if (DROP_SECTIONS.test(heading)) {
      skipLevel = level;
      continue;
    }
    if (body) out.push(`## ${heading}\n${body}`);
  }
  let text = out.join('\n\n').replace(/\n{3,}/g, '\n\n');
  if (text.length > maxChars) {
    const cut = text.lastIndexOf('\n', maxChars);
    text = text.slice(0, cut > maxChars * 0.7 ? cut : maxChars) + '\n[…]';
  }
  return text;
}

/* ---------- Zinnen en feiten ---------- */

export function splitSentences(text) {
  return text
    .replace(/^## .*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=["'“(]?[A-ZÀ-ÝĲ0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const LEGEND_RE = new RegExp(
  `(?<![\\p{L}])(?:legende|sage|volksverhaal|volksverhalen|overlevering|mythe|bijgeloof|spookt|spoken|witte wieven|naar verluidt|volgens het verhaal|legend|folklore|haunted|according to legend|leyenda|cuenta la leyenda|según la leyenda|légende|leggenda|lenda)(?![\\p{L}])`,
  'iu'
);
export const UNCERTAIN_RE =
  /\b(vermoedelijk|waarschijnlijk|mogelijk|naar verluidt|onduidelijk|onbekend is|zou (?:hebben|zijn)|zouden (?:hebben|zijn))\b/i;

// Woordgrens die ook met letters als á, é, ü werkt (\b doet dat niet).
const W = (alts) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts})(?![\\p{L}\\p{N}])`, 'iu');

// "Verrassende" signaalwoorden, ook in het Engels, Spaans, Duits, Frans, Italiaans en Portugees:
// zonder AI gebruikt de app alleen artikelen met zo'n zin, en in het buitenland zijn die vaak anderstalig.
const SURPRISE_RE = W([
  // nl
  'kleinste|oudste|grootste|langste|hoogste|diepste|enige|eerste|laatste|record|opmerkelijk|bijzonder|vreemd|merkwaardig|curieus|uniek|legende|sage|spook|spookt|heks|ramp|neergestort|verdween|verdwenen|verdronken|overstroomd|vondst|gevonden|ontdekt|geheim|smokkel|galg|beroemd|bekend om|bijnaam|ooit|nog steeds|tot op de dag van vandaag',
  // en
  'oldest|largest|biggest|smallest|longest|tallest|highest|deepest|only|first|last|record|unusual|remarkable|unique|legend|myth|ghost|haunted|witch|disaster|crashed|vanished|disappeared|sunk|flooded|discovered|found|secret|smuggl\\w*|gallows|famous|nicknamed|once|still|to this day',
  // es
  'más antigu[oa]s?|más grandes?|más pequeñ[oa]s?|más alt[oa]s?|mayor|únic[oa]|primer[oa]?|últim[oa]|récord|curios[oa]|insólit[oa]|singular|leyendas?|mitos?|fantasmas?|bruja|desastre|catástrofe|riada|inundación|terremoto|naufragio|desaparecid[oa]s?|descubiert[oa]s?|hallazgo|halló|secret[oa]|contrabando|famos[oa]|conocid[oa] como|apodad[oa]|todavía|aún hoy|hasta hoy',
  // de
  'älteste[nrs]?|größte[nrs]?|kleinste[nrs]?|höchste[nrs]?|einzige[nrs]?|erste[nrs]?|letzte[nrs]?|rekord|merkwürdig|einzigartig|sage|legende|geist|spukt|hexe|katastrophe|verschwunden|versunken|entdeckt|geheim|schmuggel|berühmt|bis heute',
  // fr
  'plus ancien(?:ne)?s?|plus grand(?:e)?s?|plus petit(?:e)?s?|seul(?:e)?|premier|première|dernier|dernière|record|insolite|curieux|unique|légendes?|mythe|fantôme|hanté|sorcière|catastrophe|disparu(?:e)?s?|englouti|découvert(?:e)?s?|secret|contrebande|célèbre|surnommé|encore aujourd.hui',
  // it / pt
  'più antic[oa]|più grande|unic[oa]|leggenda|fantasma|disastro|scompars[oa]|scopert[oa]|famos[oa]|mais antig[oa]|maior|únic[oa]|lenda|desaparecid[oa]|descobert[oa]',
].join('|'));

export function scoreSentence(s) {
  let sc = 0;
  if (SURPRISE_RE.test(s)) sc += 3;
  if (LEGEND_RE.test(s)) sc += 1;
  if (/\b(1[0-9]{3}|[5-9][0-9]{2})\b/.test(s)) sc += 1; // jaartal
  if (/\d/.test(s)) sc += 0.5;
  if (s.length < 50) sc -= 2;
  if (s.length > 320) sc -= 2;
  if (/^(Het|De|Dit|Deze) (dorp|plaats|gemeente|stad) (telt|heeft|had) .*inwoners/i.test(s)) sc -= 3;
  if (/\b(inwoners|postcode|oppervlakte|km²|inhabitants|population|habitantes|población|einwohner|habitants|abitanti)\b/i.test(s)) sc -= 1.5;
  if (/^(Hij|Zij|Ze|Het|Dit|Deze|Daar)\b/.test(s)) sc -= 0.5; // vaak zonder context
  return sc;
}

export function pickFactSentences(text, max = 2) {
  const sentences = splitSentences(text);
  if (!sentences.length) return [];
  let bestIdx = 0;
  let bestScore = -Infinity;
  sentences.forEach((s, i) => {
    const sc = scoreSentence(s);
    if (sc > bestScore) { bestScore = sc; bestIdx = i; }
  });
  const chosen = [sentences[bestIdx]];
  // Neem de volgende zin mee voor context, zolang de tekst kort blijft (< ~75 woorden).
  const next = sentences[bestIdx + 1];
  if (max > 1 && next && wordCount(chosen[0]) + wordCount(next) <= 75) chosen.push(next);
  return chosen;
}

/** Minimale zinscore om zonder AI een artikel te gebruiken. Ontspannen = na een paar mislukte pogingen. */
export function minSentenceScore({ relaxed = false } = {}) {
  return relaxed ? 1 : 2.5;
}

export function bestSentenceScore(text) {
  return splitSentences(text).reduce((m, s) => Math.max(m, scoreSentence(s)), -Infinity);
}

/* ---------- Instagram-tekst zonder AI (veilige terugvaloptie) ---------- */

export function hashtagify(s) {
  return (
    '#' +
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join('')
  );
}

export function themeOf(text) {
  const t = text.toLowerCase();
  if (LEGEND_RE.test(t)) return { tag: '#legende', emoji: '👻' };
  if (/\b(natuur|bos|vogel|plant|boom|duin|ven|heide|moeras|dieren?|zwerfkei|water)\b/.test(t)) return { tag: '#natuur', emoji: '🌿' };
  if (/\b(oorlog|bunker|fort|verzet|bevrijding|slag)\b/.test(t)) return { tag: '#oorlogsgeschiedenis', emoji: '🕰️' };
  if (/\b(monument|kasteel|molen|kerk|toren|gebouw|architect)\b/.test(t)) return { tag: '#erfgoed', emoji: '🏛️' };
  return { tag: '#geschiedenis', emoji: '📜' };
}

const OPENERS = [
  (p) => `Hier vlakbij ${p} ligt een plek met een bijzonder verhaal…`,
  (p, d) => `Wist je dat hier, op nog geen ${d} van ${p}, iets opmerkelijks schuilgaat?`,
  () => `Je loopt er misschien dagelijks langs, maar wist je dit?`,
  () => `Een opmerkelijk stukje geschiedenis, gewoon hier om de hoek!`,
  () => `Dit is misschien wel een van de vreemdste weetjes uit deze omgeving…`,
  () => `Wat veel mensen niet weten over deze plek…`,
];

export function templateCaption({ title, placeName, distanceKm, sentences, kind, personPlace }, rng = Math.random) {
  const place = placeName || title;
  const d = formatDistance(Math.max(distanceKm ?? 1, 1));
  const opener = OPENERS[Math.floor(rng() * OPENERS.length)](place, d);
  let body = sentences.join(' ');
  const isLegend = kind === 'legende' || LEGEND_RE.test(body);
  if (personPlace) body = `${title} werd geboren in ${personPlace}. ${body}`;
  if (isLegend && !LEGEND_RE.test(sentences[0] || '')) body = `Volgens de overlevering: ${body}`;
  const theme = themeOf(`${title} ${body}`);
  const caption = `${opener} ${theme.emoji}\n\n📍 ${title}\n${body}`;
  return { caption, headline: title, kind: isLegend ? 'legende' : personPlace ? 'persoon' : UNCERTAIN_RE.test(body) ? 'onzeker' : 'feit' };
}

// Haalt hashtags, een afsluitende vraag en meta-tekst ("klaar voor Instagram") uit een tekst.
export function cleanCaption(text) {
  let paras = String(text || '')
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '$1')
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => l.replace(/[ \t]+$/g, '')).filter((l) => !/\binsta(gram)?\b|klaar (om|voor) (te )?(delen|posten|plaatsen)/i.test(l)).join('\n').trim())
    .filter(Boolean);
  // Laatste alinea is een korte vraag aan de lezer? Weg ermee.
  while (paras.length > 1) {
    const last = paras[paras.length - 1];
    const bare = last.replace(/[\p{Extended_Pictographic}\uFE0F\u200D\s]+$/gu, '');
    if (bare.endsWith('?') && wordCount(last) <= 25) paras.pop();
    else break;
  }
  return paras.join('\n\n');
}

/* ---------- Bronverificatie ---------- */

export function normalizeForMatch(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[“”„"'‘’`´]/g, '')
    .replace(/[–—-]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

// Staat het citaat (vrijwel) letterlijk in de brontekst?
export function quoteInSource(quote, source) {
  const q = normalizeForMatch(quote).replace(/[.…]+$/, '');
  if (q.length < 20) return false;
  const src = normalizeForMatch(source);
  if (src.includes(q)) return true;
  // Sta kleine afwijkingen toe: kijk of een groot aaneengesloten stuk erin staat.
  const chunk = Math.min(60, Math.floor(q.length * 0.6));
  for (let i = 0; i + chunk <= q.length; i += Math.max(5, Math.floor(chunk / 3))) {
    if (src.includes(q.slice(i, i + chunk))) return true;
  }
  return false;
}

export function wordCount(s) {
  return (s || '').trim().split(/\s+/).filter(Boolean).length;
}

// ── Ratings ──────────────────────────────────────────────────────────────
/** Alleen plausibele ratings doorlaten; alles wat niet klopt wordt null. */
export function cleanRating(r) {
  if (!r || typeof r !== 'object') return null;
  const scale = Number(r.scale) === 10 ? 10 : 5;
  const value = Number(r.value);
  const count = Math.round(Number(r.count));
  const stars = Math.round(Number(r.michelin));
  const url = (u) => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u : '');
  const out = {
    value: Number.isFinite(value) && value > 0 && value <= scale ? Math.round(value * 10) / 10 : null,
    scale,
    count: Number.isFinite(count) && count > 0 ? count : null,
    source: typeof r.source === 'string' ? r.source.trim().slice(0, 40) : '',
    url: url(r.url),
    michelin: stars >= 1 && stars <= 3 ? stars : null,
    michelinUrl: url(r.michelinUrl),
  };
  if (!out.source) out.value = null; // een cijfer zonder bron tonen we niet
  return out.value || out.michelin ? out : null;
}

const nlNum = (n, d = 0) => n.toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Eén regel voor in de deeltekst, bv. "⭐ 4,6 van 5 op Google (1.234 beoordelingen)". */
export function ratingLine(r) {
  if (!r) return '';
  const parts = [];
  if (r.michelin) parts.push(`⭐ ${r.michelin} Michelinster${r.michelin > 1 ? 'ren' : ''}`);
  if (r.value) parts.push(`⭐ ${nlNum(r.value, 1)} van ${r.scale} op ${r.source}${r.count ? ` (${nlNum(r.count)} beoordelingen)` : ''}`);
  return parts.join(' · ');
}

// ── Categorieën en variatie ──────────────────────────────────────────────
// Eerst een categorie kiezen, dan een verhaal daarbinnen. Zo bepaalt de GROOTTE van een bron
// (bv. honderden personen uit Wikidata) niet meer hoe vaak je die soort ziet.
export const CATEGORIES = [
  // [id, label, regex op titel + beschrijving, gewicht]
  ['legende', 'Legendes & mysteries', /\b(legende|sage|volksverhaal|spook|heks|duivel|kabouter|witte wieven|weerwolf|mysterie|raadsel|bijgeloof|legend|leyenda|ghost|fantasma|myth|mito|misterio|mystery)/, 1],
  ['ramp', 'Rampen & misdaad', /\b(ramp|schipbreuk|scheepswrak|wrak|neergestort|crash|explosie|ontploffing|watersnood|overstroming|dijkdoorbraak|stormvloed|brand\b|galg|gerechtsplaats|executie|moord|smokkel|roof|bende|gevangenis|tuchthuis)/, 1],
  ['oorlog', 'Oorlog & verdediging', /\b(oorlog|verzet|onderduik|bevrijding|razzia|kamp\b|oorlogsgraf|slag bij|beleg|fort|schans|linie|bunker|kazemat|vesting|stelling|tankgracht|vliegveld|vliegbasis|kazerne|battle|batalla|guerra|war\b|siege|fortress|fortaleza|alcazaba|atalaya|watchtower|air base|base aérea)/, 1],
  ['oudheid', 'Archeologie & oudheid', /\b(hunebed|grafheuvel|urnenveld|terp|wierde|vliedberg|motte|ringwalburg|vondst|opgraving|archeolog|arqueol|yacimiento|romein|roman\b|romano|ibér|iber|necrópolis|dolmen|cueva|cave|viking|prehistor|fossiel|fossil|mammoet|meteoriet)/, 1],
  ['natuur', 'Natuur & landschap', /\b(natuur|reservaat|bos\b|bossen|landgoed|ven\b|veen|duin|heide|moeras|bron\b|kwelder|oerbos|boom\b|eik\b|linde\b|zwerfkei|meer\b|plas\b|rivier|beek|kreek|eiland|polder|vogel|dieren|plant|natural park|parque|reserva|sierra|mountain|monte\b|peak|pico|gorge|cañón|lagoon|laguna|wetland|humedal|river|río|rambla|spring|manantial|island|isla|beach|playa)/, 1.2],
  ['bouw', 'Gebouwen & techniek', /\b(kasteel|ruïne|burcht|molen|gemaal|sluis|vuurtoren|watertoren|tolhuis|herberg|brug|tunnel|toren|kerk|kapel|klooster|abdij|kerkhof|begraafplaats|monument|boerderij|villa|huis\b|gebouw|station|haven|dijk|castle|castillo|tower|torre|church|iglesia|ermita|hermitage|monastery|monasterio|convento|cathedral|catedral|palace|palacio|mill|molino|noria|bridge|puente|aqueduct|acueducto|dam\b|presa|embalse|lighthouse|faro|building|edificio)/, 1.2],
  ['plaats', 'Dorpen, straten & namen', /\b(buurtschap|gehucht|dorp|wijk|straat|plein|kern\b|woonplaats|stad\b|voormalige gemeente|plaats in|village|pedanía|municipality|municipio|town\b|pueblo|barrio|neighbourhood|neighborhood|street|calle|plaza)/, 0.9],
  ['overig', 'Overig', /(?:)/, 1],
];
// Personen staan uit: geen Wikidata-personen, en Wikipedia-artikelen over mensen worden overgeslagen.
// Zet op true en geef 'persoon' weer een gewicht (bv. 0.8) om ze terug te halen.
export const INCLUDE_PEOPLE = false;
export const CATEGORY_WEIGHT = { persoon: INCLUDE_PEOPLE ? 0.8 : 0, ...Object.fromEntries(CATEGORIES.map(([id, , , w]) => [id, w])) };

// Wikidata-beschrijvingen van mensen: "Nederlands kunstschilder (1850-1920)", "Duits politicus", …
const PERSON_RE = /\(\s*(\*|geb\.?|geboren)\s*\d{3,4}\s*\)|\(\s*\d{3,4}\s*[-–]\s*\d{3,4}\s*\)|\b(schrijver|schrijfster|auteur|dichter|dichteres|kunstschilder|schilder|kunstenaar|kunstenares|beeldhouwer|fotograaf|illustrator|politicus|politica|staatsman|voetballer|wielrenner|schaatser|atleet|sporter|zanger|zangeres|musicus|componist|dirigent|acteur|actrice|regisseur|cabaretier|presentator|presentatrice|journalist|predikant|dominee|pastoor|bisschop|theoloog|filosoof|historicus|wetenschapper|natuurkundige|scheikundige|botanicus|arts|uitvinder|ondernemer|zakenman|burgemeester|militair|officier|verzetsstrijder|edelman|edelvrouw|graaf|gravin|painter|writer|poet|politician|footballer|cyclist|singer|actor|actress|composer|pintor|pintora|escritor|escritora|poeta|político|política|futbolista|ciclista|cantante|actriz|compositor|maler|schriftsteller|politiker|fußballspieler|peintre|écrivain|homme politique|footballeur)\b/;
export function isPersonArticle(c) {
  return c.kind === 'persoon' || PERSON_RE.test(String(c.description || '').toLowerCase().trim());
}

export function categoryOf(c) {
  if (c.kind === 'horeca') return c.kind;
  if (isPersonArticle(c)) return 'persoon';
  const hay = `${c.title || ''} | ${c.description || ''}`.toLowerCase();
  for (const [id, , re] of CATEGORIES) if (re.test(hay)) return id;
  return 'overig';
}

/**
 * Kies een categorie: elke categorie met verhalen krijgt een vaste kans (gewicht), ongeacht hoeveel
 * verhalen erin zitten. Dezelfde categorie als de vorige krijgt maar een kwart van zijn kans.
 */
export function pickCategory(groups, previous, rng = Math.random) {
  const opts = Object.keys(groups)
    .filter((k) => groups[k]?.length && (CATEGORY_WEIGHT[k] ?? 1) > 0)
    .map((k) => [k, (CATEGORY_WEIGHT[k] ?? 1) * (k === previous ? 0.25 : 1)]);
  if (!opts.length) return null;
  const total = opts.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [k, w] of opts) if ((r -= w) < 0) return k;
  return opts[opts.length - 1][0];
}
