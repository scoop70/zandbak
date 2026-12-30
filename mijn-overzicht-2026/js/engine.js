/* Fotowaaier – teken- en bewegingsmotor.
   Eén berekening (poses) voedt zowel de galerij op het scherm (CSS-transformaties)
   als de videoframes (canvas). Daardoor is de MP4 gelijk aan de preview. */
(() => {
'use strict';

const FORMATS = {
  '9:16': { w: 1080, h: 1920, label: 'Reel of Story' },
  '4:5': { w: 1080, h: 1350, label: 'Feed' },
  '1:1': { w: 1080, h: 1080, label: 'Vierkant' },
  '16:9': { w: 1920, h: 1080, label: 'Liggend' },
};
const CARD_RATIO = 1.593;           // hoogte / breedte van een instantfoto
const INTRO = 1.1, OUTRO = 0.5;     // seconden
const HAND = '"Nothing You Could Do", "Segoe Script", cursive';
const SANS = '"Familjen Grotesk", system-ui, sans-serif';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mod = (a, n) => ((a % n) + n) % n;
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeInOut = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);

/* ---------- Tijdlijn ---------- */
const transitionTime = s => .8 / s.speed;
function duration(n, s) {
  return n ? INTRO + n * s.hold + (n - 1) * transitionTime(s) + OUTRO : 0;
}
function timeline(t, n, s) {
  const open = easeOut(clamp(t / INTRO));
  const T = transitionTime(s), cycle = s.hold + T;
  const u = Math.max(0, t - INTRO);
  const i = Math.min(n - 1, Math.floor(u / cycle));
  const p = i >= n - 1 ? 0 : clamp((u - i * cycle - s.hold) / T);
  return { pos: i + easeInOut(p), open, moving: (p > 0 && p < 1) || open < 1 };
}
const timeOf = (i, s) => INTRO + i * (s.hold + transitionTime(s)) + Math.min(.05, s.hold / 2);

/* ---------- Maten ---------- */
function metrics(W, H) {
  const ch = Math.min(W * .485 * CARD_RATIO, H * .58), cw = ch / CARD_RATIO;
  const heroY = H > W * 1.5 ? H * .4 : ch / 2 + H * .1;
  return { W, H, cw, ch, heroX: W / 2, heroY, R: ch * .98, pivotY: heroY + ch * 1.5 };
}

/* ---------- Poses: waar ligt elke kaart? ----------
   pos is een doorlopende positie; de waaier is rond, dus hij blijft aan beide kanten gevuld. */
function poses(n, pos, s, m, { open = 1, drift = 0, time = 0 } = {}) {
  const out = [];
  if (!n) return out;
  const lo = -Math.floor((n - 1) / 2);
  const stepA = clamp(46 / Math.max(1, n / 2), 6.2, 10.5);
  const gap = Math.max(8.5, stepA);
  for (let i = 0; i < n; i++) {
    const d = mod(i - pos - lo + .5, n) + lo - .5;
    const a = Math.abs(d), sg = Math.sign(d);
    const deg = (a <= 1 ? d * gap : sg * (gap + (a - 1) * stepA)) * open;
    if (Math.abs(deg) > 82) continue;
    let alpha = clamp(2 * Math.min(d - (lo - .5), lo - .5 + n - d));
    alpha *= clamp((82 - Math.abs(deg)) / 8);

    const r = deg * Math.PI / 180;
    // Rustplek in de waaier; de kaart draait om een punt onder het beeld.
    const fan = { x: m.W / 2 + Math.sin(r) * m.R, y: m.pivotY - Math.cos(r) * m.R, rot: deg, s: .88 };
    const breathe = drift * (a < 1 ? 1 - a : 0);
    const hero = {
      x: m.heroX,
      y: m.heroY + (1 - open) * m.ch * .55 + Math.sin(time * 1.5) * m.ch * .006 * breathe,
      rot: Math.sin(time * 1.1) * .55 * breathe,
      s: 1 + (.012 + .012 * Math.sin(time * .9)) * breathe,
    };
    let x = fan.x, y = fan.y, rot = fan.rot, sx = fan.s, sy = fan.s, skew = 0;
    let z = 1000 - a * 10, dim = d < 0 ? clamp(a) * .5 : 0;

    if (a < 1) {
      const up = 1 - a, arc = Math.sin(Math.PI * a);
      let k = step(0, 1, up);
      if (s.transition === 'fade') {
        // De kaart lost op de voorgrond op en verschijnt daarna pas in de waaier.
        const p = d < 0 ? a : 1 - a;
        if (d < 0) { k = p < .72 ? 1 : 0; alpha *= k ? 1 - step(.35, .7, p) : step(.74, 1, p); }
        else { k = p > .22 ? 1 : 0; alpha *= k ? step(.24, .62, p) : 1 - step(0, .2, p); }
        z = 1000 + (k ? (d > 0 ? 6 : 5) : -10);
        if (k) dim = 0;
      }
      x = mix(fan.x, hero.x, k); y = mix(fan.y, hero.y, k);
      rot = mix(fan.rot, hero.rot, k);
      sx = sy = mix(fan.s, hero.s, k);
      if (s.transition === 'smooth') {
        // Kaart zwaait om zijn eigen as, zoals een foto die je uit de waaier trekt.
        sx *= 1 - .66 * arc; skew = sg * arc * .13;
        x += sg * m.cw * .2 * arc; y -= m.ch * .04 * arc; rot += sg * 3 * arc;
      } else if (s.transition === 'slide') {
        x += sg * m.cw * 1.05 * arc; y -= m.ch * .16 * arc; rot += sg * 7 * arc;
      } else if (s.transition === 'zoom') {
        const f = d > 0 ? 1 - .5 * arc : 1 + .3 * arc;
        sx *= f; sy *= f; y -= m.ch * .1 * arc;
        if (d < 0) { alpha *= 1 - .85 * arc; }
      }
    }
    const c = Math.cos(rot * Math.PI / 180), q = Math.sin(rot * Math.PI / 180);
    // matrix = verplaatsen · draaien · scheef (y) · schalen
    out.push({
      i, d, z, alpha, dim, x, y,
      a: (c - q * skew) * sx, b: (q + c * skew) * sx, c: -q * sy, d_: c * sy,
    });
  }
  return out.sort((p, q) => p.z - q.z);
}

/* ---------- Achtergronden ----------
   Elke achtergrond is een functie van videocoördinaten, zodat het patroon naast
   het videokader naadloos doorloopt. */
const hash = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967295; };
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  return mix(mix(hash(xi, yi), hash(xi + 1, yi), u), mix(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v);
}
const rgb = hex => [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16));

function sett(list) { // [kleur, breedte]… → opzoektabel met één kleur per draad
  const t = []; for (const [c, w] of list) for (let k = 0; k < w; k++) t.push(rgb(c)); return t;
}
function tartan(list) {
  const t = sett(list), n = t.length, px = 3.2;
  return (x, y, o) => {
    const tx = Math.floor(x / px), ty = Math.floor(y / px);
    const over = mod(tx + ty, 4) < 2, A = t[mod(tx, n)], B = t[mod(ty, n)];
    const w = over ? .66 : .34, l = .84 + .2 * noise(x / 90, y / 70) + .1 * (hash(tx, ty) - .5);
    for (let k = 0; k < 3; k++) o[k] = (A[k] * w + B[k] * (1 - w)) * l;
  };
}
const R1 = '#7d1a22', R2 = '#4a1216', G1 = '#2c3520', Y1 = '#a08a44', W1 = '#b9a58c';
const PATTERNS = {
  ruit: tartan([[R1, 62], [W1, 2], [R1, 5], [W1, 2], [R2, 34], [G1, 26], [Y1, 3], [G1, 9], [R2, 52], [G1, 9], [Y1, 3], [G1, 26], [R2, 34], [W1, 2], [R1, 5], [W1, 2]]),
  mos: tartan([['#33412b', 60], ['#c0a86a', 2], ['#33412b', 8], ['#18231d', 44], ['#6d2a24', 8], ['#18231d', 44], ['#4d5a38', 26], ['#d8ccb0', 2]]),
  linnen: (x, y, o) => {
    const h = noise(x / 3, y / 70) * 26 + noise(x / 70, y / 3) * 26 + noise(x / 220, y / 200) * 18;
    o[0] = 150 + h; o[1] = 122 + h * .97; o[2] = 94 + h * .9;
  },
  hout: (x, y, o) => {
    const plank = Math.floor(x / 270), px = x - plank * 270, off = hash(plank, 7) * 900;
    const warp = noise(x / 110 + plank * 9, (y + off) / 420) * 9;
    const ring = .5 + .5 * Math.sin((x / 26 + warp) * 2.1);
    const l = .72 + .2 * ring + .16 * noise(x / 2.4, (y + off) / 90) + .14 * hash(plank, 3);
    const seam = px < 5 ? .35 : px < 9 ? .8 : 1;
    o[0] = 98 * l * seam; o[1] = 58 * l * seam; o[2] = 38 * l * seam;
  },
  fluweel: (x, y, o) => {
    const l = .5 + .75 * Math.pow(noise(x / 380 + noise(x / 500, y / 300) * 2, y / 760), 1.6) + .05 * hash(x | 0, y | 0);
    o[0] = 96 * l; o[1] = 26 * l; o[2] = 52 * l;
  },
};
const BACKGROUNDS = { ruit: 'Rode ruit', mos: 'Groene ruit', linnen: 'Linnen', hout: 'Notenhout', fluweel: 'Fluweel', kleur: 'Eigen kleur' };

function paintBackground(ctx, s, { x0 = 0, y0 = 0, scale = 1 } = {}) {
  const { width: w, height: h } = ctx.canvas, img = ctx.createImageData(w, h), D = img.data, o = [0, 0, 0];
  let f = PATTERNS[s.bg];
  if (!f) { const c = rgb(s.color); f = (x, y, q) => { const g = (hash(x | 0, y | 0) - .5) * 5; q[0] = c[0] + g; q[1] = c[1] + g; q[2] = c[2] + g; }; }
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) {
    f(x0 + x / scale, y0 + y / scale, o);
    D[k] = o[0]; D[k + 1] = o[1]; D[k + 2] = o[2]; D[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
function paintVignette(ctx, W, H) {
  const g = ctx.createRadialGradient(W / 2, H * .42, Math.min(W, H) * .25, W / 2, H * .5, Math.hypot(W, H) * .56);
  g.addColorStop(0, 'rgba(255,225,190,.07)'); g.addColorStop(.35, 'rgba(20,6,4,0)'); g.addColorStop(1, 'rgba(14,4,3,.62)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

/* ---------- Kaarten ---------- */
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawFit(ctx, img, x, y, w, h, cover, focus = .5) {
  const k = (cover ? Math.max : Math.min)(w / img.width, h / img.height);
  const dw = img.width * k, dh = img.height * k, f = cover ? focus : .5;
  ctx.drawImage(img, x + (w - dw) * f, y + (h - dh) * f, dw, dh);
}
function fitText(ctx, text, max, size, font) {
  do { ctx.font = `${size}px ${font}`; size *= .94; } while (ctx.measureText(text).width > max && size > 8);
}
/* Tekent één fotokaart plat; de verhouding van de foto blijft altijd behouden. */
function paintCard(canvas, img, photo, s, w) {
  const h = Math.round(w * CARD_RATIO); w = Math.round(w);
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const P = s.border, r = w * (P ? .026 : .045);
  const win = P ? { x: w * .075, y: w * .125, w: w * .85, h: w * 1.15, r: w * .018 } : { x: 0, y: 0, w, h, r };
  ctx.save(); rr(ctx, 0, 0, w, h, r); ctx.clip();
  if (P) {
    const g = ctx.createLinearGradient(0, 0, w * .5, h);
    g.addColorStop(0, '#f8f4eb'); g.addColorStop(.6, '#f1ece0'); g.addColorStop(1, '#e6dfd0');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  ctx.save(); rr(ctx, win.x, win.y, win.w, win.h, win.r); ctx.clip();
  ctx.fillStyle = '#1d1512'; ctx.fillRect(win.x, win.y, win.w, win.h);
  if (img) {
    if (s.fit === 'heel') {
      // Hele foto: opvulling is een sterk uitvergrote, vervaagde versie van dezelfde foto.
      const t = document.createElement('canvas'); t.width = 14; t.height = 18;
      drawFit(t.getContext('2d'), img, 0, 0, 14, 18, true);
      ctx.drawImage(t, 1, 1, 12, 16, win.x, win.y, win.w, win.h);
      ctx.fillStyle = 'rgba(20,12,9,.35)'; ctx.fillRect(win.x, win.y, win.w, win.h);
    }
    drawFit(ctx, img, win.x, win.y, win.w, win.h, s.fit !== 'heel', photo.focus);
  }
  if (P) { // foto ligt iets verzonken in het papier
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = w * .018; ctx.shadowOffsetY = w * .004;
    ctx.lineWidth = w * .012; ctx.strokeStyle = 'rgba(40,28,20,.55)';
    rr(ctx, win.x - w * .006, win.y - w * .006, win.w + w * .012, win.h + w * .012, win.r); ctx.stroke();
    ctx.shadowColor = 'transparent';
  }
  const gl = ctx.createLinearGradient(win.x, win.y, win.x + win.w, win.y + win.h);
  gl.addColorStop(0, 'rgba(255,255,255,.13)'); gl.addColorStop(.32, 'rgba(255,255,255,.03)'); gl.addColorStop(.33, 'rgba(255,255,255,0)');
  ctx.fillStyle = gl; ctx.fillRect(win.x, win.y, win.w, win.h);
  ctx.restore();
  if (s.captions && photo.caption) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (!P) {
      const g = ctx.createLinearGradient(0, h * .78, 0, h);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.6)');
      ctx.fillStyle = g; ctx.fillRect(0, h * .78, w, h * .22);
    }
    fitText(ctx, photo.caption, w * .82, w * .078, HAND);
    ctx.fillStyle = P ? '#2b2522' : '#fff';
    ctx.save(); ctx.translate(w / 2, P ? w * 1.432 : h * .93); ctx.rotate(-.025); ctx.fillText(photo.caption, 0, 0); ctx.restore();
  }
  ctx.lineWidth = Math.max(1, w * .005); ctx.strokeStyle = 'rgba(255,255,255,.5)';
  rr(ctx, 0, 0, w, h, r); ctx.stroke();
  ctx.restore();
  return canvas;
}
/* Schaduw als losse, vooraf vervaagde tegel: veel goedkoper dan schaduw per frame. */
const SHADOWS = [{ y: .035, blur: .11, a: .5 }, { y: .006, blur: .02, a: .38 }];
function shadowSprite(cw) {
  const h = cw * CARD_RATIO, pad = cw * .2, c = document.createElement('canvas');
  c.width = cw + pad * 2; c.height = h + pad * 2;
  const ctx = c.getContext('2d'), far = 4000;
  for (const q of SHADOWS) {
    ctx.shadowColor = `rgba(12,3,2,${q.a})`; ctx.shadowBlur = cw * q.blur;
    ctx.shadowOffsetX = far; ctx.shadowOffsetY = cw * q.y;
    rr(ctx, pad - far, pad, cw, h, cw * .026); ctx.fillStyle = '#000'; ctx.fill();
  }
  return { c, pad };
}

/* ---------- Titel en dots in beeld ---------- */
function paintOverlay(ctx, s, n, pos, m) {
  const { W, H } = m, title = s.title.trim();
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';
  if (title) {
    const side = H <= W * 1.5, max = side ? (W - m.cw) / 2 - W * .075 : W * .78;
    let size = side ? Math.min(W, H) * .043 : W * .06, lines;
    ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = size * .4;
    const wrap = () => {
      ctx.font = `600 ${size}px ${SANS}`; lines = [];
      for (const part of title.split('\n')) {
        let line = '';
        for (const word of part.split(/\s+/)) {
          const next = line ? line + ' ' + word : word;
          if (line && ctx.measureText(next).width > max) { lines.push(line); line = word; } else line = next;
        }
        lines.push(line);
      }
      return lines.some(l => ctx.measureText(l).width > max) || lines.length > (side ? 7 : 2);
    };
    while (wrap() && size > 18) size *= .93;
    const lh = size * 1.18;
    ctx.textAlign = side ? 'left' : 'center';
    const x = side ? W * .045 : W / 2;
    const y0 = side ? m.heroY - m.ch * .36 : (m.heroY - m.ch / 2) - lh * (lines.length - 1) - H * .04;
    lines.forEach((l, k) => ctx.fillText(l, x, y0 + k * lh));
    ctx.shadowColor = 'transparent';
  }
  if (s.dots && n > 1) {
    const gap = Math.min(W, H) * .026, y = H * (H > W * 1.5 ? .885 : .965), half = Math.min(5, (n - 1) / 2);
    const p = mod(pos, n), first = clamp(p - half, 0, Math.max(0, n - 1 - half * 2));
    for (let i = 0; i < n; i++) {
      const off = i - first - half, edge = clamp(half + .9 - Math.abs(off));
      if (edge <= 0) continue;
      const near = clamp(1 - Math.min(Math.abs(i - p), n - Math.abs(i - p)));
      ctx.globalAlpha = edge * mix(.5, 1, near); ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(W / 2 + off * gap, y, gap * mix(.17, .27, near) * mix(.6, 1, edge), 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- Eén videoframe ---------- */
function drawCards(ctx, list, m, sprites, shadow) {
  const { cw, ch } = m;
  for (const p of list) {
    const sp = sprites[p.i]; if (!sp || p.alpha <= .003) continue;
    ctx.setTransform(p.a, p.b, p.c, p.d_, p.x, p.y);
    ctx.globalAlpha = p.alpha;
    if (shadow) ctx.drawImage(shadow.c, -cw / 2 - shadow.pad, -ch / 2 - shadow.pad);
    ctx.drawImage(sp, -cw / 2, -ch / 2, cw, ch);
    if (p.dim > .003) { ctx.globalAlpha = p.alpha * p.dim; ctx.fillStyle = '#170a08'; rr(ctx, -cw / 2, -ch / 2, cw, ch, cw * .026); ctx.fill(); }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
}

window.Engine = {
  FORMATS, CARD_RATIO, SHADOWS, BACKGROUNDS, clamp, mod, mix, easeInOut, transitionTime, duration, timeline, timeOf,
  metrics, poses, paintBackground, paintVignette, paintCard, shadowSprite, paintOverlay, drawCards,
};
})();
