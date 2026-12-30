import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';

/*
 * iPhone and iPad have no WebXR, but Safari can open a USDZ file in AR Quick Look.
 * This takes a snapshot of the lab as it stands (stations, sector, theme) and
 * writes it as USDZ in the browser, so there is no model file to keep in sync.
 *
 * USDZ knows nothing about instancing, line drawings or unlit materials, so the
 * snapshot flattens everything into a handful of ordinary meshes:
 *   - instanced meshes are expanded,
 *   - the vermilion line work becomes thin bars,
 *   - unlit digital materials become emissive ones.
 */

const BAR = 0.03; // thickness of a line, in lab metres

function plain(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

/** The same faces again, facing the other way: USDZ has no double-sided materials. */
function backFaces(geo) {
  const g = geo.clone();
  const p = g.attributes.position.array;
  const n = g.attributes.normal.array;
  for (let i = 0; i < p.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const a = p[i + 3 + k];
      p[i + 3 + k] = p[i + 6 + k];
      p[i + 6 + k] = a;
      const b = n[i + 3 + k];
      n[i + 3 + k] = n[i + 6 + k];
      n[i + 6 + k] = b;
    }
  }
  for (let i = 0; i < n.length; i++) n[i] = -n[i];
  return g;
}

/** A three-sided bar from a to b. */
const barTemplate = new THREE.CylinderGeometry(BAR / 2, BAR / 2, 1, 3, 1, true).rotateX(Math.PI / 2);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const Z = new THREE.Vector3(0, 0, 1);

function barsFromLines(lineGeo, matrix, out) {
  const pos = lineGeo.attributes.position;
  for (let i = 0; i < pos.count; i += 2) {
    _a.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    _b.fromBufferAttribute(pos, i + 1).applyMatrix4(matrix);
    const length = _a.distanceTo(_b);
    if (length < 1e-4) continue;
    _mid.addVectors(_a, _b).multiplyScalar(0.5);
    _q.setFromUnitVectors(Z, _b.sub(_a).normalize());
    _m.compose(_mid, _q, _s.set(1, 1, length));
    out.push(plain(barTemplate).applyMatrix4(_m));
  }
}

export function buildSnapshot(lab, scale) {
  const source = lab.group;
  source.updateMatrixWorld(true);
  const toLab = new THREE.Matrix4().copy(source.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const inst = new THREE.Matrix4();

  // one bucket of geometry per look
  const buckets = new Map();
  const bucket = (key, make) => {
    if (!buckets.has(key)) buckets.set(key, { material: make(), geos: [] });
    return buckets.get(key).geos;
  };

  const digitalColor = new THREE.Color();
  const digital = (key, opacity = 1) =>
    bucket(key, () => {
      const m = new THREE.MeshStandardMaterial({ color: digitalColor, emissive: digitalColor, emissiveIntensity: 0.7, roughness: 0.6 });
      if (opacity < 1) {
        m.transparent = true;
        m.opacity = opacity;
      }
      return m;
    });

  const visit = (object) => {
    if (!object.visible) return;
    rel.multiplyMatrices(toLab, object.matrixWorld);

    if (object.isLineSegments) {
      // physical drafting edges are left out; the digital line work is the content
      if (object.material.userData.digital) {
        digitalColor.copy(object.material.color);
        barsFromLines(object.geometry, rel, digital('digital'));
      }
    } else if (object.isMesh) {
      const material = object.material;
      let target;
      let twoSided = false;
      if (material.isMeshStandardMaterial) {
        target = bucket(material.uuid, () => new THREE.MeshStandardMaterial({ color: material.color, roughness: material.roughness, metalness: 0 }));
      } else if (material.userData.digital) {
        digitalColor.copy(material.color);
        const faint = material.depthWrite === false; // the translucent fills
        target = faint ? digital('digital-fill', 0.22) : digital('digital');
        twoSided = !material.wireframe;
      }
      if (target) {
        const base = plain(object.geometry);
        const add = (matrix) => {
          const g = base.clone().applyMatrix4(matrix);
          target.push(g);
          if (twoSided) target.push(backFaces(g));
        };
        if (object.isInstancedMesh) {
          for (let i = 0; i < object.count; i++) {
            object.getMatrixAt(i, inst);
            add(inst.premultiply(rel));
          }
        } else {
          add(rel);
        }
      }
    }
    for (const child of object.children) visit(child);
  };
  visit(source);

  const root = new THREE.Group();
  for (const { material, geos } of buckets.values()) {
    if (!geos.length) continue;
    const merged = mergeVertices(mergeGeometries(geos), 1e-4);
    root.add(new THREE.Mesh(merged, material));
  }
  // Stand the model on its plinth (whose underside is 0.75 m below the lab floor) and shrink it to table size.
  root.position.y = 0.75 * scale;
  root.scale.setScalar(scale);
  const holder = new THREE.Group();
  holder.add(root);
  holder.updateMatrixWorld(true);
  return holder;
}

export async function exportUSDZ(lab, { scale = 1 / 20 } = {}) {
  const snapshot = buildSnapshot(lab, scale);
  const data = await new USDZExporter().parseAsync(snapshot, {
    quickLookCompatible: true,
    ar: { anchoring: { type: 'plane' }, planeAnchoring: { alignment: 'horizontal' } },
  });
  snapshot.traverse((o) => o.geometry?.dispose());
  return new Blob([data], { type: 'model/vnd.usdz+zip' });
}
