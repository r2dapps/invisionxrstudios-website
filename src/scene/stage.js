import * as THREE from 'three';
import { createMaterials, THEMES } from './materials.js';
import { createLab } from './lab.js';

/*
 * Camera shots, one per page section. Angles in degrees:
 * az is measured from south (the viewer's side) towards east, el is elevation.
 * `shift` moves the model off-centre so it never sits under the text.
 */
const SHOTS = {
  hero: { target: [0.4, 0, 0.6], az: 33, el: 37, dist: 60 },
  vr: { target: [-3.75, 0.3, -2.5], az: -20, el: 42, dist: 34 },
  ar: { target: [-6.0, 0.5, 3.5], az: 24, el: 38, dist: 23 },
  twin: { target: [0.5, 0.5, 3.5], az: 14, el: 36, dist: 24 },
  class: { target: [4.3, 0.3, -2.2], az: 30, el: 42, dist: 31 },
  coe: { target: [0, 0, 0], az: 0, el: 74, dist: 56 },
  contact: { target: [1, 0, 1], az: 52, el: 20, dist: 70 },
};

const DEG = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.xr.enabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 400);
  scene.add(camera);

  // Everything that belongs to the model lives in `world`, so XR can shrink it onto a table.
  const world = new THREE.Group();
  scene.add(world);

  const hemi = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(-11, 25, 13);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 3;
  world.add(hemi, sun, sun.target);

  const materials = createMaterials();
  const lab = createLab(materials);
  world.add(lab.group);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), materials.shadow);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.75;
  ground.receiveShadow = true;
  world.add(ground);

  /** Scale the whole model; the sun's shadow volume has to follow. */
  function setWorldScale(s) {
    world.scale.setScalar(s);
    const c = sun.shadow.camera;
    const r = 17 * s;
    c.left = -r;
    c.right = r;
    c.top = r;
    c.bottom = -r;
    c.near = 1 * s;
    c.far = 80 * s;
    c.updateProjectionMatrix();
    sun.shadow.normalBias = 0.04 * s;
  }
  setWorldScale(1);

  /* ---------- theme ---------- */

  const theme = { from: THEMES.light, to: THEMES.light, t: 1, name: 'light' };
  const digitalColor = new THREE.Color();

  function applyTheme() {
    digitalColor.copy(materials.apply(theme.from, theme.to, theme.t, { hemi, sun }));
  }
  function setTheme(name, immediate = false) {
    if (!THEMES[name]) return;
    // freeze the current blend as the new starting point
    theme.from = theme.t >= 1 ? theme.to : blendThemes(theme.from, theme.to, theme.t);
    theme.to = THEMES[name];
    theme.name = name;
    theme.t = immediate ? 1 : 0;
    applyTheme();
  }
  function blendThemes(a, b, t) {
    const out = {};
    const col = new THREE.Color();
    for (const key of Object.keys(a)) {
      out[key] =
        typeof a[key] === 'number'
          ? lerp(a[key], b[key], t)
          : '#' + col.lerpColors(new THREE.Color(a[key]), new THREE.Color(b[key]), t).getHexString();
    }
    return out;
  }
  applyTheme();

  /* ---------- page camera ---------- */

  const page = {
    from: 'hero',
    to: 'hero',
    k: 0,
    pointer: new THREE.Vector2(),
    pointerSmooth: new THREE.Vector2(),
    cur: null,
    width: 1,
    height: 1,
  };

  function shotAt(a, b, k) {
    const A = SHOTS[a] || SHOTS.hero;
    const B = SHOTS[b] || A;
    return {
      tx: lerp(A.target[0], B.target[0], k),
      ty: lerp(A.target[1], B.target[1], k),
      tz: lerp(A.target[2], B.target[2], k),
      az: lerp(A.az, B.az, k),
      el: lerp(A.el, B.el, k),
      dist: lerp(A.dist, B.dist, k),
    };
  }

  function setShot(from, to, k) {
    page.from = from;
    page.to = to;
    page.k = k;
  }

  /*
   * Quality steps. If the page cannot hold a steady frame rate the model drops a step
   * (fewer pixels, then a lighter shadow pass) rather than stutter. It never steps back up,
   * so it cannot flicker between two levels.
   */
  const QUALITY = [
    { dpr: 2, shadow: 2048, shadowEvery: 1 },
    { dpr: 1.5, shadow: 2048, shadowEvery: 1 },
    { dpr: 1, shadow: 1024, shadowEvery: 2 },
    { dpr: 0.75, shadow: 1024, shadowEvery: 4 },
  ];
  const quality = { level: 0, time: 0, frames: 0, slowWindows: 0, warmup: 2.5, tick: 0 };

  function applyQuality() {
    const q = QUALITY[quality.level];
    if (sun.shadow.mapSize.x !== q.shadow) {
      sun.shadow.mapSize.set(q.shadow, q.shadow);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    canvas.dataset.quality = quality.level;
    resize();
  }

  function watchFrameRate(rawDt) {
    if (document.hidden || rawDt > 1) return; // a background tab is not a slow device
    if (quality.warmup > 0) {
      quality.warmup -= rawDt;
      return;
    }
    quality.time += rawDt;
    quality.frames++;
    if (quality.time < 1.5) return;
    const fps = quality.frames / quality.time;
    quality.time = 0;
    quality.frames = 0;
    quality.slowWindows = fps < 42 ? quality.slowWindows + 1 : 0;
    if (quality.slowWindows >= 2 && quality.level < QUALITY.length - 1) {
      quality.level++;
      quality.slowWindows = 0;
      quality.warmup = 1;
      applyQuality();
    }
  }

  function resize() {
    if (renderer.xr.isPresenting) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    page.width = w;
    page.height = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[quality.level].dpr));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function updatePageCamera(dt, time, calm) {
    const goal = shotAt(page.from, page.to, page.k);
    const wide = page.width >= 900;
    const aspect = page.width / page.height;

    // Narrow screens: pull back so the model still fits, and lift it above the text.
    const fit = wide ? Math.max(1, 1.5 / aspect) : Math.max(1, 0.82 / aspect);
    goal.dist *= fit;

    if (!page.cur) page.cur = { ...goal };
    const ease = calm ? 1 : 1 - Math.exp(-dt * 3.2);
    for (const key of Object.keys(goal)) page.cur[key] = lerp(page.cur[key], goal[key], ease);

    page.pointerSmooth.lerp(page.pointer, calm ? 1 : 1 - Math.exp(-dt * 2.5));
    const drift = calm ? 0 : Math.sin(time * 0.18) * 1.6;
    // The model follows the cursor, as if nudged by it: pointer right turns its near side to the
    // right (the camera goes the other way), pointer down tips the near side down.
    const az = (page.cur.az - page.pointerSmooth.x * 5 + drift) * DEG;
    const el = Math.max(8, page.cur.el + page.pointerSmooth.y * 2.5) * DEG;
    const d = page.cur.dist;

    camera.position.set(
      page.cur.tx + d * Math.sin(az) * Math.cos(el),
      page.cur.ty + d * Math.sin(el),
      page.cur.tz + d * Math.cos(az) * Math.cos(el),
    );
    camera.lookAt(page.cur.tx, page.cur.ty, page.cur.tz);

    const w = page.width;
    const h = page.height;
    if (wide) camera.setViewOffset(w, h, -w * 0.19, -h * 0.02, w, h);
    else camera.setViewOffset(w, h, 0, h * 0.2, w, h);
    camera.updateMatrixWorld();
  }

  /** Project a point in lab space to CSS pixels. */
  const projected = new THREE.Vector3();
  function project(x, y, z) {
    projected.set(x, y, z).applyMatrix4(world.matrixWorld).project(camera);
    return {
      x: (projected.x * 0.5 + 0.5) * page.width,
      y: (-projected.y * 0.5 + 0.5) * page.height,
      visible: projected.z < 1,
    };
  }

  /* ---------- loop ---------- */

  const timer = new THREE.Timer();
  timer.connect(document); // pauses with the tab
  const hooks = { before: null, immersive: null };
  const stage = {
    renderer,
    scene,
    camera,
    world,
    lab,
    ground,
    hooks,
    digitalColor,
    immersive: false,
    calm: false,
    get themeName() {
      return theme.name;
    },
    get theme() {
      return theme.to;
    },
    setTheme,
    setShot,
    setWorldScale,
    resize,
    project,
    setPointer(x, y) {
      page.pointer.set(x, y);
    },
    resetPageCamera() {
      page.cur = null;
    },
  };

  renderer.setAnimationLoop((timestamp, frame) => {
    timer.update(timestamp);
    const rawDt = timer.getDelta();
    const dt = Math.min(rawDt, 0.1);
    const time = timer.getElapsed();
    if (!stage.immersive) watchFrameRate(rawDt);

    // On lower quality steps the shadow map is refreshed every few frames instead of every frame.
    const every = stage.immersive ? 1 : QUALITY[quality.level].shadowEvery;
    renderer.shadowMap.autoUpdate = every === 1;
    if (every > 1 && quality.tick++ % every === 0) renderer.shadowMap.needsUpdate = true;

    if (theme.t < 1) {
      theme.t = Math.min(1, theme.t + dt / 0.45);
      applyTheme();
    }
    if (stage.immersive) {
      hooks.immersive?.(dt, time, frame);
    } else {
      hooks.before?.(dt, time);
      updatePageCamera(dt, time, stage.calm);
    }
    lab.update(time, dt, !stage.calm);
    renderer.render(scene, camera);
  });

  window.addEventListener('resize', resize);
  resize();

  return stage;
}
