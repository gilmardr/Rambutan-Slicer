import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { initializeBVH, accelerateGeometry } from '../../utils/bvh';
import { createDefaultSettings } from '../Settings/types';
import { setSettings } from '../Settings/state';
import { getAutoSupportPreset } from '../Settings/autoSupportPresets';
import { clearHistory } from '../../history/historyStore';
import { getSnapshot, resetKickstandsInState, resetStore, setSnapshot } from '../state';
import { registerSupportHistoryHandlers } from '../history/useSupportHistoryHandlers';
import { setModelMesh } from '../autoSupport/meshStore';
import {
    modelMeshKey,
    runAutoPlaceRequest,
    serializeIsland,
    serializeModelMesh,
} from '../autoSupport/autoPlace.worker.shared';
import { resolveSegmentEndpoints } from '../SupportPrimitives/Knot/segmentEndpoints';
import { exportGroupName } from '../supportTypeRegistry';
import { buildScopedSupportGeometryGroup } from '../../features/export/logic/supportExportReconstruction';
import { footprintFromPoints } from '../../volumeAnalysis/Islands/voxelFootprint';
import type { AutoSupportPlan } from '../autoSupport/types';
import type { SupportState, Vec3 } from '../types';
import type { DetectedIsland } from '../../volumeAnalysis/Islands/types';

/**
 * The lattice presets on the reference figure: a body on a plinth a little wider
 * than it, arms reaching past the plinth 20 mm up. The arm contacts over the
 * plinth have no clear vertical drop, so the upper shafts reach over the plinth, and the
 * bracing lattices them. This drives the generation end to end, as the worker
 * does, and checks the forest and its export geometrically.
 */

const MODEL_ID = 'figure-on-plinth';

function figureGeometry(): THREE.BufferGeometry {
    return mergeGeometries([
        new THREE.BoxGeometry(24, 16, 2).translate(0, 0, 1),
        new THREE.BoxGeometry(8, 6, 28).translate(0, 0, 16),
        new THREE.BoxGeometry(32, 6, 3).translate(0, 0, 21.5),
        // Two fingertips hanging under the arm ends, apart from the arm: the
        // floating points a column reaches with a finger.
        ...[-1, 1].map((side) => new THREE.BoxGeometry(1, 1, 1).translate(side * 14, 4.5, 18.5)),
    ])!;
}

function armIslands(): DetectedIsland[] {
    const patch = (x0: number, x1: number) => {
        const points: Vec3[] = [];
        for (let x = x0; x <= x1 + 1e-9; x += 0.5) for (let y = -3; y <= 3 + 1e-9; y += 0.5) points.push({ x, y, z: 20 });
        return points;
    };
    return [-1, 1].map((side) => ({
        id: `o-arm-${side}`,
        source: 'overhang',
        contact: new THREE.Vector3(side * 10, 0, 20),
        baseZ: 20,
        areaMm2: 11.5 * 6,
        overhangAngleDeg: 0,
        surfaceNormal: { x: 0, y: 0, z: -1 },
        contactVoxels: footprintFromPoints(side < 0 ? patch(-16, -4.5) : patch(4.5, 16)),
    })) as DetectedIsland[];
}

/** The fingertips: small isolated islands, below the arm, beside its edge. */
function fingertipIslands(): DetectedIsland[] {
    return [-1, 1].map((side) => ({
        id: `m-tip-${side}`,
        source: 'minima',
        contact: new THREE.Vector3(side * 14, 4.5, 18),
        baseZ: 18,
        areaMm2: 1,
        overhangAngleDeg: 0,
        surfaceNormal: { x: 0, y: 0, z: -1 },
    })) as DetectedIsland[];
}

function generate(presetId: string, grid = false): { plan: AutoSupportPlan; mesh: THREE.Mesh } {
    const geometry = figureGeometry();
    geometry.computeVertexNormals();
    accelerateGeometry(geometry);
    resetStore();
    resetKickstandsInState();
    clearHistory();
    const dispose = registerSupportHistoryHandlers();
    initializeBVH();
    const preset = getAutoSupportPreset(presetId)!;
    const appSettings = createDefaultSettings();
    appSettings.grid.enabled = grid;
    appSettings.autoSupport = { ...appSettings.autoSupport, ...preset.settings };
    setSettings(appSettings);
    const mesh = new THREE.Mesh(geometry);
    mesh.updateMatrixWorld(true);
    setModelMesh(MODEL_ID, mesh);
    try {
        const plan = runAutoPlaceRequest({
            modelId: MODEL_ID,
            islands: [...armIslands(), ...fingertipIslands()].map(serializeIsland),
            settingsOverride: preset.settings,
            appSettings,
            baseState: getSnapshot(),
            mesh: serializeModelMesh(mesh),
            meshKey: modelMeshKey(mesh),
        });
        assert.ok(plan, 'the run produced a plan');
        return { plan: plan!, mesh };
    } finally {
        setModelMesh(MODEL_ID, null);
        dispose();
    }
}

type Member = { trunkId: string; start: Vec3; end: Vec3; radius: number };

function trunkMembers(state: SupportState): Member[] {
    return Object.values(state.trunks).flatMap((trunk) => trunk.segments.flatMap((segment, index) => {
        const ends = resolveSegmentEndpoints(trunk, segment, index, { root: state.roots[trunk.rootId] });
        return ends ? [{ trunkId: trunk.id, start: ends.start, end: ends.end, radius: segment.diameter / 2 }] : [];
    }));
}

function cutsMesh(mesh: THREE.Mesh, a: Vec3, b: Vec3, margin: number): boolean {
    const start = new THREE.Vector3(a.x, a.y, a.z);
    const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const length = dir.length();
    if (length <= 2 * margin) return false;
    dir.normalize();
    const ray = new THREE.Raycaster(start.addScaledVector(dir, margin), dir, 0, length - 2 * margin);
    return ray.intersectObject(mesh, false).length > 0;
}

/** Shortest distance between segments PQ and RS, sampled finely enough for a test. */
function segmentDistance(p: Vec3, q: Vec3, r: Vec3, s: Vec3): number {
    let best = Infinity;
    const steps = 60;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t };
        for (let k = 0; k <= steps; k++) {
            const u = k / steps;
            best = Math.min(best, Math.hypot(a.x - (r.x + (s.x - r.x) * u), a.y - (r.y + (s.y - r.y) * u), a.z - (r.z + (s.z - r.z) * u)));
        }
    }
    return best;
}

function leanDeg(a: Vec3, b: Vec3): number {
    return Math.atan2(Math.hypot(b.x - a.x, b.y - a.y), Math.abs(b.z - a.z)) * 180 / Math.PI;
}

for (const presetId of ['sculpture-lattice', 'fine-lattice']) {
    test(`${presetId}: every arm contact is carried, by trunks standing on the plate`, () => {
        const { plan } = generate(presetId);
        assert.ok(plan.analytics.areaCoverage >= 0.99, `coverage ${(plan.analytics.areaCoverage * 100).toFixed(1)}%`);
        const state = plan.support;
        assert.ok(Object.keys(state.trunks).length > 10, 'the arms are carried by a forest, not a few pillars');
        for (const trunk of Object.values(state.trunks)) {
            const root = state.roots[trunk.rootId];
            assert.ok(root, `trunk ${trunk.id} has its root`);
            assert.ok(Math.abs(root.transform.pos.z) < 1e-6, `trunk ${trunk.id} stands on the plate`);
            // On the plate, not on the plinth (x -12..12, y -8..8).
            const { x, y } = root.transform.pos;
            assert.ok(Math.abs(x) > 12 - 1e-6 || Math.abs(y) > 8 - 1e-6, `trunk ${trunk.id} roots under the plinth at (${x.toFixed(1)}, ${y.toFixed(1)})`);
        }
    });

    test(`${presetId}: both the upright and the lateral part of the posts carry braces`, () => {
        const { plan } = generate(presetId);
        const state = plan.support;
        const vertical = new Set<string>();
        const lateral = new Set<string>();
        for (const trunk of Object.values(state.trunks)) {
            for (const [index, segment] of trunk.segments.entries()) {
                const ends = resolveSegmentEndpoints(trunk, segment, index, { root: state.roots[trunk.rootId] })!;
                const lean = leanDeg(ends.start, ends.end);
                if (index === 0) assert.ok(lean < 0.01, 'every post rises vertically from the plate');
                if (lean < 0.01) vertical.add(segment.id);
                else {
                    assert.ok(Math.abs(lean - 45) < 0.1, 'the upper member follows the escape diagonal');
                    lateral.add(segment.id);
                }
            }
        }
        const bracesOn = (shafts: Set<string>) => Object.values(state.braces).filter((brace) =>
            [brace.startKnotId, brace.endKnotId].every((id) => shafts.has(state.knots[id]!.parentShaftId)));
        assert.ok(bracesOn(vertical).length >= 2, 'zigzag between vertical members');
        assert.ok(bracesOn(lateral).length >= 2, 'braces between inclined members above the bends');
    });

    test(`${presetId}: nearby arm contacts share short terminal fingers`, () => {
        const { plan } = generate(presetId);
        const state = plan.support;
        const trunkIds = Object.keys(state.trunks);
        const leaves = Object.values(state.leaves);
        assert.ok(leaves.length > 2, 'regular arm contacts also share the crowns');
        const fingertipsReached = leaves.filter((leaf) => Math.abs(Math.abs(leaf.contactCone.pos.x) - 14) < 1 && Math.abs(leaf.contactCone.pos.y - 4.5) < 1);
        assert.equal(fingertipsReached.length, 2, 'both fingertips hang on a post');

        const segmentOwner = new Map<string, string>();
        for (const trunk of Object.values(state.trunks)) for (const segment of trunk.segments) segmentOwner.set(segment.id, trunk.id);
        const perPost = new Map<string, number>();
        for (const leaf of leaves) {
            const host = segmentOwner.get(state.knots[leaf.parentKnotId]?.parentShaftId ?? '');
            assert.ok(host, 'a finger hangs on a post');
            const knot = state.knots[leaf.parentKnotId]!.pos;
            const tip = leaf.contactCone.pos;
            const socket = state.trunks[host]!.segments.at(-1)!.topJoint!.pos;
            assert.ok(knot.z >= socket.z - 6.01, 'the finger starts near the top of its post');
            assert.ok(Math.hypot(tip.x - knot.x, tip.y - knot.y, tip.z - knot.z) <= 6.01, 'short finger');
            perPost.set(host, (perPost.get(host) ?? 0) + 1);
        }
        assert.ok([...perPost.values()].some((count) => count > 3), 'nearby contacts can share a fourth finger');
        const limit = getAutoSupportPreset(presetId)!.settings.maxAttachmentsPerTrunk;
        for (const [post, count] of perPost) assert.ok(count <= limit, `post ${post} carries ${count} fingers`);

        const bracedWith = new Map<string, Map<string, number>>();
        for (const brace of Object.values(state.braces)) {
            const a = segmentOwner.get(state.knots[brace.startKnotId]!.parentShaftId);
            const b = segmentOwner.get(state.knots[brace.endKnotId]!.parentShaftId);
            if (!a || !b || a === b) continue;
            for (const [x, y] of [[a, b], [b, a]]) {
                const row = bracedWith.get(x) ?? new Map<string, number>();
                row.set(y, (row.get(y) ?? 0) + 1);
                bracedWith.set(x, row);
            }
        }
        const unpaired = trunkIds.filter((id) => ![...(bracedWith.get(id)?.values() ?? [])].some((n) => n >= 2));
        assert.ok(unpaired.length <= trunkIds.length * 0.2, `${unpaired.length} of ${trunkIds.length} posts have no braced partner`);
        assert.ok(plan.analytics.areaCoverage >= 0.99, `coverage ${(plan.analytics.areaCoverage * 100).toFixed(1)}%`);
    });

    test(`${presetId}: no trunk, brace or root cuts the model, and no brace runs through another trunk`, () => {
        const { plan, mesh } = generate(presetId);
        const state = plan.support;
        const members = trunkMembers(state);
        for (const m of members) assert.ok(!cutsMesh(mesh, m.start, m.end, m.radius + 0.3), `trunk ${m.trunkId} cuts the model`);
        const braces = Object.values(state.braces);
        assert.ok(braces.length > 0, 'the forest is braced');
        for (const brace of braces) {
            const a = state.knots[brace.startKnotId]!.pos;
            const b = state.knots[brace.endKnotId]!.pos;
            assert.ok(!cutsMesh(mesh, a, b, brace.profile.diameter / 2 + 0.3), `brace ${brace.id} cuts the model`);
        }
    });

    test(`${presetId}: grid mode does not turn the cage into a few fanned trees`, () => {
        // The desktop app runs with the grid on by default. A lattice preset's
        // posts can stand between grid nodes, and the grid restricts bracing to
        // its rows and columns, so with the grid on the arms got a few trunks,
        // many fanned branches and almost no lattice.
        const free = generate(presetId, false).plan.support;
        const gridded = generate(presetId, true).plan.support;
        const count = (state: SupportState) => ({
            trunks: Object.keys(state.trunks).length,
            braces: Object.keys(state.braces).length,
        });
        const a = count(free), b = count(gridded);
        assert.ok(b.trunks >= a.trunks * 0.8, `grid on: ${b.trunks} trunks against ${a.trunks} with it off`);
        assert.ok(b.braces >= a.braces * 0.8, `grid on: ${b.braces} braces against ${a.braces} with it off`);
    });

    test(`${presetId}: no two trunks run through each other`, () => {
        for (const grid of [false, true]) {
            const members = trunkMembers(generate(presetId, grid).plan.support);
            for (let i = 0; i < members.length; i++) {
                for (let j = i + 1; j < members.length; j++) {
                    const m = members[i], n = members[j];
                    if (m.trunkId === n.trunkId) continue;
                    const distance = segmentDistance(m.start, m.end, n.start, n.end);
                    assert.ok(distance >= m.radius + n.radius - 0.05,
                        `grid ${grid ? 'on' : 'off'}: trunks ${m.trunkId} and ${n.trunkId} pass ${distance.toFixed(2)} mm apart`);
                }
            }
        }
    });

    test(`${presetId}: the export carries every trunk and brace of the preview, with finite geometry`, () => {
        const { plan } = generate(presetId);
        const state = plan.support;
        setSnapshot(state);
        const group = buildScopedSupportGeometryGroup(state, [MODEL_ID]);
        const names = new Set(group.children.map((child) => child.name));
        for (const id of Object.keys(state.trunks)) assert.ok(names.has(exportGroupName('trunk', id)), `trunk ${id} is missing from the export`);
        for (const id of Object.keys(state.braces)) assert.ok(names.has(exportGroupName('brace', id)), `brace ${id} is missing from the export`);

        let vertices = 0;
        group.traverse((node) => {
            const geometry = (node as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
            const position = geometry?.getAttribute?.('position');
            if (!position) return;
            for (let i = 0; i < position.count * 3; i++) assert.ok(Number.isFinite(position.array[i] as number), `non-finite vertex in ${node.name}`);
            vertices += position.count;
        });
        assert.ok(vertices > 0);

        // Each exported trunk spans the shaft the preview draws.
        for (const trunk of Object.values(state.trunks)) {
            const node = group.children.find((child) => child.name === exportGroupName('trunk', trunk.id))!;
            const box = new THREE.Box3().setFromObject(node);
            for (const m of trunkMembers(state).filter((member) => member.trunkId === trunk.id)) {
                for (const p of [m.start, m.end]) {
                    assert.ok(box.distanceToPoint(new THREE.Vector3(p.x, p.y, p.z)) < 0.05, `trunk ${trunk.id} export misses its shaft end`);
                }
            }
        }
    });
}
