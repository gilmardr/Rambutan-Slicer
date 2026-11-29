import * as THREE from 'three';
import type { Vec3 } from '../types';

const EPS = 0.000001;

/** Shortest distance between segments PQ and RS. */
export function segmentToSegmentDistance(p: Vec3, q: Vec3, r: Vec3, s: Vec3): number {
    const d1 = { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z };
    const d2 = { x: s.x - r.x, y: s.y - r.y, z: s.z - r.z };
    const w = { x: p.x - r.x, y: p.y - r.y, z: p.z - r.z };
    const a = d1.x * d1.x + d1.y * d1.y + d1.z * d1.z;
    const e = d2.x * d2.x + d2.y * d2.y + d2.z * d2.z;
    const f = d2.x * w.x + d2.y * w.y + d2.z * w.z;
    let sc: number;
    let tc: number;
    if (a < EPS && e < EPS) return Math.hypot(w.x, w.y, w.z);
    if (a < EPS) {
        sc = 0;
        tc = THREE.MathUtils.clamp(f / e, 0, 1);
    } else {
        const c = d1.x * w.x + d1.y * w.y + d1.z * w.z;
        if (e < EPS) {
            tc = 0;
            sc = THREE.MathUtils.clamp(-c / a, 0, 1);
        } else {
            const b = d1.x * d2.x + d1.y * d2.y + d1.z * d2.z;
            const denom = a * e - b * b;
            sc = denom > EPS ? THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1) : 0;
            tc = (b * sc + f) / e;
            if (tc < 0) {
                tc = 0;
                sc = THREE.MathUtils.clamp(-c / a, 0, 1);
            } else if (tc > 1) {
                tc = 1;
                sc = THREE.MathUtils.clamp((b - c) / a, 0, 1);
            }
        }
    }
    return Math.hypot(
        p.x + d1.x * sc - (r.x + d2.x * tc),
        p.y + d1.y * sc - (r.y + d2.y * tc),
        p.z + d1.z * sc - (r.z + d2.z * tc),
    );
}
