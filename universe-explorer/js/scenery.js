// Context-lagen: achtergrondsterren, aarde, Melkwegschijf (schematisch), afstandsringen.
import * as THREE from 'three';
import { galToThree, radial, LOG_K, LOG_D0, sunDirection } from './astro.js';

const LN10 = Math.log(10);

/* Achtergrondhemel op 'oneindig': eigen scène, alleen camerarotatie. Concentratie langs het
 * echte galactische vlak, zodat de Melkwegband op de juiste plek aan de hemel staat. */
export function createSky() {
  const scene = new THREE.Scene();
  const n = 9000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
  const v = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const band = i < n * 0.45;
    const l = Math.random() * Math.PI * 2;
    const b = band ? gauss() * 0.12 : Math.asin(Math.random() * 2 - 1);
    galToThree(Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b), v).multiplyScalar(100);
    pos.set([v.x, v.y, v.z], i * 3);
    const t = Math.random();
    c.setHSL(t < 0.2 ? 0.08 : t < 0.35 ? 0.6 : 0.12, t < 0.35 ? 0.5 : 0.08, 0.75 + Math.random() * 0.25);
    const mag = Math.pow(Math.random(), 4);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = 0.6 + mag * 2.6;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: 1 }, uAlpha: { value: 0.75 } },
    vertexShader: `attribute float size; varying vec3 vC; uniform float uPx;
      void main(){ vC=color; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_PointSize=size*uPx; }`,
    fragmentShader: `varying vec3 vC; uniform float uAlpha;
      void main(){ float d=length(gl_PointCoord-.5); float a=smoothstep(.5,.0,d); gl_FragColor=vec4(vC, a*uAlpha); }`,
    vertexColors: true, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  scene.add(new THREE.Points(g, m));
  return { scene, material: m };
}

function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

/* Aarde: werkelijke straal, met een minimale schermgrootte als 'symbool' (zoals puntsymbolen in GIS). */
export function createEarth() {
  const R_LY = 6371 / 9.4607e12;
  const sun = sunDirection();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sun } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vN; varying vec3 vW; varying vec3 vV;
      void main(){ vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
        vV=normalize(cameraPosition-w.xyz); gl_Position=projectionMatrix*viewMatrix*w;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
      uniform vec3 uSun; varying vec3 vN; varying vec3 vW; varying vec3 vV;
      float h(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
      float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        #include <logdepthbuf_fragment>
        vec3 n=normalize(vN); float l=dot(n,normalize(uSun));
        float land=n3(n*3.1)*.6+n3(n*7.)*.3+n3(n*17.)*.1; float ice=smoothstep(.82,.9,abs(n.y));
        vec3 sea=vec3(.05,.2,.45), gr=vec3(.18,.34,.16); float cloud=n3(n*9.+3.)*n3(n*4.);
        vec3 base=mix(sea, gr, smoothstep(.52,.56,land)); base=mix(base, vec3(.9), max(ice, smoothstep(.35,.55,cloud)*.6));
        float day=smoothstep(-.15,.25,l); vec3 col=base*(.08+.95*day);
        float rim=pow(1.-max(dot(n,normalize(vV)),0.),3.); col+=vec3(.35,.6,1.)*rim*(.25+.75*day);
        gl_FragColor=vec4(col,1.);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
  return { mesh, realRadius: (t) => R_LY * (1 + (LOG_K / (LOG_D0 * LN10) - 1) * t) };
}

/* Melkweg: schematische balkspiraal, geplaatst met echte GC-afstand en IAU-oriëntatie.
 * Elke deeltje bewaart richting + afstand vanaf de aarde; de shader past de radiale schaal toe. */
export function createMilkyWay(R0 = 26670) {
  const n = 60000, dir = new Float32Array(n * 3), dist = new Float32Array(n), col = new Float32Array(n * 3);
  const p = new THREE.Vector3(), c = new THREE.Color();
  const arms = 4, pitch = 12.5 * Math.PI / 180;
  for (let i = 0; i < n; i++) {
    let x, y, z, k = Math.random();
    if (k < 0.18) { // balk + bulge
      const a = gauss() * 9000, b = gauss() * 3200; const ang = 27 * Math.PI / 180;
      x = a * Math.cos(ang) - b * Math.sin(ang); y = a * Math.sin(ang) + b * Math.cos(ang); z = gauss() * 1800;
      c.setRGB(1.0, 0.82, 0.6);
    } else {
      const r = 5000 + Math.pow(Math.random(), 0.8) * 47000;
      const arm = Math.floor(Math.random() * arms);
      const phi = arm * Math.PI * 2 / arms + Math.log(r / 5000) / Math.tan(pitch) + gauss() * (k < 0.75 ? 0.18 : 0.9);
      x = r * Math.cos(phi); y = r * Math.sin(phi); z = gauss() * (300 + r * 0.008);
      const young = k < 0.75 && Math.random() < 0.5;
      young ? c.setRGB(0.6, 0.75, 1.0) : c.setRGB(0.95, 0.88, 0.8);
      if (k < 0.75 && Math.random() < 0.06) c.setRGB(1.0, 0.45, 0.55); // H-II gebieden
    }
    // galactisch, zon in de oorsprong: GC op +x
    galToThree(x + R0, y, z, p);
    const d = p.length(); p.divideScalar(d || 1);
    dir.set([p.x, p.y, p.z], i * 3); dist[i] = d; col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('dist', new THREE.BufferAttribute(dist, 1));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e12);
  const m = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uK: { value: LOG_K }, uD0: { value: LOG_D0 }, uPx: { value: 1 }, uAlpha: { value: 1.0 } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float dist; uniform float uT, uK, uD0, uPx; varying vec3 vC; varying float vF;
      void main(){ float r=mix(dist, uK*log(1.+dist/uD0)/2.302585, uT);
        vec4 mv=modelViewMatrix*vec4(position*r,1.); gl_Position=projectionMatrix*mv;
        float s=uPx*1800.*mix(1., .06, uT)/max(-mv.z,1e-6); gl_PointSize=clamp(s,1.,3.*uPx);
        vF=clamp(s/uPx,.7,1.); vC=color;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
      uniform float uAlpha; varying vec3 vC; varying float vF;
      void main(){
        #include <logdepthbuf_fragment>
        float d=length(gl_PointCoord-.5); gl_FragColor=vec4(vC, smoothstep(.5,0.,d)*uAlpha*vF); }`,
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = -1;
  return { points: pts, material: m };
}

/* Afstandsringen in het galactische vlak rond de aarde: de 'schaalbalk' van de 3D-kaart. */
export const RING_DISTANCES = [1e-8, 1e-6, 1.5813e-5, 1.5813e-3, 1, 10, 100, 1000, 10000, 100000, 1e6, 1e7];
export function createRings() {
  const pts = [];
  for (let i = 0; i <= 256; i++) { const a = i / 256 * Math.PI * 2; pts.push(galToThree(Math.cos(a), Math.sin(a), 0)); }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const group = new THREE.Group();
  const rings = RING_DISTANCES.map(d => {
    const mat = new THREE.LineBasicMaterial({ color: 0x7fa6c9, transparent: true, opacity: 0.22, depthWrite: false });
    const line = new THREE.Line(geo, mat); line.frustumCulled = false; group.add(line);
    return { d, line, mat, labelAnchor: galToThree(Math.cos(-0.6), Math.sin(-0.6), 0) };
  });
  return { group, rings, update(t) { for (const r of rings) r.line.scale.setScalar(radial(r.d, t)); } };
}
