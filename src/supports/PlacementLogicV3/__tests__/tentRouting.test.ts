import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { initializeBVH, accelerateGeometry } from '../../../utils/bvh';
import { calculateSmartPlacementV3, type SmartPlacementV3Context } from '../SmartPlacementV3';
import { setSettings } from '../../Settings/state';
import { createDefaultSettings } from '../../Settings/types';
import type { Vec3 } from '../../types';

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

function place(tipX: number, shaftClear?: SmartPlacementV3Context['shaftClear']) {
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
    }, { shaftClear });
}

function leanDeg(a: Vec3, b: Vec3): number {
    return Math.atan2(Math.hypot(b.x - a.x, b.y - a.y), Math.abs(b.z - a.z)) * 180 / Math.PI;
}

test('a lattice post stands upright and bends only above the plinth', () => {
    const result = place(8, () => true);
    assert.equal(result.error, undefined);
    assert.equal(result.joints?.length, 1);
    const bend = result.joints![0];
    const base = { ...result.basePos!, z: 2 };
    assert.ok(bend.z > base.z && bend.z < result.socketPos!.z);
    assert.equal(leanDeg(base, bend), 0);
    assert.ok(Math.abs(leanDeg(bend, result.socketPos!) - 45) < 0.05);
    assert.ok(Math.abs(base.x) > 12 || Math.abs(base.y) > 8);
});

test('an unobstructed lattice post needs no lateral member', () => {
    const result = place(14.5, () => true);
    assert.equal(result.error, undefined);
    assert.deepEqual(result.joints, []);
    assert.equal(leanDeg(result.socketPos!, { ...result.basePos!, z: 2 }), 0);
});

test('a blocked column is retried beside the existing shaft', () => {
    const clear = (a: Vec3, b: Vec3) => Math.min(a.z, b.z) > 2 || b.y > 4;
    const result = place(8, clear);
    assert.equal(result.error, undefined);
    assert.equal(result.joints?.length, 1);
    assert.ok(result.basePos!.y > 4);
    assert.equal(leanDeg(result.joints![0], { ...result.basePos!, z: 2 }), 0);
});

test('a fully occupied lattice route returns a collision', () => {
    assert.equal(place(8, () => false).error, 'COLLISION_WITH_MODEL');
});
