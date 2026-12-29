/* Interface: galerij, uploaden, sorteren, instellingen, preview en export. */
(() => {
'use strict';
const E = window.Engine, P = window.Photos, $ = id => document.getElementById(id);
const DEFAULTS = { bg: 'ruit', color: '#5b2333', transition: 'smooth', hold: 1.6, speed: 1, fit: 'vul', border: true, shadow: true, captions: true, dots: true, blur: true, title: '', format: '9:16' };
const TRANSITIONS = { smooth: 'Smooth', slide: 'Slide', zoom: 'Zoom', fade: 'Fade' };
const FITS = { vul: 'Beeldvullend', heel: 'Hele foto' };
const calm = matchMedia('(prefers-reduced-motion:reduce)');
let S = { ...DEFAULTS };
try { S = { ...S, ...JSON.parse(localStorage.getItem('fotowaaier') || '{}') }; } catch {}
if (!E.BACKGROUNDS[S.bg]) S.bg = 'ruit';
if (!TRANSITIONS[S.transition]) S.transition = 'smooth';
if (!E.FORMATS[S.format]) S.format = '9:16';

let photos = [], pos = 0, clock = 0, playing = false, tween = null, raf = 0, last = 0, open = 1, drift = 0;
let view = { k: 1, ox: 0, oy: 0 }, m, cards = new Map(), revision = 0, result = null, job = null, step = 'fotos';
const n = () => photos.length, current = () => (n() ? E.mod(Math.round(pos), n()) : 0);
const url = p => p.url ||= URL.createObjectURL(p.blob);

/* ---------- Melding ---------- */
let toastT;
function toast(text, undo, ms = 5000) {
  const t = $('toast'), b = t.querySelector('button');
  t.querySelector('span').textContent = text; b.hidden = !undo;
  b.onclick = () => { t.classList.remove('on'); undo(); };
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}

/* ---------- Galerij: kaarten met CSS-transformaties ---------- */
const area = $('area'), world = $('world'), over = $('over'), octx = over.getContext('2d');
const dpr = () => Math.min(2, devicePixelRatio || 1);
let bgKey = '';
function layout() {
  const F = E.FORMATS[S.format], W = area.clientWidth, H = area.clientHeight;
  if (!W || !H) return;
  m = E.metrics(F.w, F.h);
  const pad = W < 500 ? 8 : 16, k = Math.min((W - pad * 2) / F.w, (H - pad * 2) / F.h);
  view = { k, ox: (W - F.w * k) / 2, oy: (H - F.h * k) / 2 };
  world.style.transform = `translate(${view.ox}px,${view.oy}px) scale(${k})`;
  Object.assign($('frame').style, { left: view.ox + 'px', top: view.oy + 'px', width: F.w * k + 'px', height: F.h * k + 'px' });
  over.width = Math.round(F.w * k * dpr()); over.height = Math.round(F.h * k * dpr());
  const key = [W, H, S.format, S.bg, S.bg === 'kleur' && S.color].join();
  if (key !== bgKey) {
    bgKey = key;
    const c = $('bg'); c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    E.paintBackground(ctx, S, { x0: -view.ox / k, y0: -view.oy / k, scale: k });
    ctx.save(); ctx.translate(view.ox, view.oy); ctx.scale(k, k);
    ctx.beginPath(); ctx.rect(0, 0, F.w, F.h); ctx.clip(); E.paintVignette(ctx, F.w, F.h); ctx.restore();
  }
  for (const c of cards.values()) c.key = '';
  draw();
}
const spriteKey = p => [p.id, p.caption, p.focus, S.border, S.fit, S.captions, Math.round(m.cw * view.k)].join('|');
const images = new Map(); // gedecodeerde foto's op schermformaat, beperkt aantal
async function image(p) {
  if (images.has(p.id)) { const v = images.get(p.id); images.delete(p.id); images.set(p.id, v); return v; }
  const job = (async () => {
    const bmp = await createImageBitmap(p.blob), k = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.(); return c;
  })();
  images.set(p.id, job);
  if (images.size > 28) images.delete(images.keys().next().value);
  return job;
}
function card(p) {
  let c = cards.get(p.id);
  if (!c) {
    const el = document.createElement('div'); el.className = 'card';
    const cv = document.createElement('canvas'), dim = document.createElement('i'); el.append(cv, dim);
    el.dataset.id = p.id; world.append(el); c = { el, cv, dim, key: '' }; cards.set(p.id, c);
  }
  const key = spriteKey(p);
  if (c.key !== key) {
    c.key = key;
    c.el.style.width = m.cw + 'px'; c.el.style.height = m.ch + 'px';
    c.el.style.margin = `${-m.ch / 2}px 0 0 ${-m.cw / 2}px`;
    c.el.style.borderRadius = c.dim.style.borderRadius = m.cw * (S.border ? .026 : .045) + 'px';
    image(p).then(img => { if (c.key === key) E.paintCard(c.cv, img, p, S, Math.max(80, m.cw * view.k * dpr())); }).catch(() => {});
  }
  c.el.style.boxShadow = S.shadow ? E.SHADOWS.map(q => `0 ${m.cw * q.y}px ${m.cw * q.blur}px rgba(12,3,2,${q.a})`).join() : 'none';
  return c;
}
function draw() {
  if (!m) return;
  const list = E.poses(n(), pos, S, m, { open, drift, time: clock }), seen = new Set();
  list.forEach((p, z) => {
    if (p.alpha <= .003) return;
    const ph = photos[p.i], c = card(ph); seen.add(ph.id);
    c.el.style.transform = `matrix(${p.a},${p.b},${p.c},${p.d_},${p.x},${p.y})`;
    c.el.style.opacity = p.alpha; c.el.style.zIndex = z; c.dim.style.opacity = p.dim; c.el.style.visibility = '';
  });
  for (const [id, c] of cards) if (!seen.has(id)) {
    if (cards.size > 30 || !photos.some(p => p.id === id)) { c.el.remove(); c.cv.width = 1; cards.delete(id); } else c.el.style.visibility = 'hidden';
  }
  const F = E.FORMATS[S.format], k = over.width / F.w;
  octx.setTransform(k, 0, 0, k, 0, 0); E.paintOverlay(octx, S, n(), pos, m);
  paintTransport();
}
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
let dotKey = '';
function paintTransport() {
  const N = n(), i = current(), total = E.duration(N, S), key = N + ':' + i;
  const t = playing ? clock : N ? E.timeOf(i, S) : 0;
  if (document.activeElement !== $('seek') || playing) $('seek').value = total ? t / total * 1000 : 0;
  $('seek').style.setProperty('--f', (total ? t / total * 100 : 0) + '%');
  $('clock').textContent = N ? `${mmss(t)} van ${mmss(total)}` : '';
  if (key === dotKey) return; dotKey = key;
  const box = $('dots'), had = box.contains(document.activeElement), W = 11, from = E.clamp(i - 5, 0, Math.max(0, N - W));
  box.replaceChildren(...photos.slice(from, from + W).map((_, k) => {
    const b = document.createElement('button'), j = from + k; b.type = 'button';
    b.setAttribute('aria-label', `Foto ${j + 1} van ${N}`); if (j === i) b.setAttribute('aria-current', 'true');
    if ((k === 0 && from > 0) || (k === W - 1 && from + W < N)) b.style.setProperty('--s', .55);
    b.onclick = () => go(j); return b;
  }));
  if (had) box.querySelector('[aria-current]')?.focus();
  markCurrent();
}

/* ---------- Beweging ---------- */
function tick(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now; raf = 0;
  if (playing) {
    clock += dt; const total = E.duration(n(), S);
    drift = Math.min(1, drift + dt * 2);
    if (clock >= total) { clock = total; stop(); }
    const t = E.timeline(clock, n(), S); pos = t.pos; open = t.open;
  } else {
    drift = Math.max(0, drift - dt * 4);
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / tween.d);
      pos = E.mix(tween.from, tween.to, tween.ease(tween.t)); open = E.mix(tween.open, 1, tween.t);
      if (tween.t >= 1) { pos = E.mod(tween.to, n() || 1); tween = null; open = 1; }
    }
  }
  draw(); if (playing || tween || drift > 0) run();
}
function run() { if (!raf) { raf = requestAnimationFrame(tick); } }
function kick() { if (!raf) last = performance.now(); run(); }
function animateTo(to, soft) {
  const dist = Math.abs(to - pos);
  tween = { from: pos, to, t: 0, open, d: calm.matches ? .001 : Math.max(.12, E.transitionTime(S) * (soft ? Math.min(1, dist + .25) : 1 + Math.min(1.2, (dist - 1) * .16))), ease: soft ? (t => 1 - Math.pow(1 - t, 3)) : E.easeInOut };
  kick();
}
function go(i) { if (!n()) return; if (playing) stop(); let d = E.mod(i - pos, n()); if (d > n() / 2) d -= n(); animateTo(pos + d); }
function shift(by) { if (n() < 2) return; if (playing) stop(); animateTo(Math.round(tween ? tween.to : pos) + by); }
function play(from) {
  if (!n()) { toast("Voeg eerst foto's toe."); return; }
  const total = E.duration(n(), S);
  clock = from ?? (current() === n() - 1 ? 0 : current() ? E.timeOf(current(), S) : 0);
  if (clock >= total) clock = 0;
  tween = null; playing = true; setPlayUI(); kick();
}
function stop() { playing = false; setPlayUI(); if (n()) animateTo(Math.round(pos), true); }
function setPlayUI() { $('play').classList.toggle('playing', playing); $('play').setAttribute('aria-label', playing ? 'Pauzeren' : 'Afspelen'); }

$('play').onclick = () => (playing ? stop() : play());
$('prev').onclick = () => shift(-1); $('next').onclick = () => shift(1);
$('seek').oninput = e => {
  if (!n()) return;
  playing = false; setPlayUI(); tween = null;
  clock = e.target.value / 1000 * E.duration(n(), S);
  const t = E.timeline(clock, n(), S); pos = t.pos; open = t.open; drift = 0; draw();
  e.target.style.setProperty('--f', e.target.value / 10 + '%');
};
$('seek').onchange = () => { if (n()) animateTo(Math.round(pos), true); };

let grab = null;
area.addEventListener('pointerdown', e => {
  if (e.button || n() < 2) return;
  grab = { x: e.clientX, y: e.clientY, pos, t: performance.now(), moved: false, id: e.pointerId };
});
area.addEventListener('pointermove', e => {
  if (!grab || e.pointerId !== grab.id) return;
  const dx = e.clientX - grab.x;
  if (!grab.moved) {
    if (Math.abs(dx) < 6) return;
    grab.moved = true; area.setPointerCapture(e.pointerId); area.classList.add('drag');
    if (playing) { playing = false; setPlayUI(); } tween = null; grab.pos = pos; grab.x = e.clientX; return;
  }
  pos = grab.pos - dx / (m.cw * view.k * 1.2); drift = 0; open = 1; draw();
});
const release = e => {
  if (!grab || e.pointerId !== grab.id) return;
  const g = grab; grab = null; area.classList.remove('drag');
  if (g.moved) {
    const dx = e.clientX - g.x, fast = Math.abs(dx) > 18 && performance.now() - g.t < 350;
    animateTo(fast ? (dx < 0 ? Math.max(Math.round(pos), Math.floor(g.pos + .5) + 1) : Math.min(Math.round(pos), Math.floor(g.pos + .5) - 1)) : Math.round(pos), true);
  } else if (e.type === 'pointerup') {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.card'), i = photos.findIndex(p => p.id === el?.dataset.id);
    if (i >= 0 && i !== current()) go(i);
  }
};
area.addEventListener('pointerup', release); area.addEventListener('pointercancel', release);
document.addEventListener('keydown', e => {
  if (e.target.closest('input,textarea,li,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowRight') { shift(1); e.preventDefault(); }
  else if (e.key === 'ArrowLeft') { shift(-1); e.preventDefault(); }
  else if (e.key === ' ' && !e.target.closest('button,a,video')) { $('play').click(); e.preventDefault(); }
});

/* ---------- Foto's ---------- */
function changed({ persist = true } = {}) { // inhoud of instelling gewijzigd
  revision++; dotKey = '';
  if (persist && !photos.some(p => p.sample)) P.save(photos);
  if (persist && photos.some(p => p.sample)) P.save([]);
  if (result) $('stale').hidden = false;
  renderGrid(); refreshVideo(); kick();
}
function renderGrid() {
  const N = n(), sample = photos.some(p => p.sample);
  $('count').textContent = N && !sample ? N : ''; $('sampleNote').hidden = !sample;
  $('sortHint').hidden = N < 2; $('clear').hidden = !N; $('edit').hidden = !N;
  $('clear').textContent = sample ? "Voorbeeldfoto's wissen" : `Alle ${N} foto's wissen`;
  const focusId = document.activeElement?.closest?.('#grid li')?.dataset.id;
  const old = new Map([...$('grid').children].map(li => [li.dataset.id, li]));
  $('grid').replaceChildren(...photos.map((p, i) => {
    let li = old.get(p.id);
    if (!li) {
      li = document.createElement('li'); li.dataset.id = p.id; li.tabIndex = 0;
      const img = new Image(); img.src = url(p); img.alt = ''; img.draggable = false; img.decoding = 'async';
      const b = document.createElement('button'); b.type = 'button';
      b.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
      b.onclick = ev => { ev.stopPropagation(); remove(p.id); };
      li.append(img, document.createElement('span'), b);
    }
    li.querySelector('span').textContent = i ? i + 1 : 'Opening';
    li.setAttribute('aria-label', `Foto ${i + 1}${i ? '' : ', openingsfoto'}${p.caption ? ', ' + p.caption : ''}. Alt en pijltje verplaatst.`);
    li.querySelector('button').setAttribute('aria-label', `Verwijder foto ${i + 1}`);
    return li;
  }));
  if (focusId) [...$('grid').children].find(l => l.dataset.id === focusId)?.focus();
  markCurrent();
}
function markCurrent() {
  const i = current(), p = photos[i];
  [...$('grid').children].forEach((li, k) => (k === i ? li.setAttribute('aria-current', 'true') : li.removeAttribute('aria-current')));
  $('edit').hidden = !p; if (!p) return;
  $('editNr').textContent = i + 1;
  if (document.activeElement !== $('caption') || $('caption').dataset.id !== p.id) { $('caption').value = p.caption; $('caption').dataset.id = p.id; }
  $('focus').value = p.focus * 100; $('focus').style.setProperty('--f', p.focus * 100 + '%');
  $('focusRow').hidden = S.fit === 'heel';
  $('mvL').disabled = $('first').disabled = i === 0; $('mvR').disabled = i === n() - 1;
}
function move(from, to) {
  if (to < 0 || to >= n() || from === to) return;
  if (playing) stop();
  const keep = photos[from]; photos.splice(to, 0, photos.splice(from, 1)[0]);
  tween = null; pos = photos.indexOf(keep); changed();
}
function remove(id) {
  const i = photos.findIndex(p => p.id === id); if (i < 0) return;
  if (playing) stop();
  const [p] = photos.splice(i, 1), c = current;
  tween = null; pos = n() ? E.clamp(i < pos ? Math.round(pos) - 1 : Math.round(pos), 0, n() - 1) : 0;
  changed();
  toast('Foto verwijderd.', () => { photos.splice(Math.min(i, n()), 0, p); pos = photos.indexOf(p); changed(); });
}
$('caption').oninput = e => { const p = photos.find(q => q.id === e.target.dataset.id); if (p) { p.caption = e.target.value; changed(); } };
$('focus').oninput = e => { const p = photos[current()]; if (p) { p.focus = e.target.value / 100; e.target.style.setProperty('--f', e.target.value + '%'); changed(); } };
$('mvL').onclick = () => move(current(), current() - 1); $('mvR').onclick = () => move(current(), current() + 1);
$('first').onclick = () => { move(current(), 0); toast('Dit is nu je openingsfoto.'); };
$('del').onclick = () => remove(photos[current()].id);
$('clear').onclick = () => {
  const old = photos; if (playing) stop(); photos = []; tween = null; pos = 0; changed();
  toast("Alle foto's zijn gewist.", () => { photos = old; changed(); }, 8000);
};

let busy = false;
async function add(files) {
  files = [...files]; if (!files.length) return;
  if (busy) { toast("Even wachten, de vorige foto's worden nog ingelezen."); return; }
  busy = true; $('pick').disabled = true; $('importing').hidden = false; setStep('fotos');
  if (playing) stop();
  const failed = []; let added = 0, skipped = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; $('importBar').value = i / files.length; $('importText').textContent = `Foto ${i + 1} van ${files.length} verkleinen`;
    if (!photos.some(p => p.sample) && n() >= P.MAX_PHOTOS) { skipped = files.length - i; break; }
    try {
      const p = await P.importFile(f, () => { $('importText').textContent = `Foto ${i + 1} van ${files.length}: HEIC omzetten, dit duurt iets langer`; });
      if (photos.some(q => q.sample)) { photos = []; pos = 0; tween = null; }
      photos.push(p); added++; changed({ persist: false });
    } catch (e) { failed.push(`${f.name}: ${e.message === 'geheugen' ? 'te groot voor het geheugen van dit apparaat.' : e.message}`); }
  }
  busy = false; $('pick').disabled = false; $('importing').hidden = true;
  if (added) P.save(photos);
  const parts = [];
  if (added) parts.push(added === 1 ? '1 foto toegevoegd.' : `${added} foto's toegevoegd.`);
  if (skipped) parts.push(`${skipped} overgeslagen: het maximum is ${P.MAX_PHOTOS}.`);
  if (failed.length) parts.push(failed.length === 1 ? failed[0] : `${failed.length} bestanden zijn niet gelukt. ${failed[0]}`);
  toast(parts.join(' '), null, failed.length || skipped ? 10000 : 4000);
}
$('pick').onclick = () => $('file').click();
$('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; add(f); };
let depth = 0; const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; $('veil').hidden = false; e.preventDefault(); } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('veil').hidden = true; } });
addEventListener('drop', e => { if (hasFiles(e)) { e.preventDefault(); depth = 0; $('veil').hidden = true; add(e.dataTransfer.files); } });
addEventListener('paste', e => { if (e.clipboardData?.files.length) add(e.clipboardData.files); });

/* Sorteren: muis sleept direct, vinger na even vasthouden (zodat scrollen blijft werken). */
{
  const grid = $('grid'); let d = null;
  const lift = () => {
    const r = d.li.getBoundingClientRect(); d.on = true; d.dx = d.x - r.left; d.dy = d.y - r.top;
    d.ghost = d.li.cloneNode(true); d.ghost.className = 'lift'; d.ghost.removeAttribute('tabindex');
    Object.assign(d.ghost.style, { width: r.width + 'px', height: r.height + 'px' }); document.body.append(d.ghost);
    d.li.classList.add('held'); follow(); navigator.vibrate?.(12);
  };
  const follow = () => { d.ghost.style.left = d.x - d.dx + 'px'; d.ghost.style.top = d.y - d.dy + 'px'; };
  const end = commit => {
    if (!d) return; clearTimeout(d.timer); const q = d; d = null;
    if (!q.on) return;
    q.ghost.remove(); q.li.classList.remove('held');
    const to = [...grid.children].indexOf(q.li);
    if (commit && to !== q.from) move(q.from, to); else renderGrid();
    addEventListener('click', e => { e.stopPropagation(); }, { capture: true, once: true }); setTimeout(() => dispatchEvent(new Event('click')), 0);
  };
  grid.addEventListener('pointerdown', e => {
    const li = e.target.closest('li'); if (!li || e.button || e.target.closest('button') || busy) return;
    d = { li, id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, from: [...grid.children].indexOf(li), touch: e.pointerType !== 'mouse' };
    if (d.touch) d.timer = setTimeout(() => d && lift(), 260);
  });
  addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    d.x = e.clientX; d.y = e.clientY;
    if (!d.on) { if (Math.hypot(d.x - d.sx, d.y - d.sy) > 7) { if (d.touch) end(false); else lift(); } return; }
    follow();
    const t = document.elementFromPoint(d.x, d.y)?.closest('#grid li');
    if (t && t !== d.li) { const a = [...grid.children]; a.indexOf(t) > a.indexOf(d.li) ? t.after(d.li) : t.before(d.li); }
  });
  addEventListener('pointerup', e => { if (d && e.pointerId === d.id) end(true); });
  addEventListener('pointercancel', e => { if (d && e.pointerId === d.id) end(false); });
  addEventListener('touchmove', e => { if (d?.on) e.preventDefault(); }, { passive: false });
  grid.addEventListener('contextmenu', e => e.preventDefault());
  grid.addEventListener('click', e => { const li = e.target.closest('li'); if (li && !e.target.closest('button')) go(photos.findIndex(p => p.id === li.dataset.id)); });
  grid.addEventListener('keydown', e => {
    if (e.target.tagName !== 'LI') return;
    const i = photos.findIndex(p => p.id === e.target.dataset.id), by = { ArrowLeft: -1, ArrowUp: -4, ArrowRight: 1, ArrowDown: 4 }[e.key];
    if (by) { e.preventDefault(); if (e.altKey) move(i, E.clamp(i + by, 0, n() - 1)); else grid.children[E.clamp(i + by, 0, n() - 1)].focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(i); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(photos[i].id); }
  });
}

/* ---------- Instellingen ---------- */
function set(patch) {
  S = { ...S, ...patch }; try { localStorage.setItem('fotowaaier', JSON.stringify(S)); } catch {}
  if (playing && ('hold' in patch || 'speed' in patch)) clock = E.timeOf(current(), S);
  revision++; if (result) $('stale').hidden = false;
  syncControls(); layout(); refreshVideo();
}
function choice(id, items, key, make) {
  for (const [v, label] of Object.entries(items)) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.v = v;
    if (make) make(b, v, label); else b.textContent = label;
    b.onclick = () => { set({ [key]: v }); if (key === 'transition' && !playing) shift(1); }; $(id).append(b);
  }
}
choice('transitions', TRANSITIONS, 'transition'); choice('fits', FITS, 'fit');
choice('bgs', E.BACKGROUNDS, 'bg', (b, v, label) => {
  let s;
  if (v === 'kleur') { s = document.createElement('em'); s.id = 'ownColor'; }
  else { s = document.createElement('canvas'); s.width = 210; s.height = 120; E.paintBackground(s.getContext('2d'), { bg: v }, { scale: .4 }); }
  b.append(s, label);
});
choice('formats', E.FORMATS, 'format', (b, v, F) => {
  const box = document.createElement('em'), k = 34 / Math.max(F.w, F.h), t = document.createElement('small');
  box.style.width = F.w * k + 'px'; box.style.height = F.h * k + 'px'; t.textContent = F.label; b.append(box, v, t);
});
const CHECKS = { border: 'border', shadow: 'shadow', captions: 'captions', dotsOn: 'dots', blur: 'blur' };
for (const [id, key] of Object.entries(CHECKS)) $(id).onchange = e => set({ [key]: e.target.checked });
$('hold').oninput = e => set({ hold: +e.target.value }); $('speed').oninput = e => set({ speed: +e.target.value });
$('color').oninput = e => set({ color: e.target.value, bg: 'kleur' }); $('title').oninput = e => set({ title: e.target.value });
$('reset').onclick = () => { const old = S; set({ ...DEFAULTS }); toast('Standaardinstellingen teruggezet.', () => set(old)); };
const nl = (v, d = 1) => v.toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });
function syncControls() {
  for (const [id, key] of [['bgs', 'bg'], ['transitions', 'transition'], ['fits', 'fit'], ['formats', 'format']]) for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.v === S[key]);
  for (const [id, key] of Object.entries(CHECKS)) $(id).checked = S[key];
  $('captions').disabled = false; $('ownColor').style.background = S.color; $('color').value = S.color; $('colorRow').hidden = S.bg !== 'kleur';
  for (const id of ['hold', 'speed']) { const r = $(id); r.value = S[id]; r.style.setProperty('--f', (S[id] - r.min) / (r.max - r.min) * 100 + '%'); }
  $('holdOut').textContent = nl(S.hold) + ' seconden'; $('speedOut').textContent = `overgang ${nl(E.transitionTime(S), 2)} s`;
  if (document.activeElement !== $('title')) $('title').value = S.title;
}

/* ---------- Video ---------- */
function refreshVideo() {
  const F = E.FORMATS[S.format], t = E.duration(n(), S);
  $('spec').textContent = n() ? `${n()} ${n() === 1 ? 'foto' : "foto's"}, ${nl(t)} seconden, ${F.w} × ${F.h} pixels, 30 beelden per seconde.` : "Voeg eerst foto's toe.";
  const tip = !n() ? '' : photos.some(p => p.sample) ? "Je gebruikt nu de voorbeeldfoto's." : t > 180 ? 'Dit is langer dan 3 minuten. Kort de tijd per foto in voor een Reel.' : t > 60 && S.format === '9:16' ? 'Langer dan 60 seconden: een Story knipt Instagram in delen, een Reel kan wel.' : '';
  $('tip').textContent = tip; $('tip').hidden = !tip;
  $('make').disabled = $('preview').disabled = !n() || !!job;
}
$('preview').onclick = () => { play(0); if (innerWidth <= 760) scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' }); };
$('make').onclick = async () => {
  if (job || !n()) return;
  if (busy) { toast("Wacht tot alle foto's zijn ingelezen."); return; }
  if (playing) stop();
  dropResult(); job = new AbortController(); refreshVideo();
  $('error').hidden = true; $('rendering').hidden = false; $('make').hidden = $('preview').hidden = true;
  $('rendering').scrollIntoView({ block: 'nearest' });
  const rev = revision, t0 = performance.now(), title = document.title;
  try {
    await document.fonts.ready;
    const r = await Exporter.render(photos.slice(), { ...S }, {
      signal: job.signal,
      progress(v, text) {
        const p = Math.floor(v * 100); $('pct').textContent = p + '%'; $('bar').value = v; $('status').textContent = text; document.title = `${p}% ${title}`;
        const el = (performance.now() - t0) / 1000;
        $('eta').textContent = v > .06 && v < .97 ? `Nog ongeveer ${Math.max(1, Math.round(el / v * (1 - v)))} seconden. Houd dit venster open.` : 'Houd dit venster open.';
      },
    });
    showResult(r, rev);
  } catch (e) {
    if (e instanceof Exporter.Cancelled) toast('Het maken van de video is gestopt.');
    else { console.error(e); $('error').textContent = /^(Deze browser|De videomodule)/.test(e.message) ? e.message : `De video maken is niet gelukt. Sluit andere tabbladen of gebruik minder foto's en probeer het opnieuw. (${e.message || e})`; $('error').hidden = false; }
  } finally { job = null; document.title = title; $('rendering').hidden = true; $('make').hidden = $('preview').hidden = false; refreshVideo(); }
};
$('cancel').onclick = () => { job?.abort(); $('status').textContent = 'Stoppen'; };
function dropResult() { if (result) { $('movie').removeAttribute('src'); $('movie').load(); URL.revokeObjectURL(result.url); result = null; } $('result').hidden = true; $('make').textContent = 'Maak mijn video'; }
let saver = null; // downloadfunctie van claude.ai, als de app daar draait
window.claude?.use?.('downloads').then(d => { saver = d; }).catch(() => {});
function showResult(r, rev) {
  const d = new Date(), name = `fotowaaier-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${S.format.replace(':', 'x')}.mp4`;
  result = { ...r, name, url: URL.createObjectURL(r.blob), file: new File([r.blob], name, { type: 'video/mp4' }) };
  $('movie').src = result.url; $('save').href = result.url; $('save').download = name;
  $('movie').play().catch(() => {});
  $('info').textContent = `${r.w} × ${r.h}, ${nl(r.seconds)} seconden, ${nl(r.blob.size / 1e6)} MB`;
  $('stale').hidden = rev === revision; $('result').hidden = false; $('make').textContent = 'Maak opnieuw';
  let can = false; try { can = !window.claude?.use && !!navigator.canShare?.({ files: [result.file] }); } catch {}
  $('share').hidden = !can; $('result').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'start' });
}
$('save').onclick = async e => {
  if (!window.claude?.use) return; // gewone website: de link zelf downloadt
  e.preventDefault();
  if (!saver) { toast('Downloaden kan in deze weergave niet. Open de pagina in de browser.'); return; }
  try { await saver.save({ filename: result.name, data: result.blob }); toast('Je video is opgeslagen.'); }
  catch (err) { if (err?.code !== 'declined') toast(err?.code === 'rate_limited' ? 'Er staat al een downloadvraag open.' : 'Opslaan lukt in deze weergave niet. Open de pagina in de browser of op een computer.', null, 9000); }
};
$('share').onclick = async () => { try { await navigator.share({ files: [result.file] }); } catch (e) { if (e.name !== 'AbortError') toast('Delen lukt niet. Gebruik de downloadknop.'); } };
addEventListener('beforeunload', e => { if (job) e.preventDefault(); });

/* ---------- Stappen en start ---------- */
function setStep(s) {
  const change = s !== step; step = s;
  for (const t of ['fotos', 'stijl', 'video']) { $('p-' + t).hidden = t !== s; const b = $('tab-' + t); t === s ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'); }
  if (change) { document.querySelector('aside').scrollTop = 0; if (innerWidth <= 760) scrollTo(0, 0); }
}
document.querySelectorAll('[data-step]').forEach(b => { b.onclick = () => setStep(b.dataset.step); });
let sizeT; new ResizeObserver(() => { cancelAnimationFrame(sizeT); sizeT = requestAnimationFrame(layout); }).observe(area);

(async () => {
  setStep('fotos'); syncControls(); layout(); refreshVideo(); renderGrid();
  photos = await P.load();
  if (!photos.length) photos = await P.samples();
  await Promise.race([document.fonts.load('20px "Nothing You Could Do"').then(() => document.fonts.load('600 20px "Familjen Grotesk"')).catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
  open = calm.matches ? 1 : 0; pos = 0; changed({ persist: false }); animateTo(0);
  if (!calm.matches) tween = { from: 0, to: 0, t: 0, open: 0, d: 1.1, ease: t => t };
})();
})();
