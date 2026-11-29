import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAutoBracedSnapshot } from '../autoBrace';
import { createDefaultAutoBracingSettings } from '../settings';
import { createEmptySupportCollections } from '../../supportTypeRegistry';
import type { SupportState, Vec3 } from '../../types';

/**
 * A brace always stands at 45° to the trunk it ties: 45° from the plate on a
 * vertical trunk, and 45° from the shaft on a leaning one, in every preset.
 */

const GRID_2x3 = [[0, 0], [5, 0], [10, 0], [0, 5], [5, 5], [10, 5]] as const;

/** Vertical to `kinkZ`, then a straight lean of `driftMm` in X up to `topZ`. */
function forest(kinkZ: number, topZ: number, driftMm: number): SupportState {
    const snapshot: SupportState = {
        ...createEmptySupportCollections(),
        selectedId: null,
        selectedCategory: null,
        hoveredId: null,
        hoveredCategory: 'none',
        interactionWarning: null,
    };
    GRID_2x3.forEach(([x, y], i) => {
        snapshot.roots[`r${i}`] = {
            id: `r${i}`,
            modelId: 'm',
            transform: { pos: { x, y, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 } },
            diameter: 3,
            diskHeight: 0.5,
            coneHeight: 0.5,
        };
        snapshot.trunks[`t${i}`] = {
            id: `t${i}`,
            typeId: 'trunk',
            modelId: 'm',
            rootId: `r${i}`,
            segments: [
                { id: `v${i}`, diameter: 1, topJoint: { id: `jv${i}`, pos: { x, y, z: kinkZ }, diameter: 1.2 } },
                { id: `d${i}`, diameter: 1, topJoint: { id: `jd${i}`, pos: { x: x + driftMm, y, z: topZ }, diameter: 1.2 } },
            ],
        };
    });
    return snapshot;
}

function angleDeg(a: Vec3, b: Vec3, axis: Vec3): number {
    const v = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const cos = Math.abs(v.x * axis.x + v.y * axis.y + v.z * axis.z) / (Math.hypot(v.x, v.y, v.z) * Math.hypot(axis.x, axis.y, axis.z));
    return Math.acos(Math.min(1, cos)) * 180 / Math.PI;
}

/** Every brace whose two ends sit on the same kind of segment, with its angle to that segment. */
function braceAngles(snapshot: SupportState, leanAxis: Vec3) {
    return Object.values(snapshot.braces).flatMap((brace) => {
        const start = snapshot.knots[brace.startKnotId]!;
        const end = snapshot.knots[brace.endKnotId]!;
        const kinds = new Set([start.parentShaftId[0], end.parentShaftId[0]]);
        if (kinds.size !== 1) return [];
        const axis = kinds.has('d') ? leanAxis : { x: 0, y: 0, z: 1 };
        return [{ on: kinds.has('d') ? 'lean' : 'vertical', deg: angleDeg(start.pos, end.pos, axis) }];
    });
}

const PRESETS = [undefined, 'sculpture-lattice', 'fine-lattice'] as const;

for (const preset of PRESETS) {
    const label = preset ?? 'default bracing';

    test(`${label}: braces on vertical trunks stand at 45° to them`, () => {
        const result = buildAutoBracedSnapshot(forest(10, 20, 0), createDefaultAutoBracingSettings(),
            preset ? { sizingPreset: preset, modelIds: ['m'] } : undefined);
        const angles = braceAngles(result.snapshot, { x: 0, y: 0, z: 1 });
        assert.ok(angles.length > 0);
        for (const { deg } of angles) assert.ok(Math.abs(deg - 45) < 0.5, `brace at ${deg.toFixed(1)}° to the trunk`);
    });

    for (const [leanName, kinkZ, topZ, drift] of [['30°', 4, 18, 8.08], ['45°', 4, 18, 14], ['60°', 6, 14, 13.86]] as const) {
        test(`${label}: on a ${leanName} lean every brace stands at 45° to the shaft`, () => {
            const result = buildAutoBracedSnapshot(forest(kinkZ, topZ, drift), createDefaultAutoBracingSettings(),
                preset ? { sizingPreset: preset, modelIds: ['m'] } : undefined);
            const angles = braceAngles(result.snapshot, { x: drift, y: 0, z: topZ - kinkZ });
            for (const { on, deg } of angles) {
                assert.ok(Math.abs(deg - 45) < 0.5, `brace on the ${on} part at ${deg.toFixed(1)}° to its shaft`);
            }
        });
    }
}
