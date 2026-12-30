import * as THREE from 'three';
import { ROOMS } from './rooms.js';
import logoUrl from '../assets/logo.png';

/*
 * The same model, in a headset.
 *
 * Table mode: the lab sits on a plinth at 1:20, like the model on the page.
 * Room mode:  point at a room and select it to stand inside at full size.
 * Placing:    in phone AR, the model follows the surface you aim at until you tap.
 *
 * `preview` runs the identical scene with an ordinary camera and the mouse as
 * the pointer (add ?xrpreview=table or ?xrpreview=<room id> to the URL), so the
 * headset view can be checked on a desk without a headset.
 */

const TABLE_SCALE = 1 / 20;
const TABLE_HEIGHT = 0.84;
const TABLE_DISTANCE = 0.95;
const INK = '#17181a';
const PAPER = '#f1eee8';
const MUTED = '#a19d95';
const SANS = '"Archivo Variable", system-ui, sans-serif';
const MONO = '"DM Mono", ui-monospace, monospace';

/* ---------- canvas-drawn panels, styled like the page ---------- */

function textPlane(widthM, heightM, pxW, pxH) {
  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = pxH;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(widthM, heightM),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide }),
  );
  return { mesh, canvas, ctx: canvas.getContext('2d'), texture };
}

function plate(ctx, w, h, accent, radius = 10) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(3, 3, w - 6, h - 6, radius);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = accent || 'rgba(241,238,232,0.28)';
  ctx.stroke();
}

/** The page sets headings in the expanded width of Archivo; do the same on canvas where the browser can. */
function display(ctx, on) {
  if ('fontStretch' in ctx) ctx.fontStretch = on ? 'expanded' : 'normal';
}

function wrap(ctx, text, x, y, maxWidth, lineHeight, maxLines = 99) {
  const words = text.split(/\s+/);
  let line = '';
  let lines = 0;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = word;
      if (++lines >= maxLines) return y;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

function roomTag(ctx, x, y, no, name, accent, size) {
  ctx.textBaseline = 'middle';
  ctx.font = `500 ${size}px ${MONO}`;
  const numW = ctx.measureText(no).width + size * 0.9;
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(2, size * 0.07);
  ctx.strokeRect(x, y - size * 0.85, numW, size * 1.7);
  ctx.fillStyle = accent;
  ctx.fillText(no, x + size * 0.45, y + size * 0.04);
  ctx.fillStyle = PAPER;
  ctx.fillText(name.toUpperCase(), x + numW + size * 0.6, y + size * 0.04);
}

export function createXR(stage, { getCopy, onChange } = {}) {
  const { renderer, scene, camera, world, lab } = stage;
  const roomById = Object.fromEntries(ROOMS.map((r) => [r.id, r]));
  const accent = () => '#' + stage.digitalColor.getHexString();

  const state = {
    kind: null, // 'vr' | 'ar'
    preview: false,
    mode: 'table',
    room: null,
    baseY: 0,
    placed: false,
    saved: null,
    fade: 0,
    fadeTarget: 0,
    afterFade: null,
    hover: null,
    squeeze: false,
    hitSource: null, // AR surface detection, when the device offers it
    overlay: false, // true when the page's AR controls are drawn over the camera view (phones)
    anchor: null, // where the visitor placed the model: { x, y, z, yaw }
    aim: null, // the surface currently aimed at while placing
  };

  /* ---------- rig: things that exist only in the headset view ---------- */

  const rig = new THREE.Group();
  rig.visible = false;
  scene.add(rig);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(7, 72).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#17181a' }),
  );
  const floorRing = new THREE.Mesh(
    new THREE.RingGeometry(6.94, 7, 96).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#3a3b3e' }),
  );
  floorRing.position.y = 0.002;
  const pedestal = new THREE.Mesh(
    new THREE.BoxGeometry(1.16, TABLE_HEIGHT, 0.86).translate(0, TABLE_HEIGHT / 2, 0),
    new THREE.MeshStandardMaterial({ color: '#232427', roughness: 0.9 }),
  );
  pedestal.receiveShadow = true;
  rig.add(floor, floorRing, pedestal);

  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.66, 0.68, 72).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#f04e23', transparent: true, opacity: 0.9 }),
  );
  reticle.visible = false;
  rig.add(reticle);

  const info = textPlane(1.2, 0.76, 1200, 760);
  const back = textPlane(0.56, 0.13, 560, 130);
  back.mesh.userData.action = 'table';
  rig.add(info.mesh, back.mesh);

  // room signs and hit volumes live in the model, so they scale with it
  const signs = {};
  const hits = {};
  const overlay = new THREE.Group();
  overlay.visible = false;
  lab.group.add(overlay);
  for (const room of ROOMS) {
    const sign = textPlane(3.4, 1.0, 680, 200);
    sign.mesh.position.set((room.x0 + room.x1) / 2, 3.1, (room.z0 + room.z1) / 2);
    sign.mesh.userData.action = room.id;
    sign.mesh.renderOrder = 5;
    overlay.add(sign.mesh);
    signs[room.id] = sign;

    const w = room.x1 - room.x0 - 0.3;
    const d = room.z1 - room.z0 - 0.3;
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(w, 1.6, d),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    hit.position.set((room.x0 + room.x1) / 2, 0.82, (room.z0 + room.z1) / 2);
    hit.userData.action = room.id;
    hit.renderOrder = 2;
    overlay.add(hit);
    hits[room.id] = hit;
  }

  const fade = new THREE.Mesh(
    new THREE.SphereGeometry(0.4, 20, 12),
    new THREE.MeshBasicMaterial({ color: '#101112', side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false }),
  );
  fade.renderOrder = 999;
  fade.visible = false;
  camera.add(fade);

  /* ---------- drawing ---------- */

  function drawSigns() {
    for (const room of ROOMS) {
      const { ctx, canvas, texture } = signs[room.id];
      plate(ctx, canvas.width, canvas.height, state.hover === room.id ? accent() : null, 14);
      roomTag(ctx, 46, canvas.height / 2, room.no, room.name, accent(), 54);
      texture.needsUpdate = true;
    }
  }

  function drawBack() {
    const { ctx, canvas, texture } = back;
    plate(ctx, canvas.width, canvas.height, state.hover === 'table' ? accent() : null, 12);
    ctx.fillStyle = PAPER;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = `600 44px ${SANS}`;
    ctx.fillText('←  Back to the model', canvas.width / 2, canvas.height / 2 + 2);
    ctx.textAlign = 'left';
    texture.needsUpdate = true;
  }

  function drawInfo() {
    const { ctx, canvas, texture } = info;
    const W = canvas.width;
    const H = canvas.height;
    plate(ctx, W, H, null, 18);
    const pad = 70;
    ctx.textAlign = 'left';

    if (state.mode === 'room' && state.room) {
      const room = roomById[state.room];
      const copy = getCopy?.(room.id) || {};
      roomTag(ctx, pad, 104, room.no, room.name, accent(), 34);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = PAPER;
      ctx.font = `600 66px ${SANS}`;
      display(ctx, true);
      let y = wrap(ctx, copy.title || room.name, pad, 238, W - pad * 2, 76, 2);
      display(ctx, false);
      ctx.font = `500 40px ${SANS}`;
      y = wrap(ctx, copy.lead || '', pad, y + 16, W - pad * 2, 52, 3);
      ctx.fillStyle = MUTED;
      ctx.font = `400 32px ${SANS}`;
      wrap(ctx, copy.body || '', pad, y + 18, W - pad * 2, 46, 6);
      ctx.font = `400 26px ${MONO}`;
      ctx.fillStyle = MUTED;
      ctx.fillText('POINT AT ANOTHER ROOM TO MOVE THERE', pad, H - 60);
    } else {
      ctx.textBaseline = 'alphabetic';
      if (logo.complete && logo.naturalWidth) {
        const h = 120;
        ctx.drawImage(logo, pad, 56, (h * logo.naturalWidth) / logo.naturalHeight, h);
      }
      ctx.fillStyle = PAPER;
      ctx.font = `600 64px ${SANS}`;
      display(ctx, true);
      let y = wrap(ctx, 'Training you can walk into.', pad, 280, W - pad * 2, 74, 2);
      display(ctx, false);
      ctx.font = `500 40px ${SANS}`;
      y = wrap(ctx, 'This is a model of an XR Centre of Excellence — the kind of lab we design, equip and run.', pad, y + 14, W - pad * 2, 50, 3);
      ctx.fillStyle = MUTED;
      ctx.font = `400 34px ${SANS}`;
      wrap(ctx, 'Point at a room and pull the trigger, or pinch, to stand inside it at full size.', pad, y + 18, W - pad * 2, 46, 3);
    }
    texture.needsUpdate = true;
  }

  // The studio logo (white artwork) for the welcome panel.
  const logo = new Image();
  logo.onload = () => drawInfo();
  logo.src = logoUrl;

  function redraw() {
    drawSigns();
    drawBack();
    drawInfo();
  }

  /* ---------- placement ---------- */

  const head = { pos: new THREE.Vector3(0, 1.6, 0), yaw: 0 };
  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  function readHead(frame) {
    if (state.preview) {
      head.pos.copy(preview.origin);
      head.yaw = preview.baseYaw;
      return true;
    }
    const space = renderer.xr.getReferenceSpace();
    const pose = frame && space ? frame.getViewerPose(space) : null;
    if (!pose) return false;
    const p = pose.transform.position;
    const o = pose.transform.orientation;
    head.pos.set(p.x, p.y, p.z);
    tmpV.set(0, 0, -1).applyQuaternion(tmpQ.set(o.x, o.y, o.z, o.w));
    head.yaw = Math.atan2(-tmpV.x, -tmpV.z); // rotation about +Y that turns -Z into the gaze direction
    return true;
  }

  /** A point `forward` metres ahead of the visitor and `right` metres to their right, on the floor. */
  function ahead(forward, right = 0) {
    const s = Math.sin(head.yaw);
    const c = Math.cos(head.yaw);
    return tmpV.set(head.pos.x - s * forward + c * right, state.baseY, head.pos.z - c * forward - s * right).clone();
  }

  function facePanel(mesh, position, height) {
    mesh.position.set(position.x, state.baseY + height, position.z);
    mesh.lookAt(head.pos.x, state.baseY + height, head.pos.z);
  }

  /** Stand the 1:20 model on a surface at (x, surfaceY, z), its front turned by yaw. */
  function standModel(x, surfaceY, z, yaw) {
    world.rotation.set(0, yaw, 0);
    world.position.set(x, surfaceY + 0.75 * TABLE_SCALE + 0.002, z);
  }

  function toTable() {
    state.mode = 'table';
    state.room = null;
    lab.setFocus(null);
    stage.setWorldScale(TABLE_SCALE);
    reticle.visible = false;
    if (state.anchor) {
      // back to wherever the visitor put it
      standModel(state.anchor.x, state.anchor.y, state.anchor.z, state.anchor.yaw);
      pedestal.visible = false;
    } else {
      const at = ahead(TABLE_DISTANCE);
      standModel(at.x, state.baseY + TABLE_HEIGHT, at.z, head.yaw);
      pedestal.position.set(at.x, state.baseY, at.z);
      pedestal.rotation.y = head.yaw;
      pedestal.visible = state.kind === 'vr';
    }
    floor.position.set(head.pos.x, state.baseY, head.pos.z);
    floorRing.position.set(head.pos.x, state.baseY + 0.002, head.pos.z);
    facePanel(info.mesh, ahead(1.9), 1.62);
    info.mesh.visible = !state.overlay; // on a phone the page's own controls say this instead
    back.mesh.visible = false;
    for (const room of ROOMS) {
      signs[room.id].mesh.visible = true;
      signs[room.id].mesh.position.y = 3.1;
    }
    redraw();
    onChange?.(state);
  }

  /** Phone AR: let the model follow the surface being aimed at until the visitor taps. */
  function startPlacing() {
    if (!state.hitSource) return;
    if (state.mode === 'room') toTable();
    state.mode = 'placing';
    state.aim = null;
    setHover(null);
    onChange?.(state);
  }

  function updatePlacing(frame) {
    const space = renderer.xr.getReferenceSpace();
    const hit = frame && space ? frame.getHitTestResults(state.hitSource)[0] : null;
    const pose = hit?.getPose(space);
    if (!pose) return;
    const p = pose.transform.position;
    const yaw = Math.atan2(head.pos.x - p.x, head.pos.z - p.z); // front of the model towards the visitor
    state.aim = { x: p.x, y: p.y, z: p.z, yaw };
    standModel(p.x, p.y, p.z, yaw);
    reticle.position.set(p.x, p.y + 0.003, p.z);
    reticle.visible = true;
  }

  function confirmPlacing() {
    if (state.aim) state.anchor = state.aim;
    toTable();
  }

  function toRoom(id) {
    const room = roomById[id];
    if (!room) return;
    state.mode = 'room';
    state.room = id;
    lab.setFocus(null);
    stage.setWorldScale(1);

    // Turn the lab so the room's point of interest is where the visitor is already looking,
    // then slide it so the room's standing spot is under their feet.
    const [sx, sz] = room.stand;
    const [fx, fz] = room.face;
    const labYaw = Math.atan2(-(fx - sx), -(fz - sz));
    const turn = head.yaw - labYaw;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    world.rotation.set(0, turn, 0);
    world.position.set(head.pos.x - (sx * cos + sz * sin), state.baseY, head.pos.z - (-sx * sin + sz * cos));

    pedestal.visible = false;
    reticle.visible = false;
    info.mesh.visible = true;
    facePanel(info.mesh, ahead(1.6, 0.95), 1.5);
    facePanel(back.mesh, ahead(1.6, 0.95), 1.02);
    back.mesh.visible = true;
    for (const r of ROOMS) {
      signs[r.id].mesh.visible = r.id !== id;
      signs[r.id].mesh.position.y = 2.4;
    }
    redraw();
    onChange?.(state);
  }

  /** Dip to black around a change of scale, so the jump is not felt. */
  function transition(fn) {
    if (state.kind !== 'vr' || stage.calm) {
      fn();
      return;
    }
    state.afterFade = fn;
    state.fadeTarget = 1;
  }

  function activate(action) {
    if (!action) return;
    if (action === 'table') transition(toTable);
    else if (action !== state.room) transition(() => toRoom(action));
  }

  /* ---------- pointing ---------- */

  const raycaster = new THREE.Raycaster();
  const rayOrigin = new THREE.Vector3();
  const rayDir = new THREE.Vector3();

  function targets() {
    const list = [];
    for (const room of ROOMS) {
      if (room.id === state.room) continue;
      list.push(hits[room.id], signs[room.id].mesh);
    }
    if (back.mesh.visible) list.push(back.mesh);
    return list;
  }

  function pick(origin, direction) {
    raycaster.set(origin, direction);
    raycaster.far = 60;
    const hit = raycaster.intersectObjects(targets(), false)[0];
    return hit ? { action: hit.object.userData.action, distance: hit.distance } : null;
  }

  const controllers = [0, 1].map((i) => {
    const c = renderer.xr.getController(i);
    const ray = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: PAPER, transparent: true, opacity: 0.7 }),
    );
    ray.visible = false;
    c.add(ray);
    c.userData = { ray, connected: false, pointer: false, pending: 0 };
    c.addEventListener('connected', (e) => {
      c.userData.connected = true;
      c.userData.pointer = e.data?.targetRayMode === 'tracked-pointer';
      ray.visible = c.userData.pointer;
    });
    c.addEventListener('disconnected', () => {
      c.userData.connected = false;
      ray.visible = false;
    });
    // Poses for a fresh input (a pinch, a screen tap) arrive a frame after the event,
    // so the selection is resolved in the render loop rather than here.
    c.addEventListener('selectstart', () => (c.userData.pending = 0.5));
    c.addEventListener('squeezestart', () => (state.squeeze = true));
    scene.add(c);
    return c;
  });

  function setHover(action) {
    if (action === state.hover) return;
    state.hover = action;
    // At full size a glowing room volume would be a wall of colour, so only the table model lights up.
    const glow = state.mode === 'table' ? 0.16 : 0.04;
    for (const room of ROOMS) hits[room.id].material.opacity = room.id === action ? glow : 0;
    drawSigns();
    drawBack();
  }

  /* ---------- desktop preview ---------- */

  const preview = {
    origin: new THREE.Vector3(0, 1.6, 0),
    baseYaw: 0,
    yaw: 0,
    pitch: -0.42,
    mouse: new THREE.Vector2(0, 0),
    click: false,
  };

  function startPreview(target = 'table', kind = 'vr') {
    state.preview = true;
    begin(kind);
    preview.pitch = target === 'table' ? -0.42 : -0.08;
    const canvas = renderer.domElement;
    canvas.style.pointerEvents = 'auto';
    canvas.addEventListener('pointermove', (e) => {
      preview.mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    });
    canvas.addEventListener('click', () => (preview.click = true));
    readHead();
    if (target === 'table') toTable();
    else toRoom(target);
    state.placed = true;
  }

  /* ---------- session ---------- */

  function begin(kind) {
    state.kind = kind;
    state.placed = false;
    state.saved = { theme: stage.themeName, on: lab.state.on, focus: lab.state.focus, near: camera.near, far: camera.far, fov: camera.fov };
    stage.immersive = true;
    camera.clearViewOffset();
    camera.near = 0.05;
    camera.far = 150;
    if (state.preview) camera.fov = 68;
    camera.updateProjectionMatrix();

    if (kind === 'vr') {
      stage.setTheme('vr', true);
      scene.background = new THREE.Color(stage.theme.bg);
    }
    fade.visible = kind === 'vr';
    floor.visible = floorRing.visible = kind === 'vr';
    stage.ground.visible = false;
    lab.setDigital(true, { immediate: true });
    lab.setFocus(null);
    for (const hit of Object.values(hits)) hit.material.color.copy(stage.digitalColor);
    reticle.material.color.copy(stage.digitalColor);
    overlay.visible = true;
    rig.visible = state.preview; // in a headset, wait for the first pose before showing anything
    world.visible = state.preview;
    document.documentElement.classList.add('is-immersive');
    onChange?.(state);
  }

  function end() {
    const saved = state.saved;
    state.kind = null;
    state.mode = 'table';
    state.room = null;
    state.hover = null;
    state.hitSource?.cancel?.();
    state.hitSource = null;
    state.overlay = false;
    state.anchor = null;
    state.aim = null;
    reticle.visible = false;
    info.mesh.visible = true;
    stage.immersive = false;
    scene.background = null;
    rig.visible = false;
    overlay.visible = false;
    fade.visible = false;
    world.visible = true;
    stage.ground.visible = true;
    stage.setWorldScale(1);
    world.position.set(0, 0, 0);
    world.rotation.set(0, 0, 0);
    if (saved) {
      camera.near = saved.near;
      camera.far = saved.far;
      camera.fov = saved.fov;
      stage.setTheme(saved.theme, true);
      lab.setDigital(saved.on, { immediate: true });
      lab.setFocus(saved.focus);
    }
    camera.updateProjectionMatrix();
    stage.resetPageCamera();
    stage.resize();
    document.documentElement.classList.remove('is-immersive');
    onChange?.(state);
  }

  async function enter(kind, { overlayRoot } = {}) {
    if (!navigator.xr || renderer.xr.isPresenting) return;
    const mode = kind === 'ar' ? 'immersive-ar' : 'immersive-vr';
    const init = { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] };
    if (kind === 'ar') {
      init.optionalFeatures.push('hit-test');
      if (overlayRoot) {
        init.optionalFeatures.push('dom-overlay');
        init.domOverlay = { root: overlayRoot };
      }
    }
    const session = await navigator.xr.requestSession(mode, init);
    // Prefer a floor-level origin; fall back to head level on devices without one.
    let space = 'local-floor';
    state.baseY = 0;
    try {
      await session.requestReferenceSpace('local-floor');
    } catch {
      space = 'local';
      state.baseY = -1.6;
    }
    renderer.xr.setReferenceSpaceType(space);
    await renderer.xr.setSession(session);

    state.anchor = null;
    state.hitSource = null;
    state.overlay = kind === 'ar' && !!session.domOverlayState;
    if (kind === 'ar' && session.requestHitTestSource) {
      try {
        const viewer = await session.requestReferenceSpace('viewer');
        state.hitSource = await session.requestHitTestSource({ space: viewer });
      } catch {
        // no surface detection here: the model simply appears in front of the visitor
      }
    }
    session.addEventListener('end', end, { once: true });
    begin(kind);
  }

  function exit() {
    renderer.xr.getSession()?.end();
  }

  /* ---------- per-frame ---------- */

  stage.hooks.immersive = (dt, time, frame) => {
    if (!state.kind) return;
    const gotHead = readHead(frame);

    if (!state.placed) {
      if (!gotHead) return;
      toTable();
      // With surface detection and on-screen controls (a phone), start by choosing where it goes.
      if (state.hitSource && state.overlay) startPlacing();
      rig.visible = true;
      world.visible = true;
      state.placed = true;
    }

    if (state.mode === 'placing') updatePlacing(frame);

    if (state.preview) {
      preview.yaw = preview.baseYaw - preview.mouse.x * 0.6;
      camera.position.copy(preview.origin);
      camera.rotation.set(preview.pitch + preview.mouse.y * 0.3, preview.yaw, 0, 'YXZ');
      camera.updateMatrixWorld();
      raycaster.setFromCamera(preview.mouse, camera);
      const hit = raycaster.intersectObjects(targets(), false)[0];
      setHover(hit ? hit.object.userData.action : null);
      if (preview.click) {
        preview.click = false;
        activate(state.hover);
      }
    } else {
      let hover = null;
      for (const c of controllers) {
        const u = c.userData;
        if (!u.connected || !c.visible) continue;
        rayOrigin.setFromMatrixPosition(c.matrixWorld);
        rayDir.set(0, 0, -1).transformDirection(c.matrixWorld);
        const hit = pick(rayOrigin, rayDir);
        u.ray.scale.z = hit ? hit.distance : 4;
        if (hit && u.pointer && state.mode !== 'placing') hover = hit.action;
        if (u.pending > 0) {
          u.pending = 0;
          if (state.mode === 'placing') confirmPlacing();
          else activate(hit?.action);
        }
      }
      for (const c of controllers) if (c.userData.pending > 0) c.userData.pending -= dt;
      setHover(hover);
      if (state.squeeze) {
        state.squeeze = false;
        if (state.mode === 'room') activate('table');
      }
    }

    // signs turn to face the visitor
    const camPos = state.preview ? camera.position : head.pos;
    const local = world.worldToLocal(tmpV.copy(camPos));
    for (const room of ROOMS) {
      const m = signs[room.id].mesh;
      m.rotation.y = Math.atan2(local.x - m.position.x, local.z - m.position.z);
    }

    // fade
    if (state.fade !== state.fadeTarget) {
      const step = dt / 0.2;
      state.fade = state.fade < state.fadeTarget ? Math.min(state.fadeTarget, state.fade + step) : Math.max(state.fadeTarget, state.fade - step);
      if (state.fade === 1 && state.afterFade) {
        const fn = state.afterFade;
        state.afterFade = null;
        readHead(frame);
        fn();
        state.fadeTarget = 0;
      }
    }
    fade.material.opacity = state.fade;
  };

  document.fonts?.ready.then(redraw);

  async function supported() {
    const out = { vr: false, ar: false };
    if (!navigator.xr?.isSessionSupported) return out;
    try {
      out.vr = await navigator.xr.isSessionSupported('immersive-vr');
    } catch {}
    try {
      out.ar = await navigator.xr.isSessionSupported('immersive-ar');
    } catch {}
    return out;
  }

  return { state, supported, enter, exit, startPreview, startPlacing, backToTable: () => activate('table') };
}
