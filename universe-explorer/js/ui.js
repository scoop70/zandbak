// Zijbalk (objectlijst met afstandsbalken), informatiepaneel en statusmeldingen.
import { fmtLy, fmtLyShort, fmtRA, fmtDec, fmtNum, eqToGal, moonPosition, sunPosition, phaseName } from './astro.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function setStatus(msg) { const el = $('#status'); el.textContent = msg; el.hidden = !msg; }

export function buildSidebar(entities, unplaced, { onSelect }) {
  const list = $('#obj-list');
  const items = entities.filter(e => e.kind !== 'earth').sort((a, b) => a.distanceLy - b.distanceLy);
  const maxLog = Math.log10(Math.max(...items.map(e => e.distanceLy)) * 10);
  const minLog = -9;
  list.innerHTML = items.map(e => {
    const w = ((Math.log10(e.distanceLy) - minLog) / (maxLog - minLog) * 100).toFixed(1);
    const thumb = e.photos[0] ? `<img src="${esc(e.photos[0].src)}" alt="" loading="lazy">` : '<span class="nothumb">geen foto</span>';
    return `<li><button type="button" data-id="${esc(e.id)}">${thumb}<span class="li-t"><b>${esc(e.data.name)}</b>
      <small>${esc(e.catalogText || e.data.type)}</small><span class="bar"><i style="width:${w}%"></i></span>
      <small class="d">${esc(fmtLyShort(e.distanceLy))}</small></span></button></li>`;
  }).join('');
  list.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-id]'); if (!b) return;
    onSelect(entities.find(e => e.id === b.dataset.id));
    if (matchMedia('(max-width: 820px)').matches) document.body.classList.remove('side-open');
  });
  $('#search').addEventListener('input', (ev) => {
    const q = ev.target.value.trim().toLowerCase();
    for (const li of list.children) li.hidden = q && !li.textContent.toLowerCase().includes(q);
  });
  $('#unplaced').innerHTML = (unplaced || []).map(u => `<figure><img src="${esc(u.photo.src)}" alt="${esc(u.title)}" loading="lazy">
    <figcaption><b>${esc(u.title)}</b><br>${esc(u.photo.originalFile)} – ${esc(u.note)}</figcaption></figure>`).join('');
  if (matchMedia('(min-width: 821px)').matches) document.body.classList.add('side-open');
  $('#btn-side').onclick = () => document.body.classList.toggle('side-open');
}

export function hideInfo() { $('#info').hidden = true; }

export function showInfo(e, actions) {
  const box = $('#info'); box.hidden = false; box.scrollTop = 0;
  refreshInfo(e, actions);
}

export function refreshInfo(e, actions, liveOnly = false) {
  const box = $('#info'); if (box.hidden) return;
  if (liveOnly) { const ex = box.querySelector('[data-live=ex]'); if (ex) ex.textContent = exText(e); return; }
  const d = e.data, ph = e.photos[e.photoIndex];
  const rows = [];
  if (e.kind === 'earth') {
    rows.push(['Rol', 'Oorsprong van het assenstelsel (geocentrisch, J2000)']);
    rows.push(['Assen', '+y = hemelnoordpool · +x = RA 0h · −z = RA 6h']);
  } else {
    rows.push(['Afstand', `<b>${esc(fmtLy(e.distanceLy))}</b>`]);
    if (d.distanceRange) rows.push(['Spreiding', `${esc(fmtLyShort(d.distanceRange[0]))} – ${esc(fmtLyShort(d.distanceRange[1]))}`]);
    if (d.distanceSource) rows.push(['Bron', esc(d.distanceSource)]);
    const ra = e.now ? e.now.ra : d.ra, dec = e.now ? e.now.dec : d.dec;
    const g = eqToGal(ra, dec);
    rows.push(['RA / Dec', `${esc(fmtRA(ra))} / ${esc(fmtDec(dec))}`]);
    rows.push(['Galactisch l / b', `${fmtNum(g.l, 2)}° / ${fmtNum(g.b, 2)}°`]);
    if (d.constellation) rows.push(['Sterrenbeeld', esc(d.constellation)]);
    if (e.now) {
      const el = moonPosition(e.now.date).lon - sunPosition(e.now.date).lon;
      rows.push(['Stand', esc(`${phaseName(el)} van ${e.now.date.toLocaleString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`)]);
    }
    if (d.positionNote) rows.push(['Positie', esc(d.positionNote)]);
    if (ph) {
      const fovPhys = 2 * e.distanceLy * Math.tan(ph.fovDeg * Math.PI / 360);
      rows.push(['Beeldveld', `${fmtNum(ph.fovDeg, 2)}° breed ≈ ${esc(fmtLy(fovPhys))} op die afstand${ph.estimated ? ' <em>(geschat)</em>' : ''}`]);
      rows.push(['Oriëntatie', `bovenrand → PA ${fmtNum(e.paUp ?? ph.paUpDeg ?? 0)}°${ph.litLimbCwDeg != null ? ' (verlichte rand naar de zon gedraaid)' : ph.estimated ? ' <em>(geschat)</em>' : ' (bepaald)'}`]);
      rows.push(['Bestand', `${esc(ph.originalFile)}${ph.px ? ` · ${ph.px[0]}×${ph.px[1]} px` : ''}`]);
      if (ph.date) rows.push(['Opnamedatum', esc(new Date(ph.date + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }))]);
      if (ph.note) rows.push(['Opname', esc(ph.note)]);
      rows.push(['Weergave', `<span data-live="ex">${esc(exText(e))}</span>`]);
    }
  }
  const thumbs = e.photos.length > 1 ? `<div class="thumbs">${e.photos.map((p, i) =>
    `<button type="button" data-ph="${i}" class="${i === e.photoIndex ? 'on' : ''}" aria-label="Foto ${i + 1}"><img src="${esc(p.src)}" alt=""></button>`).join('')}</div>` : '';
  box.innerHTML = `
    <button type="button" class="x" data-act="close" aria-label="Sluiten">×</button>
    <p class="kicker">${esc(e.catalogText || d.type)}</p>
    <h2>${esc(d.name)}</h2>
    <p class="type">${esc(d.type)}</p>
    ${ph ? `<img class="hero" src="${esc(ph.src)}" alt="${esc(d.name)}">` : ''}
    ${thumbs}
    ${ph && ph.explanation ? `<div class="explain">${ph.explanation.title ? `<h3>${esc(ph.explanation.title)}</h3>` : ''}${ph.explanation.text.map(t => `<p>${esc(t)}</p>`).join('')}</div>` : ''}
    <p class="desc">${esc(d.description)}</p>
    <div class="acts">
      <button type="button" data-act="fly">Vlieg erheen</button>
      ${e.kind !== 'earth' ? '<button type="button" data-act="sky">Bekijk vanaf de aarde</button>' : ''}
    </div>
    <dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
  box.querySelector('[data-act=close]').onclick = actions.close;
  box.querySelector('[data-act=fly]').onclick = () => actions.flyTo(e);
  const sk = box.querySelector('[data-act=sky]'); if (sk) sk.onclick = () => actions.fromEarth(e);
  box.querySelectorAll('[data-ph]').forEach(b => b.onclick = () => actions.setPhoto(e, +b.dataset.ph));
}

function exText(e) {
  if (!e.panel) return '';
  return e.exaggeration > 1.05 ? `paneel visueel ×${fmtNum(e.exaggeration, e.exaggeration < 10 ? 1 : 0)} vergroot (positie ongewijzigd)` : 'ware hoekgrootte';
}

/* ---------- Galerij 'Gemaakt met DWARF 3' met slideshow-popup ---------- */
export function buildGallery(gallery) {
  const grid = $('#gallery'), box = $('#lightbox');
  const items = (gallery && gallery.items) || [];
  if (gallery && gallery.title) $('#gallery-title').textContent = gallery.title;
  if (!items.length) { grid.hidden = true; $('#gallery-title').hidden = true; return; }
  grid.innerHTML = items.map((it, i) =>
    `<button type="button" data-i="${i}" aria-label="${esc(it.caption || 'Foto ' + (i + 1))}"><img src="${esc(it.thumb || it.src)}" alt="" loading="lazy"></button>`).join('');

  const img = $('#lb-img'), cap = $('#lb-cap'), count = $('#lb-count');
  let cur = 0;
  const show = (i) => {
    cur = (i + items.length) % items.length;
    const it = items[cur];
    img.src = it.src; img.alt = it.caption || '';
    cap.textContent = it.caption || ''; count.textContent = `${cur + 1} / ${items.length}`;
    for (const k of [cur - 1, cur + 1]) { const p = new Image(); p.src = items[(k + items.length) % items.length].src; } // buren vooraf laden
  };
  const open = (i) => { show(i); if (!box.open) box.showModal(); };
  grid.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) open(+b.dataset.i); });
  $('#lb-prev').onclick = () => show(cur - 1);
  $('#lb-next').onclick = () => show(cur + 1);
  $('#lb-close').onclick = () => box.close();
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); }); // klik naast de foto sluit
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(cur - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); show(cur + 1); }
  });
  // vegen op touchscreens
  let x0 = null;
  img.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  img.addEventListener('pointerup', (e) => { if (x0 === null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 40) show(cur + (dx < 0 ? 1 : -1)); });
}
