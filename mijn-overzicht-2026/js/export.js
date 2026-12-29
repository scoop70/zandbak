/* MP4 maken: elk frame wordt op een canvas getekend en in web workers naar H.264 gecodeerd. */
(() => {
'use strict';
const E = window.Engine, FPS = 30;
class Cancelled extends Error {}
let library;
const loadEncoder = () => library ||= new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = 'vendor/h264-mp4-encoder.min.js';
  s.onload = () => ok(window.HME); s.onerror = () => { library = null; no(new Error('De videomodule kon niet worden geladen. Controleer je verbinding en probeer opnieuw.')); };
  document.head.append(s);
});
// Ruimte geven aan de interface zonder timervertraging in een achtergrondtabblad.
const chan = new MessageChannel(), waiting = []; chan.port1.onmessage = () => waiting.shift()?.();
const breathe = () => new Promise(r => { waiting.push(r); chan.port2.postMessage(0); });

async function render(photos, s, { signal, progress }) {
  const F = E.FORMATS[s.format], n = photos.length, m = E.metrics(F.w, F.h);
  const total = Math.max(1, Math.round(E.duration(n, s) * FPS));
  const check = () => { if (signal.aborted) throw new Cancelled(); };
  const small = matchMedia('(pointer:coarse)').matches, cores = navigator.hardwareConcurrency || 4;
  progress(0, 'Achtergrond en kaarten voorbereiden');
  const mk = () => Object.assign(document.createElement('canvas'), { width: F.w, height: F.h });
  const bg = mk(), frame = mk(), over = mk();
  const ctx = frame.getContext('2d', { alpha: false }), octx = over.getContext('2d'), bctx = bg.getContext('2d', { alpha: false });
  let enc, lock;
  const sprites = {}, used = new Map(), LIMIT = 30;
  try {
    try { lock = await navigator.wakeLock?.request('screen'); } catch {}
    const HME = await loadEncoder(); check();
    await breathe();
    E.paintBackground(bctx, s); E.paintVignette(bctx, F.w, F.h);
    const shadow = s.shadow ? E.shadowSprite(m.cw) : null;
    try {
      enc = await HME.createH264MP4WorkerEncoder({
        width: F.w, height: F.h, frameRate: FPS, backend: 'auto', speed: 2, quantizationParameter: 22, groupOfPictures: 30,
        ...(small ? { workers: Math.min(3, Math.max(1, cores - 1)), maxQueuedFrames: 45, groupOfPictures: 15 } : {}),
      });
    } catch (e) { console.error(e); throw new Error('Deze browser kan geen video maken. Werk hem bij: Safari 16.4, Chrome 91 of Firefox 113 en nieuwer werken.'); }

    const sprite = async i => {
      used.delete(i); used.set(i, 1);
      if (sprites[i]) return;
      const img = await createImageBitmap(photos[i].blob);
      sprites[i] = E.paintCard(document.createElement('canvas'), img, photos[i], s, m.cw); img.close?.();
      if (used.size > LIMIT) { const old = used.keys().next().value; used.delete(old); sprites[old].width = 1; delete sprites[old]; }
    };
    let overlayPos = NaN;
    const list = (t, tl) => E.poses(n, tl.pos, s, m, { open: tl.open, drift: 1, time: t });
    for (let f = 0; f < total; f++) {
      check();
      const t = f / FPS, tl = E.timeline(t, n, s);
      // Bewegingsonscherpte: vier tussenbeelden binnen de sluitertijd middelen.
      const subs = s.blur && tl.moving ? 4 : 1;
      const all = [];
      for (let k = 0; k < subs; k++) { const q = t + k / subs * .5 / FPS; all.push(list(q, E.timeline(q, n, s))); }
      for (const l of all) for (const p of l) if (p.alpha > .003 && p.x > -m.ch && p.x < F.w + m.ch) await sprite(p.i);
      all.forEach((l, k) => {
        if (!k) { ctx.globalAlpha = 1; ctx.drawImage(bg, 0, 0); E.drawCards(ctx, l, m, sprites, shadow); return; }
        octx.globalAlpha = 1; octx.drawImage(bg, 0, 0); E.drawCards(octx, l, m, sprites, shadow); overlayPos = NaN;
        ctx.globalAlpha = 1 / (k + 1); ctx.drawImage(over, 0, 0); ctx.globalAlpha = 1;
      });
      if (overlayPos !== tl.pos) { E.paintOverlay(octx, s, n, tl.pos, m); overlayPos = tl.pos; }
      ctx.drawImage(over, 0, 0);
      await enc.addFrame(frame);
      if (f % 2 === 0) { progress(f / total * .97, `Beeld ${f + 1} van ${total}`); await breathe(); }
    }
    check(); progress(.97, 'MP4 afronden');
    const data = await enc.finalize();
    check(); progress(1, 'Klaar');
    return { blob: new Blob([data], { type: 'video/mp4' }), w: F.w, h: F.h, seconds: total / FPS };
  } finally {
    enc?.delete(); lock?.release?.().catch(() => {});
    for (const c of [bg, frame, over, ...Object.values(sprites)]) c.width = c.height = 1;
  }
}
window.Exporter = { render, Cancelled };
})();
