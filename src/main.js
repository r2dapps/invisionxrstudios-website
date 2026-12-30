import { ROOMS, workstationsFor } from './scene/rooms.js';
import { site } from './site.config.js';

window.__ixr = true; // tells the inline fallback in index.html that the page script loaded

const root = document.documentElement;
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);

/* Where each room's tag and key-plan cell link to */
const ROOM_HREF = { vr: '#vr', ar: '#ar', twin: '#twin', class: '#learning', entry: '#coe' };

/* ------------------------------------------------------------------
   Things that work with or without WebGL
   ------------------------------------------------------------------ */

$('#year').textContent = new Date().getFullYear();

if (site.email && !site.email.endsWith('@example.com')) {
  const link = $('#footer-email');
  link.href = `mailto:${site.email}`;
  link.textContent = site.email;
}

// The full-page loader lifts once the model has drawn its first frame. It always plays long enough
// to be seen, and never holds the page for more than five seconds.
const boot = $('#boot');
let bootLifting = false;
function liftBoot() {
  if (bootLifting) return;
  bootLifting = true;
  setTimeout(() => {
    root.classList.add('booted');
    setTimeout(() => boot.remove(), 1500);
  }, Math.max(0, 1500 - performance.now()));
}
setTimeout(liftBoot, 5000);

// The headset switch sits above the key plan on wide screens and in the header on narrow ones.
const narrow = window.matchMedia('(max-width: 899px)');
function placeSwitch() {
  (narrow.matches ? $('.header-actions') : $('.viewer')).prepend($('#headset-switch'));
}
placeSwitch();
narrow.addEventListener('change', placeSwitch);

// Reveal each panel as it scrolls into view.
const reveal = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        e.target.classList.add('in');
        reveal.unobserve(e.target);
      }
    }
  },
  { threshold: 0.12 },
);
$$('.panel').forEach((p) => reveal.observe(p));

// Hide the fixed viewer controls once the footer arrives.
new IntersectionObserver(([e]) => document.body.classList.toggle('at-footer', e.isIntersecting), {
  rootMargin: '0px 0px -12% 0px',
}).observe($('.site-footer'));

/* Key plan: a small floor plan that doubles as section navigation */
const SVG = 'http://www.w3.org/2000/svg';
const keyplan = $('#keyplan');
const planCells = {};
for (const room of ROOMS) {
  const a = document.createElementNS(SVG, 'a');
  a.setAttribute('href', ROOM_HREF[room.id]);
  a.setAttribute('aria-label', `${room.no} ${room.name}`);
  const rect = document.createElementNS(SVG, 'rect');
  rect.setAttribute('x', room.x0);
  rect.setAttribute('y', room.z0);
  rect.setAttribute('width', room.x1 - room.x0);
  rect.setAttribute('height', room.z1 - room.z0);
  const text = document.createElementNS(SVG, 'text');
  text.setAttribute('x', (room.x0 + room.x1) / 2);
  text.setAttribute('y', (room.z0 + room.z1) / 2);
  text.textContent = room.no;
  a.append(rect, text);
  $('#keyplan-svg').append(a);
  planCells[room.id] = a;
}

/* Lab configurator */
const SECTOR_EXTRA = {
  academic: 'Learning platform and faculty certification',
  enterprise: 'Digital-twin server and enterprise device management',
  medical: 'Haptic surgical simulators and a 3D anatomy suite',
};
const SECTOR_NAME = { academic: 'a university', enterprise: 'an industrial training centre', medical: 'a healthcare simulation lab' };
const stationsInput = $('#stations');
const labSpec = () => {
  const stations = Number(stationsInput.value);
  const sector = $('input[name="sector"]:checked').value;
  return {
    stations,
    sector,
    workstations: workstationsFor(stations),
    extra: SECTOR_EXTRA[sector],
    eta: stations <= 20 ? '6–8 weeks' : '8–12 weeks',
  };
};

let stage = null;

function renderSpec() {
  const spec = labSpec();
  $('#stations-out').textContent = spec.stations;
  $('#bill').innerHTML = '';
  for (const line of [
    `${spec.stations} standalone 6DoF headsets`,
    `${spec.workstations} GPU workstations`,
    spec.extra,
  ]) {
    const li = document.createElement('li');
    li.textContent = line;
    $('#bill').append(li);
  }
  $('#eta').textContent = spec.eta;
  stage?.lab.setStations(spec.stations);
  stage?.lab.setSector(spec.sector);
  document.dispatchEvent(new Event('ixr:model-changed'));
}
stationsInput.addEventListener('input', renderSpec);
$$('input[name="sector"]').forEach((r) => r.addEventListener('change', renderSpec));
$('#lab-config').addEventListener('submit', (e) => e.preventDefault());

$('#use-spec').addEventListener('click', () => {
  const spec = labSpec();
  $('#f-topic').selectedIndex = 0;
  $('#f-message').value =
    `We are planning an XR lab for ${SECTOR_NAME[spec.sector]}.\n` +
    `Size: ${spec.stations} headset stations and ${spec.workstations} GPU workstations, plus ${spec.extra.toLowerCase()}.\n\n` +
    `What we want people to be able to do: `;
});

/* Enquiry form — composes an email in the visitor's own mail app */
const enquiry = $('#enquiry');
enquiry.addEventListener('submit', (e) => {
  e.preventDefault();
  const status = $('#form-status');
  const data = Object.fromEntries(new FormData(enquiry));
  const nameEl = $('#f-name');
  const emailEl = $('#f-email');
  const nameOk = data.name.trim().length > 0;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim());
  nameEl.setAttribute('aria-invalid', String(!nameOk));
  emailEl.setAttribute('aria-invalid', String(!emailOk));
  if (!nameOk || !emailOk) {
    status.textContent = !nameOk ? 'Add your name so we know who to reply to.' : 'That email address doesn’t look complete.';
    (!nameOk ? nameEl : emailEl).focus();
    return;
  }
  const subject = `Enquiry: ${data.topic}${data.org ? ` — ${data.org.trim()}` : ''}`;
  const body = [
    data.message.trim(),
    '',
    `Name: ${data.name.trim()}`,
    `Email: ${data.email.trim()}`,
    data.org ? `Organisation: ${data.org.trim()}` : null,
    `Interested in: ${data.topic}`,
  ]
    .filter((l) => l !== null)
    .join('\n');
  const href = `mailto:${site.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  window.location.href = href;
  status.innerHTML = '';
  status.append(
    'Your email app should have opened with the message ready to send. If it didn’t, write to ',
    Object.assign(document.createElement('a'), { href: `mailto:${site.email}`, textContent: site.email }),
    '.',
  );
});

/* Theme */
const themeToggle = $('#theme-toggle');
function setTheme(name, { save = false, immediate = false } = {}) {
  root.dataset.theme = name;
  themeToggle.setAttribute('aria-pressed', String(name === 'dark'));
  $('meta[name="theme-color"]').content = name === 'dark' ? '#101112' : '#f0ede6';
  stage?.setTheme(name, immediate);
  if (save) {
    try {
      localStorage.setItem('ixr-theme', name);
    } catch {}
  }
}
themeToggle.addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark', { save: true }));
themeToggle.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));

/* ------------------------------------------------------------------
   The model
   ------------------------------------------------------------------ */

// three.js and the scene are a separate download, so the text never waits for them.
async function startModel() {
  const [{ createStage }, { createXR }] = await Promise.all([import('./scene/stage.js'), import('./scene/xr.js')]);
  stage = createStage($('#stage'));
  const { lab } = stage;
  stage.calm = reducedMotion.matches;
  reducedMotion.addEventListener('change', (e) => (stage.calm = e.matches));
  stage.setTheme(root.dataset.theme === 'dark' ? 'dark' : 'light', true);
  renderSpec();

  /* Headset switch: turns the digital layer on and off */
  const headsetSwitch = $('#headset-switch');
  let headsetTouched = false;
  function setHeadset(on) {
    headsetSwitch.setAttribute('aria-checked', String(on));
    $('.switch-state', headsetSwitch).textContent = on ? 'On' : 'Off';
    lab.setDigital(on, { immediate: stage.calm });
  }
  headsetSwitch.addEventListener('click', () => {
    headsetTouched = true;
    setHeadset(headsetSwitch.getAttribute('aria-checked') !== 'true');
  });

  /* Room tags pinned to the model */
  const tagLayer = $('#room-tags');
  const tags = ROOMS.map((room) => {
    const a = document.createElement('a');
    a.className = 'room-tag';
    a.href = ROOM_HREF[room.id];
    a.tabIndex = -1;
    a.innerHTML = `<b>${room.no}</b><span>${room.name}</span>`;
    tagLayer.append(a);
    return { el: a, x: (room.x0 + room.x1) / 2, z: (room.z0 + room.z1) / 2 };
  });
  let tagOpacity = 0;

  /* Sections drive the camera */
  const shots = $$('[data-shot]').map((el) => ({ el, key: el.dataset.shot, room: el.dataset.room || null, top: 0, bottom: 0 }));
  function measure() {
    for (const s of shots) {
      const r = s.el.getBoundingClientRect();
      s.top = r.top + window.scrollY;
      s.bottom = r.bottom + window.scrollY;
    }
  }
  new ResizeObserver(measure).observe($('#main'));
  window.addEventListener('resize', measure);
  measure();

  const smooth = (t) => t * t * (3 - 2 * t);

  /** Which two shots the camera is between, and how far along. Each section holds its shot while it is being read. */
  function blend() {
    const vh = window.innerHeight;
    const y = window.scrollY + vh * 0.5;
    const margin = vh * 0.42;
    const holdStart = (s) => s.top + Math.min((s.bottom - s.top) / 2, margin);
    const holdEnd = (s) => s.bottom - Math.min((s.bottom - s.top) / 2, margin);
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      const next = shots[i + 1];
      if (y <= holdEnd(s) || !next) return { from: s, to: s, k: 0 };
      const start = holdStart(next);
      if (y < start) return { from: s, to: next, k: smooth((y - holdEnd(s)) / (start - holdEnd(s))) };
    }
    return { from: shots[0], to: shots[0], k: 0 };
  }

  let activeKey = null;
  function setActive(shot) {
    if (shot.key === activeKey) return;
    activeKey = shot.key;
    lab.setFocus(shot.room);
    for (const [id, cell] of Object.entries(planCells)) cell.classList.toggle('is-current', id === shot.room);
    keyplan.classList.toggle('all', shot.key === 'coe');
    const room = ROOMS.find((r) => r.id === shot.room);
    $('#keyplan-now').textContent = room ? `${room.no} ${room.name}` : shot.key === 'coe' ? 'The whole floor' : 'Overview';
    for (const link of $$('.site-nav a')) {
      const target = link.getAttribute('href');
      const on =
        (target === '#vr' && !!shot.room) || (target === '#coe' && shot.key === 'coe') || (target === '#contact' && shot.key === 'contact');
      if (on) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }

  stage.hooks.before = (dt) => {
    const b = blend();
    stage.setShot(b.from.key, b.to.key, b.k);
    const active = b.k < 0.5 ? b.from : b.to;
    setActive(active);

    // Tags are only useful when the whole floor is in view.
    const wantTags = !active.room && active.key !== 'contact' ? 1 : 0;
    tagOpacity += (wantTags - tagOpacity) * Math.min(1, dt * 6);
    const show = tagOpacity > 0.02;
    for (const t of tags) {
      if (!show) {
        t.el.style.visibility = 'hidden';
        continue;
      }
      const p = stage.project(t.x, 2.6, t.z);
      t.el.style.visibility = p.visible ? 'visible' : 'hidden';
      t.el.style.opacity = tagOpacity.toFixed(3);
      t.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, calc(-100% - 1.1rem))`;
    }
  };

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    stage.setPointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  });

  /* WebXR */
  const clean = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const xr = createXR(stage, {
    getCopy(id) {
      const el = $(`[data-room="${id}"]`);
      if (!el) return {};
      return { title: clean($('[data-xr="title"]', el)), lead: clean($('[data-xr="lead"]', el)), body: clean($('[data-xr="body"]', el)) };
    },
    onChange(state) {
      const live = !!state.kind && !state.preview;
      $('#immersive-bar').hidden = !live || state.overlay;
      // phone AR: on-screen hint and controls follow what the scene is doing
      $('#ar-overlay').hidden = !(live && state.overlay);
      if (state.overlay) {
        $('#ar-hint').textContent =
          state.mode === 'placing'
            ? 'Point at a table or the floor, then tap to put the model there.'
            : state.mode === 'room'
              ? 'You’re inside at full size. Tap another room’s sign to move there.'
              : 'Tap a room to stand inside it.';
        $('#ar-move').hidden = state.mode !== 'table' || !state.hitSource;
        $('#ar-back').hidden = state.mode !== 'room';
      }
      if (!state.kind) {
        // back on the page: restore whatever the visitor had chosen
        setTheme(root.dataset.theme === 'dark' ? 'dark' : 'light', { immediate: true });
        renderSpec();
      }
    },
  });

  const xrNote = $('#xr-note');
  const arButton = $('#xr-ar');
  const arOverlay = $('#ar-overlay');

  /** Show a button as working while something asynchronous starts. */
  async function busy(button, task) {
    if (button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    try {
      await task();
    } finally {
      button.removeAttribute('aria-busy');
    }
  }

  async function enterVR() {
    try {
      await xr.enter('vr');
    } catch (err) {
      console.warn(err);
      xrNote.textContent = 'The headset view couldn’t start on this device.';
    }
  }
  $('#xr-vr').addEventListener('click', (e) => busy(e.currentTarget, enterVR));
  $('#xr-header').addEventListener('click', (e) => busy(e.currentTarget, enterVR));
  $('#xr-exit').addEventListener('click', () => xr.exit());

  /*
   * AR, three ways:
   *   webxr     — Android Chrome and Quest: a live AR session in the page.
   *   quicklook — iPhone and iPad: the lab is written out as USDZ and handed to AR Quick Look.
   *   qr        — desktop: a QR code that opens the page on a phone.
   */
  let arMode = document.createElement('a').relList?.supports?.('ar') ? 'quicklook' : 'qr';

  async function enterAR() {
    arOverlay.hidden = false; // must be on the page when the session asks for it
    try {
      await xr.enter('ar', { overlayRoot: arOverlay });
    } catch (err) {
      console.warn(err);
      arOverlay.hidden = true;
      xrNote.textContent = 'AR couldn’t start on this device.';
    }
  }
  // Taps on the on-screen AR controls must not also count as taps on the scene.
  arOverlay.addEventListener('beforexrselect', (e) => e.preventDefault());
  $('#ar-exit').addEventListener('click', () => xr.exit());
  $('#ar-move').addEventListener('click', () => xr.startPlacing());
  $('#ar-back').addEventListener('click', () => xr.backToTable());

  let quickLookLink = null;
  document.addEventListener('ixr:model-changed', () => {
    if (quickLookLink) URL.revokeObjectURL(quickLookLink.href);
    quickLookLink = null;
  });
  async function openQuickLook() {
    if (!quickLookLink) {
      // capture the model as visitors see it with the headset on
      headsetTouched = true;
      setHeadset(true);
      lab.setDigital(true, { immediate: true });
      lab.update(0, 0, false);
      const { exportUSDZ } = await import('./scene/ar-export.js');
      const blob = await exportUSDZ(lab);
      quickLookLink = document.createElement('a');
      quickLookLink.rel = 'ar';
      quickLookLink.href = URL.createObjectURL(blob);
      quickLookLink.download = 'invision-xr-lab.usdz';
      quickLookLink.append(document.createElement('img')); // Safari only treats it as AR with an image inside
    }
    quickLookLink.click();
  }

  async function openQR() {
    const dialog = $('#ar-dialog');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const url = local ? site.url : location.origin + location.pathname;
    const holder = $('#ar-qr');
    if (holder.dataset.url !== url) {
      const { default: qrcode } = await import('qrcode-generator');
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      holder.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
      holder.dataset.url = url;
      $('#ar-url').textContent = url.replace(/^https?:\/\//, '');
    }
    dialog.showModal();
  }

  arButton.hidden = false;
  arButton.addEventListener('click', () =>
    busy(arButton, async () => {
      try {
        if (arMode === 'webxr') await enterAR();
        else if (arMode === 'quicklook') await openQuickLook();
        else await openQR();
      } catch (err) {
        console.warn(err);
        xrNote.textContent = 'AR couldn’t start on this device.';
      }
    }),
  );
  // close the dialog when the backdrop is clicked
  $('#ar-dialog').addEventListener('click', (e) => e.target === e.currentTarget && e.currentTarget.close());

  xr.supported().then(({ vr, ar }) => {
    $('#xr-vr').hidden = !vr;
    $('#xr-header').hidden = !vr;
    if (ar) arMode = 'webxr';
    if (vr) $('#see-work').hidden = true;
    if (vr) xrNote.textContent = 'Or step inside it at full size.';
    else if (arMode !== 'qr') xrNote.textContent = 'Or view it in AR, on the table in front of you.';
  });

  /* First frame, then the reveal: the digital layer switches on across the floor */
  const preview = params.get('xrpreview');
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      root.classList.add('stage-ready');
      liftBoot();
      if (preview) {
        root.classList.add('xr-preview');
        document.fonts.ready.then(() => xr.startPreview(preview, params.get('kind') === 'ar' ? 'ar' : 'vr'));
        return;
      }
      if (stage.calm) setHeadset(true);
      else setTimeout(() => !headsetTouched && setHeadset(true), 1100);
    }),
  );
}

startModel().catch((err) => {
  console.warn('The 3D model could not start; showing the page without it.', err);
  stage = null;
  root.classList.add('no-webgl');
  liftBoot();
});
