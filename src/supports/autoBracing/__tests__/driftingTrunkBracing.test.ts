import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAutoBracedSnapshot } from '../autoBrace';
import { createDefaultAutoBracingSettings } from '../settings';
import { createEmptySupportCollections } from '../../supportTypeRegistry';
import type { SupportState } from '../../types';

/**
 * A trunk that drifts sideways — a vertical leg up to `kinkZ`, then a straight
 * lean of `driftMm` in X up to `topZ` — is still a shaft a brace can join.
 *
 * The brace rise is solved from `dz = slope × plan distance at (z + dz)`. On a
 * vertical shaft that distance does not depend on dz and one step settles it;
 * on two shafts leaning the same way it swings between two values (5 → 0 → 5 mm
 * here), so the old three-step iteration ended on 0 and refused the brace. Every
 * tier above the bend was lost, and drifting forests had no lattice on the lean.
 */
function driftingForest(points: ReadonlyArray<readonly [number, number]>, kinkZ: number, topZ: number, driftMm: number): SupportState {
    const snapshot: SupportState = {
        ...createEmptySupportCollections(),
        selectedId: null,
        selectedCategory: null,
        hoveredId: null,
        hoveredCategory: 'none',
        interactionWarning: null,
    };
    points.forEach(([x, y], i) => {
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

const GRID_2x3 = [[0, 0], [5, 0], [10, 0], [0, 5], [5, 5], [10, 5]] as const;

function bracesOnLean(snapshot: SupportState) {
    return Object.values(snapshot.braces).filter((brace) => {
        const start = snapshot.knots[brace.startKnotId]!;
        const end = snapshot.knots[brace.endKnotId]!;
        return start.parentShaftId.startsWith('d') || end.parentShaftId.startsWith('d');
    });
}

/** Braces whose two ends both sit on the leaning segments. */
function bracesWhollyOnLean(snapshot: SupportState) {
    return Object.values(snapshot.braces).filter((brace) =>
        snapshot.knots[brace.startKnotId]!.parentShaftId.startsWith('d')
        && snapshot.knots[brace.endKnotId]!.parentShaftId.startsWith('d'));
}

test('trunks leaning the same way at 45° are braced on the lean, not only below the bend', () => {
    const result = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 10, 18, 8), createDefaultAutoBracingSettings());
    const onLean = bracesOnLean(result.snapshot);
    assert.ok(onLean.length > 0, `no brace joins the leaning part (${result.generatedBraceCount} braces in all)`);
});

/** Angle in degrees between a brace and a direction. */
function angleToDeg(start: { x: number; y: number; z: number }, end: { x: number; y: number; z: number }, axis: { x: number; y: number; z: number }): number {
    const b = { x: end.x - start.x, y: end.y - start.y, z: end.z - start.z };
    const cos = (b.x * axis.x + b.y * axis.y + b.z * axis.z) / (Math.hypot(b.x, b.y, b.z) * Math.hypot(axis.x, axis.y, axis.z));
    return Math.acos(Math.min(1, Math.max(-1, cos))) * 180 / Math.PI;
}

test('on a lean, the brace takes the target angle against the shaft, not the horizontal', () => {
    // Lean of 14 mm over 14 mm from a bend at 4 mm: the shaft rises at 45°,
    // along (1, 0, 1), and the 10 mm tier lands in the middle of it.
    const result = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 4, 18, 14), createDefaultAutoBracingSettings());
    const onLean = bracesWhollyOnLean(result.snapshot);
    assert.ok(onLean.length > 0);
    for (const brace of onLean) {
        const start = result.snapshot.knots[brace.startKnotId]!.pos;
        const end = result.snapshot.knots[brace.endKnotId]!.pos;
        // A 45° brace on a vertical trunk is 45° from the trunk; on the lean the
        // same brace is 45° from the leaning shaft.
        const angle = angleToDeg(start, end, { x: 1, y: 0, z: 1 });
        assert.ok(Math.abs(angle - 45) < 0.5, `brace is ${angle.toFixed(1)}° from the shaft instead of 45°`);
        // Level is allowed: on a 45° lean, 45° from the shaft is the horizontal.
        assert.ok(end.z >= start.z - 1e-6, 'a brace never descends from its low end');
    }
});

test('on a 45° lean the lattice is one horizontal brace and one vertical brace', () => {
    // 45° from a shaft at 45° is 0° and 90° from the plate: the square lattice
    // of a vertical forest, sheared along the lean.
    const result = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 4, 18, 14), createDefaultAutoBracingSettings());
    const onLean = bracesWhollyOnLean(result.snapshot).map((brace) => {
        const start = result.snapshot.knots[brace.startKnotId]!.pos;
        const end = result.snapshot.knots[brace.endKnotId]!.pos;
        return Math.atan2(Math.abs(end.z - start.z), Math.hypot(end.x - start.x, end.y - start.y)) * 180 / Math.PI;
    });
    assert.ok(onLean.some((deg) => deg < 0.5), `no horizontal brace on the lean (angles ${onLean.map((d) => d.toFixed(0)).join(', ')})`);
    assert.ok(onLean.some((deg) => deg > 89.5), `no vertical brace on the lean (angles ${onLean.map((d) => d.toFixed(0)).join(', ')})`);
});

test('a lean near the top, between the fixed tiers, is braced too', () => {
    // The router leans a trunk where it leaves the tip: vertical to 12 mm, then
    // 5.5 mm of 45° lean up to 17.5 mm. The default tiers (2 and 10 mm, every
    // 8 mm) never land on the lean, so it stayed bare however the angle was solved.
    const result = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 12, 17.5, 5.5), createDefaultAutoBracingSettings());
    const onLean = bracesWhollyOnLean(result.snapshot);
    assert.ok(onLean.length > 0, `no brace on the lean (${result.generatedBraceCount} braces in all)`);
    const leaningTrunks = new Set(onLean.flatMap((brace) => [
        result.snapshot.knots[brace.startKnotId]!.parentShaftId,
        result.snapshot.knots[brace.endKnotId]!.parentShaftId,
    ]));
    assert.equal(leaningTrunks.size, GRID_2x3.length, 'every leaning trunk is tied on its lean');
    for (const brace of onLean) {
        const start = result.snapshot.knots[brace.startKnotId]!.pos;
        const end = result.snapshot.knots[brace.endKnotId]!.pos;
        const angle = angleToDeg(start, end, { x: 1, y: 0, z: 1 });
        assert.ok(Math.abs(angle - 45) < 0.5, `brace is ${angle.toFixed(1)}° from the shaft instead of 45°`);
    }
});

test('every neighbour of a leaning shaft is reached, as on vertical trunks', () => {
    const vertical = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 4, 18, 0), createDefaultAutoBracingSettings());
    const leaning = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 4, 18, 14), createDefaultAutoBracingSettings());
    const pairs = (snapshot: SupportState) => new Set(Object.values(snapshot.braces).map((brace) => [
        snapshot.knots[brace.startKnotId]!.parentShaftId.slice(1),
        snapshot.knots[brace.endKnotId]!.parentShaftId.slice(1),
    ].sort().join('-')));
    for (const pair of pairs(vertical.snapshot)) {
        assert.ok(pairs(leaning.snapshot).has(pair), `pair ${pair} is braced when vertical but not when leaning`);
    }
});

test('a long lean from low on the trunk is braced along its length', () => {
    // Bend at 4 mm, then 14 mm of drift up to 18 mm: almost the whole trunk leans.
    const result = buildAutoBracedSnapshot(driftingForest(GRID_2x3, 4, 18, 14), createDefaultAutoBracingSettings());
    const highest = Math.max(...Object.values(result.snapshot.braces).map((brace) =>
        Math.max(result.snapshot.knots[brace.startKnotId]!.pos.z, result.snapshot.knots[brace.endKnotId]!.pos.z)));
    assert.ok(highest > 8, `braces stop at ${highest.toFixed(1)} mm on trunks 18 mm tall`);
});

test('vertical trunks are braced exactly as before', () => {
    const vertical = driftingForest(GRID_2x3, 10, 18, 0);
    const result = buildAutoBracedSnapshot(vertical, createDefaultAutoBracingSettings());
    for (const brace of Object.values(result.snapshot.braces)) {
        const start = result.snapshot.knots[brace.startKnotId]!.pos;
        const end = result.snapshot.knots[brace.endKnotId]!.pos;
        assert.ok(Math.abs(Math.abs(end.z - start.z) - Math.hypot(end.x - start.x, end.y - start.y)) < 0.05);
    }
    assert.ok(result.generatedBraceCount > 0);
});
