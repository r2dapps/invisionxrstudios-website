/*
 * The lab is modelled at 1:1 in metres, floor top at y = 0.
 * x runs west → east, z runs north → south (towards the page camera).
 * `stand` is where a visitor is placed in XR, `face` is what they look at.
 */
export const ROOMS = [
  { id: 'vr', no: '01', name: 'VR bay', x0: -9, x1: 1.5, z0: -6, z1: 1, stand: [0.9, 0.35], face: [-4, -2.3] },
  { id: 'ar', no: '02', name: 'AR bench', x0: -9, x1: -3, z0: 1, z1: 6, stand: [-4.2, 4.9], face: [-6.1, 3] },
  { id: 'twin', no: '03', name: 'Twin cell', x0: -3, x1: 4, z0: 1, z1: 6, stand: [2.9, 5.2], face: [0.5, 3.3] },
  { id: 'class', no: '04', name: 'Classroom', x0: 1.5, x1: 9, z0: -6, z1: 1, stand: [3.2, 0.4], face: [7.4, -2.4] },
  { id: 'entry', no: '05', name: 'Device dock', x0: 4, x1: 9, z0: 1, z1: 6, stand: [6.9, 5.1], face: [7.6, 2.8] },
];

/** GPU workstations needed for a given number of headset stations. */
export function workstationsFor(stations) {
  return Math.max(2, Math.ceil(stations / 4));
}
