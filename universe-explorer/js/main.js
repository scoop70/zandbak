// Universe Explorer – opstart, renderlus, camera-navigatie en generalisatie (declutter).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { radial, fmtLyShort, galToThree, nearestPhase, sunDirection } from './astro.js';
import { createSky, createEarth, createMilkyWay, createRings } from './scenery.js';
import { Entity } from './entities.js';
import { buildSidebar, buildGallery, showInfo, hideInfo, refreshInfo, setStatus } from './ui.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#view');
const labelLayer = $('#labels');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.autoClear = false;
renderer.setClearColor(0x02040a, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 1e-12, 1e9);
const sky = createSky();
const skyCam = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.zoomSpeed = 1.6; controls.minDistance = 1e-11; controls.maxDistance = 6e7;
controls.screenSpacePanning = true;

const earth = createEarth();
const mw = createMilkyWay();
const rings = createRings();
scene.add(mw.points, rings.group);

// ---------- toestand ----------
const S = {
  t: 0, tTarget: 0,            // 0 = lineair, 1 = logaritmisch
  exaggerate: true, additive: false, lines: false,
  selected: null, focus: null, mode: 'orbit', flight: null,
  entities: [], ringLabels: [],
};

let data;
try {
  data = await (await fetch('data/objects.json')).json();
} catch (e) {
  setStatus('De dataset kon niet worden geladen. Open de map via een webserver (zie README).');
  throw e;
}

const pick = (e) => select(e, true);
pick.cluster = (e) => zoomCluster(e);
for (const o of data.objects) {
  const ent = new Entity(o, scene, labelLayer, pick);
  if (o.kind === 'earth') { ent.group.add(earth.mesh); earth.mesh.userData.entity = ent; S.earth = ent; }
  S.entities.push(ent);
}
for (const r of rings.rings) {
  const el = document.createElement('div'); el.className = 'ring-lbl'; el.textContent = fmtLyShort(r.d);
  labelLayer.appendChild(el); S.ringLabels.push({ r, el });
}

buildSidebar(S.entities, data.unplaced, { onSelect: pick });
buildGallery(data.gallery);

// ---------- camera-hulpmiddelen ----------
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const ease = (x) => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

function invRadial(r, t) { // numerieke inverse van radial() voor gemengde schaal
  if (t <= 0) return r;
  let lo = 0, hi = Math.max(r, 1) * 1e9;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; radial(m, t) < r ? lo = m : hi = m; }
  return (lo + hi) / 2;
}

function viewFor(ent) {
  const vfov = camera.fov * Math.PI / 180;
  if (ent.kind === 'earth') {
    const R = earth.realRadius(S.t);
    const dir = camera.position.clone().sub(controls.target).normalize();
    if (!isFinite(dir.x) || dir.lengthSq() < .5) dir.set(.4, .35, .85).normalize();
    return { target: V(), dist: R * 4.2, dir };
  }
  if (!ent.panel) {
    return { target: ent.pos.clone(), dist: Math.max(ent.r * 0.12, 1e-9), dir: ent.unit.clone().negate().applyAxisAngle(V(0, 1, 0), 0.5).normalize() };
  }
  const w = 2 * ent.r * Math.tan(ent.fov / 2), h = w / ent.aspect;
  const fit = Math.max(h, w / camera.aspect) * 1.18;
  return { target: ent.pos.clone(), dist: fit / (2 * Math.tan(vfov / 2)), dir: ent.unit.clone().negate() };
}

function flyTo(dest, ent = null, duration) {
  const p0 = controls.target.clone();
  const off = camera.position.clone().sub(p0);
  const d0 = Math.max(off.length(), 1e-12), dir0 = off.normalize();
  const sep = dest.target.distanceTo(p0);
  const peak = Math.max(d0, dest.dist, sep * 0.9);
  const bump = Math.max(0, Math.log(peak) - (Math.log(d0) + Math.log(dest.dist)) / 2);
  const decades = Math.abs(Math.log10(d0 / dest.dist)) + bump / 2.3;
  S.flight = { p0, d0, dir0, dest, ent, bump, start: performance.now(), dur: duration ?? Math.min(4200, 1300 + decades * 260) };
  controls.enabled = false;
}

function stepFlight(now) {
  const f = S.flight; if (!f) return;
  const s = Math.min(1, (now - f.start) / f.dur), e = ease(s);
  const p1 = f.ent ? viewFor(f.ent).target : f.dest.target;
  const lnd = Math.log(f.d0) + (Math.log(f.dest.dist) - Math.log(f.d0)) * e + f.bump * 4 * e * (1 - e);
  const m = f.bump > 0.2 ? smooth(0.18, 0.82, e) : e;
  const tgt = f.p0.clone().lerp(p1, m);
  const q = new THREE.Quaternion().setFromUnitVectors(f.dir0, f.dest.dir.clone().normalize());
  const dir = f.dir0.clone().applyQuaternion(new THREE.Quaternion().slerp(q, e));
  controls.target.copy(tgt);
  camera.position.copy(tgt).addScaledVector(dir, Math.exp(lnd));
  camera.lookAt(tgt);
  if (s >= 1) { S.flight = null; controls.enabled = true; controls.update(); }
}

function select(ent, fly) {
  if (S.mode === 'sky' && fly && ent) { pointSkyAt(ent); setSelected(ent); return; }
  setSelected(ent);
  if (ent && fly) { S.focus = ent; flyTo(viewFor(ent), ent); }
}
function setSelected(ent) {
  if (S.selected) S.selected.label.classList.remove('sel');
  S.selected = ent;
  for (const e of S.entities) {
    e.line.visible = S.lines || e === ent;
    if (e.frameMat) { e.frameMat.color.set(e === ent ? 0xf2c46d : 0x9fb7d4); e.frameMat.opacity = e === ent ? 0.95 : 0.45; }
  }
  if (ent) { ent.label.classList.add('sel'); showInfo(ent, actions); history.replaceState(null, '', '#' + ent.id); }
  else { hideInfo(); history.replaceState(null, '', location.pathname + location.search); }
}

function overview() {
  exitSky();
  S.focus = S.earth;
  // schuin boven het galactische vlak: Melkwegschijf, centrum en nabije nevels in één beeld
  const dist = S.t > 0.5 ? 9000 : 70000;
  flyTo({ target: S.t > 0.5 ? V() : galToThree(9000, 0, 0), dist, dir: galToThree(-0.45, -0.35, 0.82).normalize() }, null);
}

// ---------- planetariummodus: vrij rondkijken vanaf de aarde ----------
function enterSky(dirOverride) {
  if (S.mode !== 'sky') {
    S.mode = 'sky'; document.body.classList.add('sky');
    controls.enableZoom = false; controls.enablePan = false; controls.rotateSpeed = -0.35;
    controls.minDistance = 0; controls.maxDistance = Infinity;
  }
  const dir = dirOverride || camera.getWorldDirection(V());
  S.flight = null; controls.enabled = true;
  camera.position.set(0, 0, 0);
  controls.target.copy(dir).multiplyScalar(1e-9);
  camera.lookAt(controls.target); controls.update();
}
function exitSky() {
  if (S.mode !== 'sky') return;
  S.mode = 'orbit'; document.body.classList.remove('sky');
  controls.enableZoom = true; controls.enablePan = true; controls.rotateSpeed = 1;
  controls.minDistance = 1e-11; controls.maxDistance = 6e7;
  camera.fov = 50; camera.updateProjectionMatrix();
}
function pointSkyAt(ent) {
  camera.fov = Math.min(60, Math.max(4, (ent.fov || 0.02) / Math.PI * 180 * 3)); camera.updateProjectionMatrix();
  enterSky(ent.unit.clone());
}
// ---------- '+N' aanklikken: inzoomen tot het cluster uiteenvalt (zoals MarkerCluster in webkaarten) ----------
const SEP = 0.22; // gewenste onderlinge afstand als fractie van de beeldhoek (paneel ≈ 0,13 + marge)
function zoomCluster(owner) {
  const group = [owner, ...(owner.members || [])];
  if (group.length < 2) return;
  if (S.mode === 'sky') {
    // hoekafstanden aan de hemel; FOV zo kiezen dat de kleinste afstand ≥ SEP · FOV wordt
    let minSep = Infinity; const c = V();
    for (const e of group) c.add(e.unit);
    for (const m of owner.members) minSep = Math.min(minSep, owner.unit.angleTo(m.unit));
    const fov = Math.min(camera.fov * 0.8, Math.max(0.5, minSep * 180 / Math.PI / SEP));
    S.skyAnim = { f0: camera.fov, f1: fov, d0: camera.getWorldDirection(V()), d1: c.normalize(), start: performance.now(), dur: 900 };
    return;
  }
  // 3D: kijkrichting dwars op de lijn tussen de objecten, afstand zodat ze uit elkaar vallen
  const c = V(); for (const e of group) c.add(e.pos); c.multiplyScalar(1 / group.length);
  let dir = camera.position.clone().sub(c).normalize();
  let far = owner.members.reduce((a, m) => m.pos.distanceTo(owner.pos) > a.pos.distanceTo(owner.pos) ? m : a, owner.members[0]);
  const axis = far.pos.clone().sub(owner.pos);
  const len = axis.length() || 1e-9; axis.divideScalar(len);
  if (Math.abs(dir.dot(axis)) > 0.8) { // bijna in de kijklijn: draai naar een zijaanzicht
    const side = V().crossVectors(axis, V(0, 1, 0)); if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    dir = dir.addScaledVector(axis, -dir.dot(axis)).add(side.normalize().multiplyScalar(0.5)).normalize();
  }
  // stapsgewijs (zoals MarkerCluster): eerst het verst verwijderde lid losmaken, volgende klik het volgende
  let sepPerp = 0, near = owner.members[0];
  for (const m of owner.members) { const v = m.pos.clone().sub(owner.pos), q = v.addScaledVector(dir, -v.dot(dir)).length(); if (q > sepPerp) { sepPerp = q; near = m; } }
  const vfov = camera.fov * Math.PI / 180;
  const cur = camera.position.distanceTo(c);
  const R = Math.max(...group.map(e => e.pos.distanceTo(c)));
  const fit = R * 1.3 / Math.tan(vfov / 2 * Math.min(1, camera.aspect)); // hele groep in beeld
  const dist = Math.max(1e-11, Math.min(sepPerp / (2 * Math.tan(vfov / 2) * SEP), Math.max(cur * 0.8, fit)));
  if (dist < fit) c.copy(owner.pos).add(near.pos).multiplyScalar(0.5); // groep past niet: eerst de dichtste twee scheiden
  S.focus = owner;
  flyTo({ target: c, dist, dir }, null, 1400);
}
function stepSkyAnim(now) {
  const a = S.skyAnim; if (!a) return;
  const s = Math.min(1, (now - a.start) / a.dur), e = ease(s);
  camera.fov = Math.exp(Math.log(a.f0) + (Math.log(a.f1) - Math.log(a.f0)) * e); camera.updateProjectionMatrix();
  const d = a.d0.clone().lerp(a.d1, e).normalize();
  controls.target.copy(d).multiplyScalar(1e-9); camera.lookAt(controls.target);
  if (s >= 1) { S.skyAnim = null; controls.update(); }
}
function skyZoom(f) { camera.fov = Math.min(100, Math.max(0.5, camera.fov * f)); camera.updateProjectionMatrix(); }
canvas.addEventListener('wheel', (e) => { if (S.mode === 'sky') { e.preventDefault(); skyZoom(e.deltaY > 0 ? 1.1 : 0.9); } }, { passive: false });

// ---------- maanfase: zon en maan volgen de gekozen maanfoto ----------
function applyMoonPhase(moon) {
  const ph = moon.photos[moon.photoIndex];
  const date = nearestPhase(new Date(), ph.elongationDeg ?? 180);
  for (const e of S.entities) {
    if (e.kind !== 'moon' && e.kind !== 'sun') continue;
    e.setEpoch(date);
    const d = document.querySelector(`#obj-list button[data-id="${e.id}"] .d`);
    if (d) d.textContent = fmtLyShort(e.distanceLy);
  }
  sunDirection(date, earth.mesh.material.uniforms.uSun.value);
  if (S.selected === moon && S.mode !== 'sky') flyTo(viewFor(moon), moon, 1600);
  else if (S.selected === moon && S.mode === 'sky') pointSkyAt(moon);
}
function switchPhoto(e, i) {
  e.setPhoto(i); e.setBlend(S.additive);
  if (e.kind === 'moon') applyMoonPhase(e);
  setTimeout(() => refreshInfo(e, actions), 300);
}

// ---------- acties voor UI ----------
const actions = {
  flyTo: (e) => select(e, true),
  fromEarth: (e) => { pointSkyAt(e); },
  nextPhoto: (e) => switchPhoto(e, (e.photoIndex + 1) % e.photos.length),
  setPhoto: (e, i) => switchPhoto(e, i),
  close: () => setSelected(null),
};

$('#btn-reset').onclick = () => { setSelected(null); overview(); };
$('#btn-earth').onclick = () => { exitSky(); select(S.earth, true); };
$('#btn-sky').onclick = () => { S.mode === 'sky' ? overview() : (camera.fov = 60, camera.updateProjectionMatrix(), enterSky()); };
$('#btn-zoom-in').onclick = () => skyZoom(0.7);
$('#btn-zoom-out').onclick = () => skyZoom(1.4);
for (const b of document.querySelectorAll('[name=scale]')) b.onchange = () => setScale(b.value === 'log' ? 1 : 0);
const bindToggle = (id, fn) => { const el = $(id); el.onchange = () => fn(el.checked); fn(el.checked); };
bindToggle('#tg-mw', (v) => { mw.points.visible = v; });
bindToggle('#tg-rings', (v) => { rings.group.visible = v; S.showRings = v; });
bindToggle('#tg-lines', (v) => { S.lines = v; for (const e of S.entities) e.line.visible = v || e === S.selected; });
bindToggle('#tg-ex', (v) => { S.exaggerate = v; });
bindToggle('#tg-add', (v) => { S.additive = v; S.entities.forEach(e => e.setBlend(v)); });
bindToggle('#tg-labels', (v) => { labelLayer.classList.toggle('off', !v); });

function setScale(t) { S.tTarget = t; S.tFrom = S.t; S.tStart = performance.now(); document.body.dataset.scale = t ? 'log' : 'lin'; }

window.addEventListener('keydown', (e) => {
  if (e.target.matches('input') || document.querySelector('#lightbox[open]')) return;
  if (e.key === 'Escape') setSelected(null);
  if (e.key === 'r' || e.key === 'R') $('#btn-reset').click();
});

// klikken op panelen / aarde
const ray = new THREE.Raycaster(); let down = null;
canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const objs = S.entities.flatMap(x => x.panel && x.panel.visible ? [x.meshF, x.meshB] : []).concat(earth.mesh.visible ? [earth.mesh] : []);
  const hit = ray.intersectObjects(objs, false)[0];
  if (hit) select(hit.object.userData.entity, true);
});

// ---------- formaat ----------
let W = 1, H = 1;
function resize() {
  W = canvas.clientWidth; H = canvas.clientHeight;
  renderer.setSize(W, H, false);
  camera.aspect = skyCam.aspect = W / H; camera.updateProjectionMatrix();
  const px = renderer.getPixelRatio();
  sky.material.uniforms.uPx.value = px; mw.material.uniforms.uPx.value = px;
}
new ResizeObserver(resize).observe(canvas); resize();

// ---------- generalisatie: panelen ↔ punten ↔ clusters (zoals labelconflicten in GIS) ----------
const vtmp = V();
function overlap(a, b) {
  const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (ix <= 0 || iy <= 0) return 0;
  const area = (r) => Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
  return ix * iy / Math.min(area(a), area(b));
}
function project(p) {
  vtmp.copy(p).applyMatrix4(camera.matrixWorldInverse);
  if (vtmp.z > -camera.near * 1.0001) return null;
  vtmp.copy(p).project(camera);
  return { x: (vtmp.x + 1) / 2 * W, y: (1 - vtmp.y) / 2 * H };
}
function placeLabel(e, x, y, mode) {
  const el = e.label;
  el.style.display = '';
  el.dataset.mode = mode;
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${Math.min(y, H - 30).toFixed(1)}px, 0)`;
  const cl = el.querySelector('.cl');
  cl.textContent = e.cluster ? `+${e.cluster}` : '';
}
function declutter() {
  const accepted = [];
  const focal = H / 2 / Math.tan(camera.fov * Math.PI / 360);
  const list = S.entities.slice().sort((a, b) => prio(a) - prio(b));
  for (const e of list) { e.cluster = 0; e.members = []; }
  for (const e of list) {
    const c = project(e.pos);
    if (e.panel) e.panel.visible = false;
    if (!c || c.x < -W || c.x > 2 * W || c.y < -H || c.y > 2 * H) { e.label.style.display = 'none'; continue; }
    const sel = e === S.selected;
    if (e.kind === 'earth') {
      if (S.mode === 'sky') { earth.mesh.visible = false; e.label.style.display = 'none'; continue; }
      earth.mesh.visible = true;
      const rpx = Math.max(7, earth.mesh.scale.x / camera.position.distanceTo(e.pos) * focal);
      accepted.push({ x0: c.x - rpx, y0: c.y - rpx, x1: c.x + rpx, y1: c.y + rpx, owner: e });
      placeLabel(e, c.x, c.y + rpx + 4, 'below');
      continue;
    }
    if (e.panel) {
      const r = e.screenRect(camera, W, H);
      if (r && (sel || accepted.every(a => overlap(r, a) < 0.12))) {
        e.panel.visible = true; accepted.push({ ...r, owner: e });
        const lw = (e.labelW ||= e.label.offsetWidth || 120), cx = (r.x0 + r.x1) / 2, ly = Math.min(r.y1 + 4, H - 30);
        const lr = { x0: cx - lw / 2, y0: ly, x1: cx + lw / 2, y1: ly + 34 };
        const free = sel || accepted.every(a => a.owner === e || overlap(lr, a) < 0.05);
        e.label.classList.toggle('notext', !free);
        if (free) accepted.push({ ...lr, owner: e, isLabel: true });
        placeLabel(e, cx, r.y1 + 4, 'below');
        continue;
      }
    }
    const dot = { x0: c.x - 8, y0: c.y - 8, x1: c.x + 8, y1: c.y + 8 };
    const hitBy = accepted.find(a => overlap(dot, a) > 0.25);
    if (hitBy && !sel) { hitBy.owner.cluster++; hitBy.owner.members.push(e); e.label.style.display = 'none'; continue; }
    const lr = { x0: c.x + 8, y0: c.y - 17, x1: c.x + 8 + (e.labelW ||= e.label.offsetWidth || 120), y1: c.y + 17 };
    const free = sel || accepted.every(a => overlap(lr, a) < 0.05);
    e.label.classList.toggle('notext', !free);
    accepted.push(free ? { ...dot, x1: lr.x1, y0: lr.y0, y1: lr.y1, owner: e } : { ...dot, owner: e });
    placeLabel(e, c.x, c.y, 'dot');
  }
  for (const a of accepted) { const cl = a.owner.label.querySelector('.cl'); cl.textContent = a.owner.cluster ? `+${a.owner.cluster}` : ''; }
}
function prio(e) {
  if (e === S.selected) return -2;
  if (e.kind === 'earth') return -1;
  const d = camera.position.distanceTo(e.pos) || 1e-12;
  return -(e.panel ? 2 * e.r * Math.tan(e.fov / 2) : e.r * 0.01) / d;
}

function updateRings() {
  const D = camera.position.length() || 1e-12;
  for (const { r, el } of S.ringLabels) {
    const rr = radial(r.d, S.t), k = rr / D;
    const vis = S.showRings && k > 0.04 && k < 8;
    r.mat.opacity = vis ? 0.28 * Math.min(1, Math.min(k / 0.12, 8 / k / 2)) : 0;
    r.line.visible = vis;
    const c = vis && project(vtmp.copy(r.labelAnchor).multiplyScalar(rr).clone());
    if (!c || c.x < 0 || c.y < 0 || c.x > W || c.y > H) { el.style.display = 'none'; continue; }
    el.style.display = ''; el.style.transform = `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0)`;
  }
}

// ---------- HUD: afstand en schaalbalk ----------
const hudDist = $('#hud-dist'), hudBar = $('#hud-bar'), hudBarTxt = $('#hud-bar-txt'), hudScale = $('#hud-scale');
function updateHud() {
  const D = camera.position.length();
  const lin = invRadial(D, S.t);
  hudDist.textContent = S.mode === 'sky' ? `Op aarde · beeldhoek ${camera.fov.toFixed(1)}°` : `Camera ${S.t > 0.01 ? '≈ ' : ''}${fmtLyShort(lin)} van de aarde`;
  if (S.t > 0.01 || S.mode === 'sky') { hudScale.classList.add('na'); hudBarTxt.textContent = S.mode === 'sky' ? 'hoekweergave' : 'logaritmisch – geen lineaire schaalbalk'; return; }
  hudScale.classList.remove('na');
  const dist = camera.position.distanceTo(controls.target);
  const perPx = 2 * dist * Math.tan(camera.fov * Math.PI / 360) / H;
  const raw = perPx * 120, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const nice = [5, 2, 1].map(m => m * p).find(v => v <= raw) || p;
  hudBar.style.width = `${(nice / perPx).toFixed(0)}px`;
  hudBarTxt.textContent = fmtLyShort(nice);
}

// ---------- renderlus ----------
let lastFocusPos = null;
function frame(now) {
  // schaalmenging lineair ↔ log (vloeiend; posities blijven richting-exact)
  if (S.t !== S.tTarget) {
    const k = Math.min(1, (now - S.tStart) / 1400);
    const tOld = S.t;
    S.t = S.tFrom + (S.tTarget - S.tFrom) * ease(k);
    if (S.mode !== 'sky' && !S.flight) {
      const f = S.focus || S.earth;
      if (f.kind === 'earth') {
        const off = camera.position.clone().sub(controls.target);
        const D = camera.position.length(), Dn = radial(invRadial(D, tOld), S.t);
        controls.target.multiplyScalar(D ? Dn / D : 1); camera.position.copy(controls.target).add(off.multiplyScalar(D ? Dn / D : 1));
      } else {
        const ro = radial(f.distanceLy, tOld), rn = radial(f.distanceLy, S.t), k2 = rn / ro;
        const off = camera.position.clone().sub(controls.target).multiplyScalar(k2);
        controls.target.copy(f.unit).multiplyScalar(rn); camera.position.copy(controls.target).add(off);
      }
    }
  }
  stepFlight(now); stepSkyAnim(now);
  if (!S.flight && !S.skyAnim) controls.update();

  mw.material.uniforms.uT.value = S.t;
  rings.update(S.t);
  for (const e of S.entities) e.update(S.t, camera, S.exaggerate);
  // aarde: ware straal, met minimale symboolgrootte
  const dE = camera.position.length();
  earth.mesh.scale.setScalar(Math.max(earth.realRadius(S.t), dE * 0.012));

  // dynamische clipping voor 19 ordes van grootte
  const dt = camera.position.distanceTo(controls.target);
  camera.near = Math.max(1e-13, Math.min(dt, dE || dt) * 2e-4);
  camera.far = Math.max(1e8, dE * 10);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  declutter(); updateRings(); updateHud();
  if (S.selected && now % 500 < 17) refreshInfo(S.selected, actions, true);

  skyCam.quaternion.copy(camera.quaternion); skyCam.fov = camera.fov; skyCam.updateProjectionMatrix();
  renderer.clear();
  renderer.render(sky.scene, skyCam);
  renderer.clearDepth();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// startpositie: vanaf de aarde uitzoomen naar het overzicht
camera.position.set(0, 0, earth.realRadius(0) * 6); controls.target.set(0, 0, 0); controls.update();
S.focus = S.earth;
setScale(0); S.t = 0;
requestAnimationFrame(frame);
document.body.classList.add('ready');
setTimeout(() => {
  const h = location.hash.slice(1), ent = S.entities.find(e => e.id === h);
  ent ? select(ent, true) : overview();
}, 400);
window.addEventListener('hashchange', () => { const ent = S.entities.find(e => e.id === location.hash.slice(1)); if (ent && ent !== S.selected) select(ent, true); });
