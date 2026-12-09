// Objecten uit de dataset → 3D-entiteiten (fotopaneel, symbool, label, zichtlijn).
import * as THREE from 'three';
import { DEG, radecToUnit, radial, moonPosition, sunPosition, fmtLyShort, SCENE_EPOCH } from './astro.js';

const loader = new THREE.TextureLoader();
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
export const MIN_ANGLE = 0.11; // minimale paneelbreedte als fractie van camera-afstand (≈6°)

export class Entity {
  constructor(data, scene, labelLayer, onPick) {
    this.data = data;
    this.id = data.id;
    this.kind = data.kind;
    this.photoIndex = 0;
    this.group = new THREE.Group();
    this.group.userData.entity = this;
    scene.add(this.group);
    this.pos = new THREE.Vector3();
    this.rect = null; this.state = 'hidden'; this.cluster = 0; this.exaggeration = 1;

    if (data.kind === 'moon' || data.kind === 'sun') {
      // zon en maan voor hetzelfde moment: de volle maan die bij de maanfoto past
      const m = data.kind === 'moon' ? moonPosition(SCENE_EPOCH) : sunPosition(SCENE_EPOCH);
      this.unit = radecToUnit(m.ra, m.dec); this.distanceLy = m.ly; this.now = m;
    } else if (data.kind === 'earth') {
      this.unit = new THREE.Vector3(); this.distanceLy = 0;
    } else {
      this.unit = radecToUnit(data.ra, data.dec); this.distanceLy = data.distanceLy;
    }

    // Label + punt-symbool
    const el = document.createElement('button');
    el.className = `lbl lbl-${data.kind}`;
    el.type = 'button';
    el.innerHTML = '<span class="dot"></span><span class="txt"><span class="nm"></span><span class="ds"></span></span><span class="cl"></span>';
    const cat = (data.catalog && data.catalog[0]) || '';
    el.querySelector('.nm').textContent = cat && cat !== data.name ? `${cat} · ${data.name}` : data.name;
    el.querySelector('.ds').textContent = data.kind === 'earth' ? 'referentiepunt' : fmtLyShort(this.distanceLy);
    el.addEventListener('click', (e) => { e.stopPropagation(); onPick(this); });
    labelLayer.appendChild(el);
    this.label = el;
    this.labelW = 0;

    // Zichtlijn aarde → object (vervaagt richting aarde)
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array([0.1, 0.15, 0.2, 0.55, 0.8, 1]), 3));
    this.line = new THREE.Line(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.line.frustumCulled = false; this.line.visible = false;
    if (data.kind !== 'earth') scene.add(this.line);

    this.photos = data.photos || [];
    if (this.photos.length) this.buildPanel();
  }

  buildPanel() {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.front = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.FrontSide, toneMapped: false });
    this.back = new THREE.MeshBasicMaterial({ color: 0x3a3a46, side: THREE.BackSide, toneMapped: false });
    this.panel = new THREE.Group();
    this.meshF = new THREE.Mesh(geo, this.front); this.meshB = new THREE.Mesh(geo, this.back);
    this.meshF.userData.entity = this; this.meshB.userData.entity = this;
    const fg = new THREE.BufferGeometry().setFromPoints([[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5],[-.5,-.5]].map(([x,y]) => new THREE.Vector3(x, y, 0)));
    this.frameMat = new THREE.LineBasicMaterial({ color: 0x9fb7d4, transparent: true, opacity: 0.45 });
    this.frame = new THREE.Line(fg, this.frameMat);
    this.panel.add(this.meshF, this.meshB, this.frame);
    this.panel.visible = false;
    this.group.add(this.panel);
    this.setPhoto(0);
  }

  setPhoto(i) {
    this.photoIndex = i;
    const ph = this.photos[i];
    this.fov = ph.fovDeg * DEG;
    this.aspect = 1;
    this.panel.rotation.set(0, 0, (ph.paUpDeg || 0) * DEG);
    const tex = loader.load(ph.src, (t) => {
      this.aspect = t.image.width / t.image.height; // oorspronkelijke beeldverhouding, geen crop
      ph.px = [t.image.width, t.image.height];
      this.front.needsUpdate = true;
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    for (const m of [this.front, this.back]) { if (m.map) m.map.dispose(); m.map = tex; m.needsUpdate = true; }
  }

  setBlend(additive) {
    if (!this.front) return;
    this.front.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.front.transparent = additive; this.front.depthWrite = !additive;
    this.front.needsUpdate = true; this.frame.visible = !additive; this.meshB.visible = !additive;
  }

  /** Positie en (visuele) grootte voor schaalmenging t. Wijzigt nooit de ware afstand. */
  update(t, camera, exaggerate) {
    const r = radial(this.distanceLy, t);
    this.r = r;
    this.pos.copy(this.unit).multiplyScalar(r);
    this.group.position.copy(this.pos);
    if (this.kind !== 'earth' && r > 0) { this.group.up.set(0, 1, 0); this.group.lookAt(0, 0, 0); }
    // zichtlijn
    const a = this.line.geometry.attributes.position;
    a.setXYZ(0, 0, 0, 0); a.setXYZ(1, this.pos.x, this.pos.y, this.pos.z); a.needsUpdate = true;
    if (!this.panel) return;
    const physW = 2 * r * Math.tan(this.fov / 2); // ware hoekgrootte vanaf de aarde, in beide schalen
    const camD = camera.position.distanceTo(this.pos);
    const w = Math.max(physW, exaggerate ? camD * MIN_ANGLE : 0);
    this.exaggeration = w / physW;
    this.panel.scale.set(w, w / this.aspect, 1);
  }

  /** Schermrechthoek van het paneel (px) of null als het achter de camera ligt. */
  screenRect(camera, W, H) {
    this.panel.updateWorldMatrix(true, false);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [cx, cy] of [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]) {
      tmp.set(cx, cy, 0).applyMatrix4(this.panel.matrixWorld);
      tmp2.copy(tmp).applyMatrix4(camera.matrixWorldInverse);
      if (tmp2.z > -camera.near) return null;
      tmp.project(camera);
      const sx = (tmp.x + 1) / 2 * W, sy = (1 - tmp.y) / 2 * H;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    return { x0, y0, x1, y1 };
  }

  get catalogText() { return (this.data.catalog || []).join(' · '); }
}
