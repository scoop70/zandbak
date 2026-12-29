/* Foto's inlezen, verkleinen, bewaren (IndexedDB) en voorbeeldfoto's tekenen. Alles lokaal. */
(() => {
'use strict';
const MAX_SIDE = 1600, MAX_PHOTOS = 60;
const HEIC = /heic|heif|heix|hevc|mif1|msf1/;
let heicLib;

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

async function decode(blob) {
  // <img> past de EXIF-draaiing toe en decodeert op telefoons zuiniger dan createImageBitmap.
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url; await img.decode();
    if (!img.naturalWidth) throw new Error('leeg');
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 4000); }
}
async function shrink(img) {
  let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const k = Math.min(1, MAX_SIDE / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // transparante PNG's
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .9));
  const size = { w: c.width, h: c.height };
  c.width = c.height = 1; // geheugen meteen vrijgeven (iOS)
  if (!blob) throw new Error('geheugen');
  return { blob, ...size };
}
/* Opnamedatum uit EXIF. De oudste datum in de kop is het moment van de opname. */
async function shotDate(file) {
  try {
    const txt = new TextDecoder('latin1').decode(await file.slice(0, 600000).arrayBuffer());
    const all = [...txt.matchAll(/((?:19|20)\d\d):([01]\d):([0-3]\d) [0-2]\d:[0-5]\d:[0-5]\d/g)].map(m => m.slice(1, 4).join('-')).sort();
    if (!all[0]) return '';
    const [y, mo, d] = all[0].split('-').map(Number);
    const date = new Date(y, mo - 1, d);
    return date.getMonth() === mo - 1 ? date.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }).replace('.', '') : '';
  } catch { return ''; }
}
async function isHeic(file) {
  const t = new TextDecoder('latin1').decode(await file.slice(4, 12).arrayBuffer());
  return t.startsWith('ftyp') && HEIC.test(t);
}
async function importFile(file, onHeic) {
  if (!file.size) throw new Error('Het bestand is leeg.');
  const caption = await shotDate(file);
  let img;
  try { img = await decode(file); }
  catch {
    if (!(await isHeic(file))) throw new Error('Dit is geen leesbare JPG, PNG of HEIC.');
    onHeic();
    try {
      heicLib ||= import(new URL('vendor/heic-to.min.js', document.baseURI).href);
      const lib = await heicLib;
      img = await decode(await lib.heicTo({ blob: file, type: 'image/jpeg', quality: .92 }));
    } catch (e) {
      console.error(e); heicLib = null;
      throw new Error('Deze HEIC kon niet worden omgezet. Bewaar hem als JPG en probeer opnieuw.');
    }
  }
  const { blob, w, h } = await shrink(img);
  return { id: newId(), blob, w, h, caption, focus: .5 };
}

/* ---------- Bewaren in deze browser ---------- */
const db = new Promise(res => {
  try {
    const r = indexedDB.open('fotowaaier', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = r.onblocked = () => res(null);
  } catch { res(null); }
});
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function load() {
  try {
    const d = await db; if (!d) return [];
    const s = d.transaction('kv').objectStore('kv');
    const order = await wrap(s.get('order')) || [];
    const got = await Promise.all(order.map(o => wrap(d.transaction('kv').objectStore('kv').get('p:' + o.id))));
    return order.map((o, i) => ({ ...o, blob: got[i] })).filter(p => p.blob);
  } catch { return []; }
}
const stored = new Set(); let queue = Promise.resolve();
function save(photos) {
  const list = photos.slice();
  queue = queue.then(async () => {
    const d = await db; if (!d) return;
    const tx = d.transaction('kv', 'readwrite'), s = tx.objectStore('kv'), ids = new Set(list.map(p => p.id));
    s.put(list.map(({ id, w, h, caption, focus, sample }) => ({ id, w, h, caption, focus, sample })), 'order');
    for (const p of list) if (!stored.has(p.id)) { s.put(p.blob, 'p:' + p.id); stored.add(p.id); }
    for (const k of await wrap(s.getAllKeys())) if (String(k).startsWith('p:') && !ids.has(k.slice(2))) { s.delete(k); stored.delete(k.slice(2)); }
  }).catch(e => console.warn('Bewaren lukt niet', e));
}

/* ---------- Voorbeeldfoto's ---------- */
function scene(k) {
  const c = document.createElement('canvas'), W = c.width = 900, H = c.height = 1200, x = c.getContext('2d');
  let seed = k * 977 + 13; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sky = (...s) => { const g = x.createLinearGradient(0, 0, 0, H); s.forEach(([o, q]) => g.addColorStop(o, q)); x.fillStyle = g; x.fillRect(0, 0, W, H); };
  const disc = (cx, cy, r, f) => { x.fillStyle = f; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); };
  const glow = (cx, cy, r, col) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r); };
  const ridge = (base, amp, f, seedy) => { x.fillStyle = f; x.beginPath(); x.moveTo(0, H); for (let i = 0; i <= W; i += 6) x.lineTo(i, base - amp * (.6 * Math.sin(i / 170 + seedy) + .3 * Math.sin(i / 61 + seedy * 3) + .1 * Math.sin(i / 19 + seedy))); x.lineTo(W, H); x.fill(); };
  const poly = (f, ...p) => { x.fillStyle = f; x.beginPath(); for (let i = 0; i < p.length; i += 2) x.lineTo(p[i], p[i + 1]); x.fill(); };
  if (k === 0) { // zonsondergang boven zee
    sky([0, '#3a4a78'], [.35, '#d9767a'], [.58, '#ffc27a']); glow(450, 640, 420, 'rgba(255,236,180,.9)'); disc(450, 630, 92, '#fff1c4');
    x.fillStyle = '#7a4a63'; x.fillRect(0, 700, W, 500);
    for (let i = 0; i < 150; i++) { const y = 704 + Math.pow(rnd(), 1.4) * 330, s = (y - 690) / 330; x.fillStyle = `rgba(255,${190 + rnd() * 40 | 0},150,${.2 + rnd() * .5})`; x.fillRect(450 + (rnd() - .5) * (160 + 380 * s), y, 20 + 90 * s * rnd(), 2 + 5 * s); }
    x.fillStyle = '#33202e'; x.beginPath(); x.moveTo(0, 1010); x.quadraticCurveTo(500, 960, W, 1070); x.lineTo(W, H); x.lineTo(0, H); x.fill();
  } else if (k === 1) { // bergmeer
    sky([0, '#5f9ccb'], [.5, '#dcebee']); poly('#8fa7b8', 0, 640, 210, 330, 360, 520, 560, 250, 780, 560, 900, 430, 900, 760, 0, 760);
    poly('#fff', 210, 330, 270, 406, 226, 440, 190, 410, 160, 436, 138, 436); poly('#fff', 560, 250, 640, 362, 590, 410, 548, 366, 510, 416, 455, 392);
    ridge(690, 40, '#3f6350', 2); for (let i = 0; i < 40; i++) { const a = i * 24 - 10 + rnd() * 10, h = 70 + rnd() * 90; poly('#26463a', a - 22, 770, a, 770 - h, a + 22, 770); }
    x.fillStyle = '#4d8d9c'; x.fillRect(0, 768, W, 440); for (let i = 0; i < 70; i++) { x.fillStyle = `rgba(230,245,245,${rnd() * .35})`; x.fillRect(rnd() * W, 780 + rnd() * 400, 40 + rnd() * 160, 3); }
    poly('#9b4a2c', 330, 1010, 610, 1010, 570, 1062, 372, 1062); poly('#c86f3f', 330, 1010, 610, 1010, 600, 1024, 340, 1024);
  } else if (k === 2) { // stad bij avond
    sky([0, '#141a38'], [.7, '#8b4a68'], [1, '#e08a63']); disc(690, 220, 56, '#f6ead0');
    for (const [b, f, h] of [[90, '#2b2a4c', 520], [120, '#1a1a33', 380]]) for (let a = -20; a < W; a += b + 6) { const t = H - h - rnd() * 280; x.fillStyle = f; x.fillRect(a, t, b, H); for (let wy = t + 26; wy < H; wy += 38) for (let wx = a + 14; wx < a + b - 18; wx += 26) if (rnd() > .52) { x.fillStyle = rnd() > .3 ? '#ffd58a' : '#ffb36b'; x.fillRect(wx, wy, 12, 18); } }
  } else if (k === 3) { // citroenen
    sky([0, '#e9e0cf'], [1, '#d8cbb3']); x.fillStyle = '#c9d6d3'; x.beginPath(); x.ellipse(450, 690, 390, 370, 0, 0, 7); x.fill(); x.fillStyle = '#eef3f0'; x.beginPath(); x.ellipse(450, 676, 370, 350, 0, 0, 7); x.fill();
    for (const [a, b, r, t] of [[310, 560, 150, -.5], [590, 600, 160, .5], [440, 830, 165, .1]]) { x.save(); x.translate(a, b); x.rotate(t); x.fillStyle = 'rgba(90,70,30,.2)'; x.beginPath(); x.ellipse(16, 26, r * 1.1, r * .84, 0, 0, 7); x.fill(); const g = x.createRadialGradient(-r * .35, -r * .4, 5, 0, 0, r * 1.2); g.addColorStop(0, '#fff3a0'); g.addColorStop(.5, '#f6cf2c'); g.addColorStop(1, '#d99a10'); x.fillStyle = g; x.beginPath(); x.ellipse(0, 0, r * 1.12, r * .82, 0, 0, 7); x.fill(); x.beginPath(); x.ellipse(r * 1.1, 0, r * .16, r * .15, 0, 0, 7); x.fill(); x.restore(); }
    x.fillStyle = '#4e7a3c'; x.beginPath(); x.ellipse(620, 420, 120, 46, -.5, 0, 7); x.fill();
  } else if (k === 4) { // tent onder de sterren
    sky([0, '#0f1f3c'], [.6, '#2f5570'], [1, '#6c8f8d']); for (let i = 0; i < 240; i++) disc(rnd() * W, rnd() * 760, rnd() * 2.6, `rgba(255,255,255,${.3 + rnd() * .7})`);
    ridge(790, 60, '#1b3541', 1); ridge(900, 34, '#122630', 4); glow(450, 960, 380, 'rgba(255,176,84,.55)');
    poly('#f0a04b', 450, 760, 700, 1040, 200, 1040); poly('#c8702f', 450, 760, 700, 1040, 560, 1040); poly('#5b2a18', 450, 850, 510, 1040, 400, 1040); x.fillStyle = '#0c1a20'; x.fillRect(0, 1038, W, 170);
  } else if (k === 5) { // tulpenveld met molen
    sky([0, '#79b4dd'], [.6, '#f2ead8']); for (const [a, b] of [[200, 210], [650, 300]]) for (let i = 0; i < 6; i++) disc(a + i * 40, b + Math.sin(i * 2) * 18, 44 + (i % 3) * 10, 'rgba(255,255,255,.75)');
    ridge(705, 8, '#5d7d4b', 0); poly('#7a4a34', 600, 690, 620, 470, 700, 470, 722, 690); poly('#3c2a25', 612, 472, 660, 410, 708, 472);
    x.save(); x.translate(660, 462); x.rotate(.5); x.fillStyle = '#f4efe4'; for (let i = 0; i < 4; i++) { x.rotate(Math.PI / 2); x.fillRect(-5, 0, 10, 190); x.fillRect(5, 40, 34, 150); } x.restore();
    const cols = ['#d8343f', '#f2b632', '#e8729a', '#f5efe2', '#8a3a7a'];
    for (let r = 0; r < 26; r++) { const y = 706 + r * r * .78, s = .12 + r / 26; x.fillStyle = '#4c7a3c'; x.fillRect(0, y, W, 60); for (let a = -40; a < W + 40; a += 44 * s) { x.fillStyle = cols[Math.floor((a - 450) / s / 210 + 50) % 5]; x.beginPath(); x.ellipse(a + rnd() * 8, y + rnd() * 6, 15 * s, 21 * s, 0, 0, 7); x.fill(); } }
  } else if (k === 6) { // strandparasols van boven
    sky([0, '#ecd3a4'], [1, '#e4c592']); x.fillStyle = '#2f9fa8'; x.beginPath(); x.moveTo(0, 0); x.lineTo(W, 0); x.lineTo(W, 300); for (let a = W; a >= 0; a -= 10) x.lineTo(a, 330 + 34 * Math.sin(a / 90)); x.fill();
    x.lineWidth = 26; x.strokeStyle = 'rgba(255,255,255,.85)'; x.beginPath(); for (let a = 0; a <= W; a += 10) x.lineTo(a, 330 + 34 * Math.sin(a / 90)); x.stroke();
    [['#d8343f', 210, 580], ['#f2b632', 560, 520], ['#2c6e8f', 760, 800], ['#e8729a', 380, 860], ['#3f7d57', 640, 1080], ['#d8343f', 130, 1060]].forEach(([f, a, b]) => { disc(a + 26, b + 34, 118, 'rgba(110,80,40,.28)'); for (let i = 0; i < 12; i++) { x.fillStyle = i % 2 ? '#fff8ec' : f; x.beginPath(); x.moveTo(a, b); x.arc(a, b, 118, i * Math.PI / 6, (i + 1) * Math.PI / 6); x.fill(); } disc(a, b, 9, '#6b4a2c'); });
  } else { // koffie op tafel
    sky([0, '#6b3f2a'], [1, '#4b2a1c']); for (let i = 0; i < 60; i++) { x.fillStyle = `rgba(30,12,6,${rnd() * .22})`; x.fillRect(0, rnd() * H, W, 2 + rnd() * 9); }
    disc(480, 660, 330, 'rgba(20,8,4,.4)'); disc(450, 620, 320, '#e9e4da'); disc(450, 620, 250, '#d8d1c4'); x.lineWidth = 40; x.strokeStyle = '#f6f2ea'; x.beginPath(); x.arc(650, 520, 74, 0, 7); x.stroke(); disc(450, 620, 206, '#f8f5ee'); disc(450, 620, 180, '#7b4522');
    x.fillStyle = '#f0d9b5'; for (let i = 0; i < 5; i++) { const y = 540 + i * 40, r = 96 - i * 14; x.beginPath(); x.moveTo(450, y + 50); x.bezierCurveTo(450 - r * 1.5, y + 10, 450 - r * .8, y - 50, 450, y); x.bezierCurveTo(450 + r * .8, y - 50, 450 + r * 1.5, y + 10, 450, y + 50); x.fill(); x.lineWidth = 7; x.strokeStyle = '#7b4522'; x.stroke(); }
  }
  // filmkleuring en korrel
  x.fillStyle = 'rgba(255,190,120,.07)'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 9000; i++) { x.fillStyle = rnd() > .5 ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.06)'; x.fillRect(rnd() * W, rnd() * H, 2, 2); }
  return c;
}
const NAMES = ['laatste avond', 'bergmeer', 'stad bij nacht', 'citroenen', 'onder de sterren', 'tulpen', 'strand', 'koffie'];
async function samples() {
  const out = [];
  for (let k = 0; k < NAMES.length; k++) out.push({ id: newId(), ...(await shrink(scene(k))), caption: NAMES[k], focus: .5, sample: true });
  return out;
}

window.Photos = { MAX_PHOTOS, importFile, load, save, samples };
})();
