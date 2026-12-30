import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { ROOMS, workstationsFor } from './rooms.js';

export { ROOMS, workstationsFor };

export const MAX_STATIONS = 60;
const BAY_CAPACITY = 24;
const CLASS_CAPACITY = 24;
const WALL_H = 1.5;
const WALL_T = 0.14;

/* ---------- small geometry helpers ---------- */

function xf(x, y, z, rx = 0, ry = 0, rz = 0) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );
}

/** Non-indexed, position + normal only, so anything can be merged with anything. */
function plain(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.deleteAttribute('uv');
  return g;
}

/** Collects solids (and their drafting edges) and merges them into one mesh. */
class Solids {
  constructor() {
    this.geos = [];
    this.edgeGeos = [];
  }
  add(geo, m, edges = true) {
    const g = plain(geo);
    if (m) g.applyMatrix4(m);
    this.geos.push(g);
    if (edges) {
      const e = new THREE.EdgesGeometry(geo, 28);
      if (m) e.applyMatrix4(m);
      this.edgeGeos.push(e);
    }
    return this;
  }
  /** Box sitting on height y. */
  box(w, h, d, x, y, z, ry = 0, edges = true) {
    return this.add(new THREE.BoxGeometry(w, h, d), xf(x, y + h / 2, z, 0, ry, 0), edges);
  }
  /** Upright cylinder sitting on height y. */
  cyl(r, h, x, y, z, seg = 24, edges = true) {
    return this.add(new THREE.CylinderGeometry(r, r, h, seg), xf(x, y + h / 2, z), edges);
  }
  get empty() {
    return this.geos.length === 0;
  }
  mesh(material, shadows = true) {
    const mesh = new THREE.Mesh(mergeGeometries(this.geos), material);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    return mesh;
  }
  lines(material) {
    return new THREE.LineSegments(mergeGeometries(this.edgeGeos), material);
  }
}

/** Collects loose line segments. */
class Lines {
  constructor() {
    this.p = [];
  }
  seg(a, b) {
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    return this;
  }
  path(pts, closed = false) {
    for (let i = 0; i < pts.length - 1; i++) this.seg(pts[i], pts[i + 1]);
    if (closed) this.seg(pts[pts.length - 1], pts[0]);
    return this;
  }
  edges(geo, m, threshold = 25) {
    const e = new THREE.EdgesGeometry(geo, threshold);
    if (m) e.applyMatrix4(m);
    const a = e.attributes.position.array;
    for (let i = 0; i < a.length; i++) this.p.push(a[i]);
    e.dispose();
    return this;
  }
  box(w, h, d, x, y, z, ry = 0) {
    return this.edges(new THREE.BoxGeometry(w, h, d), xf(x, y + h / 2, z, 0, ry, 0));
  }
  circle(r, x, y, z, n = 64) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push([x + Math.cos(a) * r, y, z + Math.sin(a) * r]);
    }
    return this.path(pts, true);
  }
  /** Rectangle outline in the local XY plane of matrix m. */
  rect(w, h, m) {
    const v = [
      [-w / 2, -h / 2, 0],
      [w / 2, -h / 2, 0],
      [w / 2, h / 2, 0],
      [-w / 2, h / 2, 0],
    ].map((p) => new THREE.Vector3(...p).applyMatrix4(m).toArray());
    return this.path(v, true);
  }
  get empty() {
    return this.p.length === 0;
  }
  build(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    return new THREE.LineSegments(g, material);
  }
}

/** A floating annotation: leader line, plate, and either text strips or a bar chart. */
function callout(d, from, to, w = 0.7, h = 0.28, bars = 0) {
  const [x, y, z] = to;
  d.lines.seg(from, to);
  d.solids.add(new THREE.SphereGeometry(0.04, 10, 8), xf(from[0], from[1], from[2]), false);
  const m = xf(x + w / 2, y + h / 2, z);
  d.fills.add(new THREE.PlaneGeometry(w, h), m, false);
  d.lines.rect(w, h, m);
  if (bars) {
    const bw = (w - 0.12) / bars;
    for (let i = 0; i < bars; i++) {
      const bh = (h - 0.1) * (0.3 + 0.7 * Math.abs(Math.sin(i * 1.9 + 0.6)));
      d.solids.add(
        new THREE.PlaneGeometry(bw * 0.6, bh),
        xf(x + 0.06 + bw * (i + 0.5), y + 0.05 + bh / 2, z + 0.004),
        false,
      );
    }
  } else {
    d.solids.add(new THREE.PlaneGeometry(w * 0.56, 0.03), xf(x + 0.06 + w * 0.28, y + h * 0.66, z + 0.004), false);
    d.solids.add(new THREE.PlaneGeometry(w * 0.34, 0.03), xf(x + 0.06 + w * 0.17, y + h * 0.34, z + 0.004), false);
  }
}

/* ---------- articulated robot arm (built twice: plaster, and its vermilion twin) ---------- */

function makeArm(solidMaterial, lineMaterial) {
  const yaw = new THREE.Group();
  const shoulder = new THREE.Group();
  const elbow = new THREE.Group();
  shoulder.position.y = 0.42;
  elbow.position.y = 1.15;
  yaw.add(shoulder);
  shoulder.add(elbow);

  const put = (parent, geo, m) => {
    geo.applyMatrix4(m);
    if (solidMaterial) {
      const mesh = new THREE.Mesh(geo, solidMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
    parent.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), lineMaterial));
  };

  put(yaw, new THREE.CylinderGeometry(0.3, 0.34, 0.32, 24), xf(0, 0.16, 0));
  put(shoulder, new THREE.CylinderGeometry(0.17, 0.17, 0.44, 20), xf(0, 0, 0, Math.PI / 2));
  put(shoulder, new THREE.BoxGeometry(0.2, 1.15, 0.2), xf(0, 0.575, 0));
  put(elbow, new THREE.CylinderGeometry(0.14, 0.14, 0.36, 20), xf(0, 0, 0, Math.PI / 2));
  put(elbow, new THREE.BoxGeometry(0.16, 0.95, 0.16), xf(0, 0.475, 0));
  put(elbow, new THREE.CylinderGeometry(0.1, 0.1, 0.16, 16), xf(0, 1.02, 0));
  put(elbow, new THREE.BoxGeometry(0.04, 0.2, 0.1), xf(-0.07, 1.2, 0));
  put(elbow, new THREE.BoxGeometry(0.04, 0.2, 0.1), xf(0.07, 1.2, 0));

  return { root: yaw, yaw, shoulder, elbow };
}

// [time, yaw, shoulder, elbow] — pick from the conveyor, place on the pallet.
const ARM_KEYS = [
  [0, Math.PI / 2, -0.45, -1.6],
  [1, Math.PI / 2, -0.45, -1.6],
  [2, Math.PI / 2, -0.12, -1.15],
  [4, -0.5, -0.12, -1.15],
  [5, -0.5, -0.5, -1.55],
  [6, -0.5, -0.5, -1.55],
  [7, -0.5, -0.12, -1.15],
  [9, Math.PI / 2, -0.12, -1.15],
  [10, Math.PI / 2, -0.45, -1.6],
];
const ARM_PERIOD = 10;

function poseArm(arm, time) {
  const t = ((time % ARM_PERIOD) + ARM_PERIOD) % ARM_PERIOD;
  let i = 0;
  while (i < ARM_KEYS.length - 2 && ARM_KEYS[i + 1][0] <= t) i++;
  const a = ARM_KEYS[i];
  const b = ARM_KEYS[i + 1];
  let k = (t - a[0]) / (b[0] - a[0]);
  k = k * k * (3 - 2 * k);
  arm.yaw.rotation.y = a[1] + (b[1] - a[1]) * k;
  arm.shoulder.rotation.z = a[2] + (b[2] - a[2]) * k;
  arm.elbow.rotation.z = a[3] + (b[3] - a[3]) * k;
}

/* ---------- classroom holograms, one per sector ---------- */

function turbineHologram(material) {
  const L = new Lines();
  L.edges(new THREE.CylinderGeometry(0.14, 0.14, 0.34, 18), null);
  L.circle(0.14, 0, 0.17, 0, 18);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    L.seg([Math.cos(a) * 0.14, 0.17, Math.sin(a) * 0.14], [0, 0.5, 0]);
  }
  const blades = 12;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const m = new THREE.Matrix4()
      .makeRotationY(a)
      .multiply(new THREE.Matrix4().makeTranslation(0.41, 0, 0))
      .multiply(new THREE.Matrix4().makeRotationX(0.6));
    L.edges(new THREE.BoxGeometry(0.52, 0.015, 0.2), m);
  }
  for (const y of [-0.13, 0.13]) L.circle(0.72, 0, y, 0, 56);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    L.seg([Math.cos(a) * 0.72, -0.13, Math.sin(a) * 0.72], [Math.cos(a) * 0.72, 0.13, Math.sin(a) * 0.72]);
  }
  const spin = L.build(material);
  const group = new THREE.Group();
  group.rotation.z = Math.PI / 2; // axis points at the students
  group.add(spin);
  return { group, update: (t) => (spin.rotation.y = t * 0.5) };
}

function gearLines(r, teeth, material) {
  const L = new Lines();
  const n = teeth * 4;
  const loop = (z) => {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = ((i - 0.5) / n) * Math.PI * 2;
      const rr = i % 4 < 2 ? r : r - 0.09;
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr, z]);
    }
    return pts;
  };
  const front = loop(0.06);
  const back = loop(-0.06);
  L.path(front, true).path(back, true);
  for (let i = 0; i < n; i++) L.seg(front[i], back[i]);
  for (const z of [0.06, -0.06]) {
    const hub = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      hub.push([Math.cos(a) * r * 0.28, Math.sin(a) * r * 0.28, z]);
    }
    L.path(hub, true);
  }
  return L.build(material);
}

function gearsHologram(material) {
  const big = gearLines(0.52, 14, material);
  const small = gearLines(0.3, 8, material);
  big.position.set(-0.2, -0.1, 0);
  small.position.set(0.53, 0.25, 0);
  const group = new THREE.Group();
  group.rotation.y = Math.PI / 2;
  group.add(big, small);
  return {
    group,
    update: (t) => {
      big.rotation.z = t * 0.35;
      small.rotation.z = -t * 0.35 * (14 / 8) + 0.2;
    },
  };
}

function helixHologram(material) {
  const L = new Lines();
  const steps = 64;
  const height = 1.7;
  const r = 0.3;
  const turns = 2.2;
  const a = [];
  const b = [];
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const ang = k * turns * Math.PI * 2;
    const y = (k - 0.5) * height;
    a.push([Math.cos(ang) * r, y, Math.sin(ang) * r]);
    b.push([-Math.cos(ang) * r, y, -Math.sin(ang) * r]);
  }
  L.path(a).path(b);
  for (let i = 0; i <= steps; i += 4) L.seg(a[i], b[i]);
  const spin = L.build(material);
  const group = new THREE.Group();
  group.add(spin);
  return { group, update: (t) => (spin.rotation.y = t * 0.45) };
}

/* ---------- station layout ---------- */

/** A centred grid of n standing stations in the VR bay. */
function bayLayout(n) {
  const W = 8.6;
  const D = 4.0;
  const cx = -4.0;
  const cz = -2.2;
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const pitch = Math.min(W / cols, D / rows, 1.7);
    const score = pitch - (n % cols ? 0.25 : 0);
    if (!best || score > best.score) best = { cols, rows, pitch, score };
  }
  const { cols, rows, pitch } = best;
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const col = i % cols;
    const inRow = r === rows - 1 ? n - cols * (rows - 1) : cols;
    out.push({
      x: cx + (col - (inRow - 1) / 2) * pitch,
      z: cz + (r - (rows - 1) / 2) * pitch,
    });
  }
  return { slots: out, pitch };
}

const CLASS_COLS = [2.6, 3.5, 4.4, 5.3, 6.2];
const CLASS_ROWS = [-4.2, -3.3, -2.4, -1.5, -0.6];
const AR_SLOTS = [
  [-7.9, 4.6],
  [-7.1, 5.3],
  [-5.2, 4.6],
  [-4.4, 2.3],
  [-7.9, 2.0],
  [-3.7, 3.5],
];
const TWIN_SLOTS = [
  [-2.3, 3.2],
  [-0.6, 5.4],
  [0.6, 5.5],
  [1.7, 5.4],
  [3.3, 4.4],
  [-2.3, 5.4],
];

// deterministic "random"
const hash = (i) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/* ---------- the lab ---------- */

export function createLab(materials) {
  const group = new THREE.Group();
  const roomById = Object.fromEntries(ROOMS.map((r) => [r.id, r]));

  /* base, floor and walls */
  const plinth = new Solids().box(20.6, 0.5, 14.6, 0, -0.75, 0);
  group.add(plinth.mesh(materials.plinth), plinth.lines(materials.edge));

  const slab = new Solids().box(18 + WALL_T * 2, 0.25, 12 + WALL_T * 2, 0, -0.25, 0);
  group.add(slab.mesh(materials.floor), slab.lines(materials.edge));

  const shell = new Solids();
  const ink = new Solids();

  const wallX = (z, xa, xb, gaps = []) => {
    let x = xa;
    for (const [g0, g1] of gaps) {
      if (g0 > x) shell.box(g0 - x, WALL_H, WALL_T, (x + g0) / 2, 0, z);
      x = g1;
    }
    if (xb > x) shell.box(xb - x, WALL_H, WALL_T, (x + xb) / 2, 0, z);
  };
  const wallZ = (x, za, zb, gaps = []) => {
    let z = za;
    for (const [g0, g1] of gaps) {
      if (g0 > z) shell.box(WALL_T, WALL_H, g0 - z, x, 0, (z + g0) / 2);
      z = g1;
    }
    if (zb > z) shell.box(WALL_T, WALL_H, zb - z, x, 0, (z + zb) / 2);
  };

  const o = WALL_T / 2;
  wallX(-6, -9 - o, 9 + o);
  wallX(6, -9 - o, 9 + o, [[6.0, 7.4]]);
  wallZ(-9, -6 + o, 6 - o);
  wallZ(9, -6 + o, 6 - o);
  wallX(1, -9 + o, 9 - o, [
    [-6.6, -5.4],
    [-1.7, -0.5],
    [6.1, 7.3],
  ]);
  wallZ(1.5, -6 + o, 1 - o, [[-1.3, -0.1]]);
  wallZ(-3, 1 + o, 6 - o, [[3.9, 5.1]]);
  wallZ(4, 1 + o, 6 - o, [[2.4, 3.6]]);

  /* Classroom — desks face the east wall */
  for (const x of CLASS_COLS) {
    for (const z of CLASS_ROWS) {
      shell.box(0.55, 0.04, 0.72, x, 0.7, z, 0, false);
      shell.box(0.04, 0.7, 0.66, x + 0.22, 0, z, 0, false);
      shell.box(0.36, 0.42, 0.36, x - 0.5, 0, z, 0, false);
    }
  }
  ink.box(0.06, 1.25, 3.4, 8.87, 0.5, -2.4);
  shell.box(0.5, 0.06, 0.5, 7.4, 0, -2.4); // hologram plinth

  /* AR bench — a motor on a workbench, with shelving behind */
  shell.box(2.6, 0.06, 0.9, -6.2, 0.8, 3.0);
  shell.box(0.06, 0.8, 0.84, -7.44, 0, 3.0);
  shell.box(0.06, 0.8, 0.84, -4.96, 0, 3.0);
  shell.box(2.42, 0.04, 0.8, -6.2, 0.22, 3.0, 0, false);
  const benchTop = 0.86;
  shell.box(1.4, 0.06, 0.5, -6.05, benchTop, 3.0);
  const motorY = benchTop + 0.06 + 0.27;
  shell.add(new THREE.CylinderGeometry(0.26, 0.26, 0.8, 28), xf(-6.35, motorY, 3.0, 0, 0, Math.PI / 2));
  shell.add(new THREE.CylinderGeometry(0.29, 0.29, 0.06, 28), xf(-6.78, motorY, 3.0, 0, 0, Math.PI / 2));
  shell.add(new THREE.CylinderGeometry(0.29, 0.29, 0.06, 28), xf(-5.92, motorY, 3.0, 0, 0, Math.PI / 2));
  shell.add(new THREE.CylinderGeometry(0.05, 0.05, 0.36, 14), xf(-5.72, motorY, 3.0, 0, 0, Math.PI / 2));
  shell.add(new THREE.CylinderGeometry(0.11, 0.11, 0.14, 18), xf(-5.62, motorY, 3.0, 0, 0, Math.PI / 2));
  shell.box(0.36, 0.44, 0.4, -5.36, benchTop + 0.06, 3.0);
  shell.box(0.2, 0.12, 0.2, -6.35, motorY + 0.26, 3.0);
  // shelving on the west wall
  for (const y of [0.1, 0.52, 0.94, 1.36]) shell.box(0.45, 0.04, 3.4, -8.68, y, 3.5, 0, false);
  for (const z of [1.8, 3.5, 5.2]) shell.box(0.45, 1.4, 0.04, -8.68, 0, z, 0, false);
  for (let i = 0; i < 9; i++) {
    const shelf = [0.14, 0.56, 0.98][i % 3];
    const z = 2.05 + hash(i) * 2.9;
    const s = 0.2 + hash(i + 20) * 0.14;
    shell.box(0.3, s, s + 0.1, -8.68, shelf, z);
  }
  shell.box(0.9, 0.75, 0.6, -3.75, 0, 1.75); // parts trolley
  ink.add(new THREE.BoxGeometry(0.28, 0.19, 0.016), xf(-6.2, 1.2, 3.92, -0.6, 0, 0)); // technician's tablet

  /* Twin cell — conveyor, robot pedestal, pallet, console */
  shell.box(0.9, 0.25, 0.9, 0.5, 0, 3.4);
  shell.box(4.2, 0.12, 0.62, 0.5, 0.62, 1.95);
  for (const x of [-1.45, 0.5, 2.45]) {
    for (const z of [1.72, 2.18]) shell.box(0.06, 0.62, 0.06, x, 0, z, 0, false);
  }
  for (let i = 0; i < 10; i++) {
    shell.add(
      new THREE.CylinderGeometry(0.045, 0.045, 0.56, 10),
      xf(-1.3 + i * 0.4, 0.785, 1.95, Math.PI / 2),
      false,
    );
  }
  for (const x of [-0.9, 0.5, 1.9]) shell.box(0.34, 0.3, 0.34, x, 0.83, 1.95, hash(x + 5) * 0.3 - 0.15);
  shell.box(0.8, 0.14, 0.8, 1.9, 0, 4.15); // pallet
  shell.box(0.34, 0.3, 0.34, 1.82, 0.14, 4.1, 0.2);
  shell.box(0.5, 1.0, 0.4, 3.45, 0, 2.6);
  ink.add(new THREE.BoxGeometry(0.4, 0.28, 0.02), xf(3.45, 1.16, 2.62, -0.35, 0, 0));

  /* Entry — reception, device dock, a tree */
  shell.box(2.2, 1.0, 0.55, 6.2, 0, 2.95);
  shell.box(0.55, 1.0, 1.1, 7.03, 0, 2.12);
  for (const y of [0.35, 0.7, 1.05, 1.4]) shell.box(0.4, 0.04, 2.8, 8.7, y, 4.0, 0, false);
  for (const z of [2.6, 4.0, 5.4]) shell.box(0.4, 1.44, 0.04, 8.7, 0, z, 0, false);
  for (const y of [0.39, 0.74, 1.09]) {
    for (let i = 0; i < 7; i++) {
      if ((i + Math.round(y * 10)) % 5 === 0) continue; // a few are out on loan
      ink.box(0.17, 0.1, 0.2, 8.7, y, 2.9 + i * 0.37, 0, false);
    }
  }
  shell.box(0.42, 0.36, 0.42, 4.6, 0, 5.4);
  shell.cyl(0.035, 0.9, 4.6, 0.36, 5.4, 8, false);
  shell.add(new THREE.SphereGeometry(0.36, 24, 16), xf(4.6, 1.5, 5.4), false);

  group.add(shell.mesh(materials.plaster), shell.lines(materials.edge));
  group.add(ink.mesh(materials.ink));

  /* the physical robot arm */
  const arm = makeArm(materials.plaster, materials.edge);
  arm.root.position.set(0.5, 0.25, 3.4);
  group.add(arm.root);

  /* ---------- digital layer, one group per room ---------- */

  const digital = {};
  for (const room of ROOMS) {
    const mats = materials.makeDigitalSet();
    const g = new THREE.Group();
    group.add(g);
    digital[room.id] = {
      id: room.id,
      group: g,
      mats,
      level: 0,
      target: 0,
      delay: 0,
      lines: new Lines(),
      solids: new Solids(),
      fills: new Solids(),
    };
  }

  // AR bench: scan volume, callouts, and the tablet's view cone
  {
    const d = digital.ar;
    d.lines.box(1.8, 0.86, 0.78, -6.05, benchTop + 0.02, 3.0);
    callout(d, [-6.35, motorY + 0.4, 3.0], [-7.6, 2.05, 3.0], 0.8, 0.3);
    callout(d, [-5.36, benchTop + 0.5, 3.0], [-5.25, 2.3, 3.0], 0.72, 0.3, 5);
    callout(d, [-5.62, motorY, 3.14], [-4.6, 1.45, 3.3], 0.66, 0.26);
    const eye = [-6.2, 1.22, 3.9];
    for (const [x, y] of [
      [-6.95, 0.88],
      [-5.15, 0.88],
      [-5.15, 1.74],
      [-6.95, 1.74],
    ]) {
      d.lines.seg(eye, [x, y, 3.39]);
    }
  }

  // Twin cell: reach envelope, telemetry, and the twin arm (added below)
  {
    const d = digital.twin;
    d.solids.add(new THREE.RingGeometry(1.74, 1.8, 96), xf(0.5, 0.015, 3.4, -Math.PI / 2), false);
    d.fills.add(new THREE.CircleGeometry(1.74, 64), xf(0.5, 0.012, 3.4, -Math.PI / 2), false);
    callout(d, [0.5, 1.9, 3.4], [1.9, 2.35, 3.4], 0.9, 0.42, 7);
    callout(d, [-0.9, 1.15, 1.95], [-2.4, 1.7, 2.0], 0.72, 0.28);
    callout(d, [1.82, 0.46, 4.1], [0.9, 1.05, 4.75], 0.6, 0.24);
  }
  const twinArm = makeArm(null, digital.twin.mats.line);
  twinArm.root.position.copy(arm.root.position);
  digital.twin.group.add(twinArm.root);

  // Classroom: projection ring and beam for the hologram
  {
    const d = digital.class;
    d.solids.add(new THREE.RingGeometry(0.72, 0.77, 64), xf(7.4, 0.075, -2.4, -Math.PI / 2), false);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      d.lines.seg([7.4 + Math.cos(a) * 0.2, 0.07, -2.4 + Math.sin(a) * 0.2], [7.4 + Math.cos(a) * 0.5, 0.75, -2.4 + Math.sin(a) * 0.5]);
    }
    callout(d, [7.4, 2.35, -2.4], [7.9, 2.75, -2.4], 0.74, 0.28);
  }
  const holograms = {
    academic: turbineHologram(digital.class.mats.line),
    enterprise: gearsHologram(digital.class.mats.line),
    medical: helixHologram(digital.class.mats.line),
  };
  for (const h of Object.values(holograms)) {
    h.group.position.set(7.4, 1.6, -2.4);
    digital.class.group.add(h.group);
  }

  // Entry: fleet status above the device dock
  {
    const d = digital.entry;
    for (let i = 0; i < 7; i++) {
      const size = i === 4 ? 0.05 : 0.1;
      d.solids.add(new THREE.PlaneGeometry(size, size), xf(8.5, 1.82, 2.9 + i * 0.37, 0, -Math.PI / 2), false);
    }
    d.lines.seg([8.5, 1.7, 2.7], [8.5, 1.7, 5.3]);
    callout(d, [8.5, 1.7, 2.7], [7.2, 2.2, 2.7], 0.8, 0.3, 6);
  }

  for (const d of Object.values(digital)) {
    if (!d.lines.empty) d.group.add(d.lines.build(d.mats.line));
    if (!d.solids.empty) d.group.add(d.solids.mesh(d.mats.solid, false));
    if (!d.fills.empty) {
      const m = d.fills.mesh(d.mats.fill, false);
      m.renderOrder = 1;
      d.group.add(m);
    }
  }

  /* ---------- people ---------- */

  // A turned "peg" figure, the kind that stands in architectural models.
  const profile = [
    [0.075, 0],
    [0.095, 0.04],
    [0.115, 0.5],
    [0.15, 0.95],
    [0.19, 1.27],
    [0.195, 1.35],
    [0.16, 1.42],
    [0.075, 1.46],
    [0.06, 1.5],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const figureGeo = mergeGeometries([
    plain(new THREE.LatheGeometry(profile, 20)),
    plain(new THREE.SphereGeometry(0.12, 18, 14)).applyMatrix4(xf(0, 1.59, 0)),
  ]);
  const STAFF = [
    { x: 7.9, z: -0.7, yaw: -Math.PI / 2 - 0.5 }, // instructor
    { x: -6.2, z: 4.3, yaw: Math.PI }, // technician
    { x: -1.6, z: 4.7, yaw: 2.1, headset: true }, // engineer
    { x: 6.2, z: 2.3, yaw: 0 }, // reception
  ];
  const figures = new THREE.InstancedMesh(figureGeo, materials.figure, STAFF.length + MAX_STATIONS);
  figures.castShadow = true;
  figures.receiveShadow = true;
  figures.frustumCulled = false;
  const headsets = new THREE.InstancedMesh(new THREE.BoxGeometry(0.19, 0.1, 0.11), materials.ink, 1 + MAX_STATIONS);
  headsets.castShadow = true;
  headsets.frustumCulled = false;
  group.add(figures, headsets);

  /* per-room station accessories */
  const octaGeo = new THREE.OctahedronGeometry(0.15);
  const props = {};
  for (const [id, cap] of [
    ['vr', BAY_CAPACITY],
    ['class', CLASS_CAPACITY],
    ['ar', AR_SLOTS.length],
    ['twin', TWIN_SLOTS.length],
  ]) {
    const mesh = new THREE.InstancedMesh(octaGeo, digital[id].mats.wire, cap);
    mesh.count = 0;
    mesh.frustumCulled = false;
    digital[id].group.add(mesh);
    props[id] = { mesh, items: [] };
  }
  // guardian boundaries on the bay floor (a unit square, scaled per layout)
  const ringGeo = new THREE.RingGeometry(0.47 * Math.SQRT2, 0.5 * Math.SQRT2, 4, 1, Math.PI / 4).applyMatrix4(
    xf(0, 0, 0, -Math.PI / 2),
  );
  const padGeo = new THREE.PlaneGeometry(0.94, 0.94).applyMatrix4(xf(0, 0, 0, -Math.PI / 2));
  const guardRing = new THREE.InstancedMesh(ringGeo, digital.vr.mats.solid, BAY_CAPACITY);
  const guardPad = new THREE.InstancedMesh(padGeo, digital.vr.mats.fill, BAY_CAPACITY);
  guardPad.renderOrder = 1;
  for (const m of [guardRing, guardPad]) {
    m.count = 0;
    m.frustumCulled = false;
    digital.vr.group.add(m);
  }

  /* workstations along the north wall — rebuilt when the count changes */
  const WORKSTATION_X = [
    ...Array.from({ length: 9 }, (_, i) => -8.35 + i * 1.15),
    ...Array.from({ length: 6 }, (_, i) => 2.3 + i * 1.2),
  ];
  const workstations = new THREE.Group();
  group.add(workstations);

  function buildWorkstations(count) {
    for (const child of [...workstations.children]) {
      child.geometry.dispose();
      workstations.remove(child);
    }
    const body = new Solids();
    const screens = new Solids();
    // fill from the middle of the bay outwards so small labs do not look lopsided
    const order = [4, 3, 5, 2, 6, 1, 7, 0, 8, 9, 10, 11, 12, 13, 14];
    for (let i = 0; i < Math.min(count, order.length); i++) {
      const x = WORKSTATION_X[order[i]];
      body.box(1.0, 0.05, 0.6, x, 0.7, -5.5);
      body.box(0.04, 0.7, 0.56, x - 0.46, 0, -5.5, 0, false);
      body.box(0.04, 0.7, 0.56, x + 0.46, 0, -5.5, 0, false);
      body.box(0.18, 0.42, 0.42, x + 0.28, 0, -5.52);
      body.box(0.4, 0.45, 0.4, x, 0, -4.86);
      body.box(0.06, 0.09, 0.06, x - 0.05, 0.75, -5.66, 0, false);
      screens.box(0.56, 0.34, 0.03, x - 0.05, 0.84, -5.66);
    }
    workstations.add(body.mesh(materials.plaster), body.lines(materials.edge), screens.mesh(materials.ink));
  }

  /* ---------- state ---------- */

  const dummy = new THREE.Object3D();
  const state = { stations: 0, sector: 'academic', on: false, focus: null };

  function place(mesh, index, x, y, z, yaw, sx = 1, sy = 1, sz = 1) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  function facing(x, z, room) {
    const [fx, fz] = roomById[room].face;
    return Math.atan2(fx - x, fz - z);
  }

  function setStations(n) {
    n = Math.max(1, Math.min(MAX_STATIONS, Math.round(n)));
    state.stations = n;

    const list = [];
    const inBay = Math.min(n, BAY_CAPACITY);
    const bay = bayLayout(inBay);
    bay.slots.forEach((s, i) => list.push({ room: 'vr', x: s.x, z: s.z, yaw: hash(i) * Math.PI * 2, seated: false }));
    const inClass = Math.max(0, Math.min(n - BAY_CAPACITY, CLASS_CAPACITY));
    for (let i = 0; i < inClass; i++) {
      const col = CLASS_COLS[i % CLASS_COLS.length];
      const row = CLASS_ROWS[Math.floor(i / CLASS_COLS.length)];
      list.push({ room: 'class', x: col - 0.5, z: row, yaw: Math.PI / 2, seated: true });
    }
    const rest = Math.max(0, n - BAY_CAPACITY - CLASS_CAPACITY);
    for (let i = 0; i < rest; i++) {
      const room = i % 2 ? 'twin' : 'ar';
      const [x, z] = (room === 'ar' ? AR_SLOTS : TWIN_SLOTS)[Math.floor(i / 2)];
      list.push({ room, x, z, yaw: facing(x, z, room), seated: false });
    }

    STAFF.forEach((p, i) => place(figures, i, p.x, 0, p.z, p.yaw));
    const engineer = STAFF[2];
    place(headsets, 0, engineer.x + Math.sin(engineer.yaw) * 0.1, 1.6, engineer.z + Math.cos(engineer.yaw) * 0.1, engineer.yaw);

    for (const p of Object.values(props)) p.items.length = 0;
    list.forEach((s, i) => {
      const sy = s.seated ? 0.78 : 1;
      place(figures, STAFF.length + i, s.x, 0, s.z, s.yaw, 1, sy, 1);
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      place(headsets, 1 + i, s.x + fx * 0.1, 1.6 * sy, s.z + fz * 0.1, s.yaw);
      props[s.room].items.push({ x: s.x + fx * 0.48, y: s.seated ? 1.05 : 1.2, z: s.z + fz * 0.48, seed: i });
    });
    figures.count = STAFF.length + list.length;
    headsets.count = 1 + list.length;
    figures.instanceMatrix.needsUpdate = true;
    headsets.instanceMatrix.needsUpdate = true;

    const size = bay.pitch * 0.9;
    bay.slots.forEach((s, i) => {
      place(guardRing, i, s.x, 0.012, s.z, 0, size, 1, size);
      place(guardPad, i, s.x, 0.008, s.z, 0, size, 1, size);
    });
    guardRing.count = guardPad.count = bay.slots.length;
    guardRing.instanceMatrix.needsUpdate = true;
    guardPad.instanceMatrix.needsUpdate = true;

    for (const p of Object.values(props)) p.mesh.count = p.items.length;

    const ws = workstationsFor(n);
    if (ws !== state.workstations) {
      state.workstations = ws;
      buildWorkstations(ws);
    }
  }

  function setSector(sector) {
    if (!holograms[sector]) return;
    state.sector = sector;
    for (const [key, h] of Object.entries(holograms)) h.group.visible = key === sector;
  }

  /** Switch the digital layer on or off. Rooms light up west to east. */
  function setDigital(on, { immediate = false } = {}) {
    state.on = on;
    ROOMS.forEach((room, i) => {
      const d = digital[room.id];
      d.delay = immediate ? 0 : i * 0.11;
      if (immediate) d.level = on ? 1 : 0;
    });
  }

  /** Dim every room's digital layer except the one being read about. */
  function setFocus(id) {
    state.focus = id || null;
  }

  function update(time, dt, animate = true) {
    for (const d of Object.values(digital)) {
      const target = state.on ? (state.focus && state.focus !== d.id ? 0.3 : 1) : 0;
      if (d.delay > 0) d.delay -= dt;
      else d.level += (target - d.level) * (1 - Math.exp(-dt * 6));
      if (Math.abs(target - d.level) < 0.002) d.level = target;
      d.mats.line.opacity = 0.95 * d.level;
      d.mats.solid.opacity = d.level;
      d.mats.wire.opacity = 0.9 * d.level;
      d.mats.fill.opacity = 0.11 * d.level;
      d.group.visible = d.level > 0.01;
    }

    const t = animate ? time : 0;
    poseArm(arm, t);
    poseArm(twinArm, t + 0.7); // the twin runs a step ahead of the machine
    holograms[state.sector].update(t);

    for (const p of Object.values(props)) {
      if (!p.items.length) continue;
      p.items.forEach((it, i) => {
        dummy.position.set(it.x, it.y + Math.sin(t * 1.1 + it.seed) * 0.03, it.z);
        dummy.rotation.set(t * 0.5 + it.seed, t * 0.7 + it.seed * 2, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        p.mesh.setMatrixAt(i, dummy.matrix);
      });
      p.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  setStations(20);
  setSector('academic');

  return { group, state, setStations, setSector, setDigital, setFocus, update };
}
