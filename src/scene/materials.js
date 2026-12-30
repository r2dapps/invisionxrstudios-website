import * as THREE from 'three';

/*
 * One colour rule runs through the whole model:
 * anything physical is plaster, anything digital is vermilion.
 */
export const THEMES = {
  light: {
    bg: '#f0ede6',
    plaster: '#f8f5ef',
    floor: '#e2ddd2',
    plinth: '#cbc5b8',
    figure: '#b3ada1',
    ink: '#222325',
    edge: '#55534e',
    edgeOpacity: 0.5,
    digital: '#f04e23',
    sky: '#ffffff',
    ground: '#cfc8ba',
    hemi: 2.1,
    sun: 2.0,
    shadow: 0.2,
  },
  dark: {
    bg: '#101112',
    plaster: '#4b4c51',
    floor: '#2d2e31',
    plinth: '#1b1c1e',
    figure: '#77787d',
    ink: '#dedbd4',
    edge: '#9a9892',
    edgeOpacity: 0.5,
    digital: '#ff5a36',
    sky: '#aab1c0',
    ground: '#151516',
    hemi: 1.5,
    sun: 2.6,
    shadow: 0.55,
  },
  // Inside a headset: a dim studio, brighter than the dark page so the model reads at arm's length.
  vr: {
    bg: '#131416',
    plaster: '#74757b',
    floor: '#3a3b40',
    plinth: '#242528',
    figure: '#b4afa5',
    ink: '#101112',
    edge: '#c4c1b9',
    edgeOpacity: 0.45,
    digital: '#ff5a36',
    sky: '#d3d8e2',
    ground: '#3c3c40',
    hemi: 1.9,
    sun: 2.2,
    shadow: 0.5,
  },
};

const c = (hex) => new THREE.Color(hex);

export function createMaterials() {
  const shared = {
    plaster: new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0 }),
    floor: new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }),
    plinth: new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }),
    figure: new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 }),
    ink: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0 }),
    edge: new THREE.LineBasicMaterial({ transparent: true }),
    shadow: new THREE.ShadowMaterial({ transparent: true }),
  };

  const digitalSets = [];

  /** Each room gets its own digital materials so rooms can fade independently. */
  function makeDigitalSet() {
    const set = {
      line: new THREE.LineBasicMaterial({ transparent: true }),
      solid: new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide }),
      fill: new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }),
      wire: new THREE.MeshBasicMaterial({ transparent: true, wireframe: true }),
    };
    for (const m of Object.values(set)) m.userData.digital = true; // lets exporters tell the digital layer from the physical one
    digitalSets.push(set);
    return set;
  }

  const tmp = new THREE.Color();
  const mix = (a, b, t) => tmp.lerpColors(c(a), c(b), t);
  const num = (a, b, t) => a + (b - a) * t;

  /** Blend between two themes (t = 0 → a, t = 1 → b). */
  function apply(a, b, t, lights) {
    shared.plaster.color.copy(mix(a.plaster, b.plaster, t));
    shared.floor.color.copy(mix(a.floor, b.floor, t));
    shared.plinth.color.copy(mix(a.plinth, b.plinth, t));
    shared.figure.color.copy(mix(a.figure, b.figure, t));
    shared.ink.color.copy(mix(a.ink, b.ink, t));
    shared.edge.color.copy(mix(a.edge, b.edge, t));
    shared.edge.opacity = num(a.edgeOpacity, b.edgeOpacity, t);
    shared.shadow.opacity = num(a.shadow, b.shadow, t);
    const digital = mix(a.digital, b.digital, t).clone();
    for (const set of digitalSets) {
      set.line.color.copy(digital);
      set.solid.color.copy(digital);
      set.fill.color.copy(digital);
      set.wire.color.copy(digital);
    }
    if (lights) {
      lights.hemi.color.copy(mix(a.sky, b.sky, t));
      lights.hemi.groundColor.copy(mix(a.ground, b.ground, t));
      lights.hemi.intensity = num(a.hemi, b.hemi, t);
      lights.sun.intensity = num(a.sun, b.sun, t);
    }
    return digital;
  }

  return { ...shared, makeDigitalSet, apply };
}
