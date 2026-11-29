import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { initializeBVH, accelerateGeometry } from '../../../utils/bvh';
import { calculateSmartPlacementV3, type TentRouting } from '../SmartPlacementV3';
import { setSettings } from '../../Settings/state';
import { createDefaultSettings } from '../../Settings/types';
import type { Vec3 } from '../../types';

/**
 * Tent routing: for the lattice presets a trunk with no clear vertical drop is
 * one straight leg leaning up to the limit, from the socket to its root, rather
 * than a 45° diagonal and a drop; and a curtain lean, when given, is followed
 * even where the vertical would clear.
 */

const TIP_PROFILE = {
    type: 'disk' as const,
    contactDiameterMm: 0.4,
    bodyDiameterMm: 1.0,
    lengthMm: 2.5,
    penetrationMm: 0,
    diskThicknessMm: 0.1,
    maxStandoffMm: 0.35,
    standoffAngleThreshold: Math.PI / 4,
};

/** A plinth (x -12..12, y -8..8, z 0..2) under an arm whose underside is at z = 20. */
function plinthMesh(): THREE.Mesh {
    initializeBVH();
    const geometry = mergeGeometries([
        new THREE.BoxGeometry(24, 16, 2).translate(0, 0, 1),
        new THREE.BoxGeometry(8, 6, 28).translate(0, 0, 16),
        new THREE.BoxGeometry(32, 6, 3).translate(0, 0, 21.5),
    ])!;
    accelerateGeometry(geometry);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.updateMatrixWorld(true);
    return mesh;
}

function place(tipX: number, tent?: TentRouting) {
    const settings = createDefaultSettings();
    settings.grid.enabled = false;
    setSettings(settings);
    return calculateSmartPlacementV3({
        tipPos: { x: tipX, y: 0, z: 20 },
        tipNormal: { x: 0, y: 0, z: -1 },
        tipProfile: TIP_PROFILE,
        modelId: 'tent',
        mesh: plinthMesh(),
        rootsTopZ: 2,
    }, tent ? { tent } : undefined);
}

function leanDeg(a: Vec3, b: Vec3): number {
    return Math.atan2(Math.hypot(b.x - a.x, b.y - a.y), Math.abs(b.z - a.z)) * 180 / Math.PI;
}

/** Whether `p` lies on the line from `a` to `b`, within a hundredth of a millimetre. */
function onLine(p: Vec3, a: Vec3, b: Vec3): boolean {
    const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const ap = { x: p.x - a.x, y: p.y - a.y, z: p.z - a.z };
    const cross = {
        x: ab.y * ap.z - ab.z * ap.y,
        y: ab.z * ap.x - ab.x * ap.z,
        z: ab.x * ap.y - ab.y * ap.x,
    };
    return Math.hypot(cross.x, cross.y, cross.z) / Math.hypot(ab.x, ab.y, ab.z) < 0.01;
}

test('over the plinth, a tent trunk is one straight leg leaning no more than the limit', () => {
    const result = place(8, { maxLeanDeg: 30 });
    assert.equal(result.error, undefined);
    const socket = result.socketPos!;
    const base = { ...result.basePos!, z: 2 };
    const lean = leanDeg(socket, base);
    assert.ok(lean > 0.5 && lean <= 30 + 1e-6, `leg leans ${lean.toFixed(1)}°`);
    for (const joint of result.joints ?? []) {
        assert.ok(onLine(joint, socket, base), 'every joint sits on the straight leg');
    }
    // The root stands on the plate beside the plinth, not on it.
    assert.ok(Math.abs(base.x) > 12 || Math.abs(base.y) > 8, `root at (${base.x.toFixed(1)}, ${base.y.toFixed(1)}) is over the plinth`);
});

test('without tent routing the same contact keeps the diagonal and the drop', () => {
    const result = place(8);
    assert.equal(result.error, undefined);
    assert.equal(result.joints!.length, 1);
    const joint = result.joints![0];
    assert.ok(leanDeg(result.socketPos!, joint) > 30, 'the first leg is the steep diagonal');
    assert.ok(leanDeg(joint, { ...result.basePos!, z: 2 }) < 1, 'and the rest drops straight');
});

test('a contact with a clear vertical drop stands straight unless a curtain asks it to lean', () => {
    // x = 14.5 is past the plinth: the column below is clear.
    const straight = place(14.5, { maxLeanDeg: 30 });
    assert.equal(straight.error, undefined);
    assert.ok(leanDeg(straight.socketPos!, { ...straight.basePos!, z: 2 }) < 0.5, 'stands straight');

    const curtain = place(14.5, { maxLeanDeg: 30, curtain: { direction: { x: 1, y: 0 }, leanDeg: 20 } });
    assert.equal(curtain.error, undefined);
    const lean = leanDeg(curtain.socketPos!, { ...curtain.basePos!, z: 2 });
    assert.ok(Math.abs(lean - 20) < 0.5, `follows the curtain at ${lean.toFixed(1)}°`);
    assert.ok(curtain.basePos!.x > curtain.socketPos!.x, 'in the curtain direction');
});

test('a curtain lean past the limit is not followed', () => {
    const result = place(14.5, { maxLeanDeg: 30, curtain: { direction: { x: 1, y: 0 }, leanDeg: 40 } });
    assert.ok(leanDeg(result.socketPos!, { ...result.basePos!, z: 2 }) < 0.5, 'stands straight instead');
});
