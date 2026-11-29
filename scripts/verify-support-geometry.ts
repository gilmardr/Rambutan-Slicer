#!/usr/bin/env npx tsx
/**
 * Support geometry check.
 *
 * Runs the auto-support pipeline the worker uses (`runAutoPlaceRequest`) over the
 * synthetic corpus plus models that force leaning trunks, then checks the
 * committed forest geometrically, independently of the code that built it:
 *
 *   - braces on leaning shafts: how many leaning trunks get one, the brace angle
 *     against the shaft and against the plate (flagged under 30°)
 *   - braces that pass through a third shaft (3D, brace radius + shaft radius)
 *   - braces and shafts that cut into the model (ray tests along the member)
 *   - contact cones whose socket rim rises over their own contact
 *
 * Usage:
 *   node --import tsx --import ./scripts/test-unit/register.mjs scripts/verify-support-geometry.ts
 *   ... --only shelf-over-block --preset sculpture-lattice --grid
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { initializeBVH, accelerateGeometry } from '../src/utils/bvh';
import { createDefaultSettings } from '../src/supports/Settings/types';
import { setSettings } from '../src/supports/Settings/state';
import { clearHistory } from '../src/history/historyStore';
import { getSnapshot, resetKickstandsInState, resetStore } from '../src/supports/state';
import { registerSupportHistoryHandlers } from '../src/supports/history/useSupportHistoryHandlers';
import { setModelMesh } from '../src/supports/autoSupport/meshStore';
import {
    modelMeshKey,
    runAutoPlaceRequest,
    serializeIsland,
    serializeModelMesh,
    type AutoPlaceWorkerPayload,
} from '../src/supports/autoSupport/autoPlace.worker.shared';
import { getAutoSupportPreset } from '../src/supports/Settings/autoSupportPresets';
import { resolveSegmentEndpoints } from '../src/supports/SupportPrimitives/Knot/segmentEndpoints';
import { getFinalSocketPosition } from '../src/supports/SupportPrimitives/ContactCone';
import { SUPPORT_TYPES, SUPPORT_STATE_TYPES, contactEndpointsFor } from '../src/supports/supportTypeRegistry';
import { footprintFromPoints } from '../src/volumeAnalysis/Islands/voxelFootprint';
import { disposeEventLoopChannel } from '../src/utils/yieldToEventLoop';
import type { ContactCone } from '../src/supports/SupportPrimitives/ContactCone/types';
import type { Segment, SupportState, Vec3 } from '../src/supports/types';
import type { AutoSupportPlan } from '../src/supports/autoSupport/types';
import type { DetectedIsland } from '../src/volumeAnalysis/Islands/types';
import { SYNTHETIC_CORPUS, type CorpusEntry } from './bench-auto-support-corpus';

const LEAN_MIN_DEG = 2;
const SHALLOW_BRACE_DEG = 30;

function patch(x0: number, x1: number, y0: number, y1: number, step: number, z: number) {
    const points: { x: number; y: number; z: number }[] = [];
    for (let x = x0; x <= x1 + 1e-9; x += step) for (let y = y0; y <= y1 + 1e-9; y += step) points.push({ x, y, z });
    return points;
}

/** Models whose supports cannot all drop straight: a block stands under part of the overhang. */
const LEANING_CORPUS: CorpusEntry[] = [
    {
        name: 'shelf-over-block',
        exercises: 'a 30 x 20 mm shelf 20 mm up with a 9 mm block under one edge: the tips over the block lean out past it',
        geometry: () => mergeGeometries([
            new THREE.BoxGeometry(30, 20, 2).translate(0, 0, 21), // underside at z = 20
            new THREE.BoxGeometry(9, 20, 5).translate(-1.5, 0, 2.5), // x -6..3, z 0..5
            new THREE.BoxGeometry(2, 2, 15).translate(13, 0, 12.5), // a post on the free side
        ])!,
        islands: () => [{
            id: 'o-shelf',
            source: 'overhang',
            contact: new THREE.Vector3(0, 0, 20),
            baseZ: 20,
            areaMm2: 600,
            overhangAngleDeg: 0,
            surfaceNormal: { x: 0, y: 0, z: -1 },
            contactVoxels: footprintFromPoints(patch(-15, 15, -10, 10, 0.5, 20)),
        }] as DetectedIsland[],
    },
    {
        name: 'roof-over-wall',
        exercises: 'a roof whose middle sits over a wall 6 mm high: the tips over the wall lean both ways around it',
        geometry: () => mergeGeometries([
            new THREE.BoxGeometry(24, 16, 2).translate(0, 0, 19), // underside at z = 18
            new THREE.BoxGeometry(6, 16, 6).translate(0, 0, 3), // wall x -3..3, z 0..6
        ])!,
        islands: () => [{
            id: 'o-roof',
            source: 'overhang',
            contact: new THREE.Vector3(0, 0, 18),
            baseZ: 18,
            areaMm2: 384,
            overhangAngleDeg: 0,
            surfaceNormal: { x: 0, y: 0, z: -1 },
            contactVoxels: footprintFromPoints(patch(-12, 12, -8, 8, 0.5, 18)),
        }] as DetectedIsland[],
    },
    {
        name: 'figure-with-arms',
        exercises: 'a figure on a wide base: arms out to the sides 20 mm up, over a base plate wider than the arms, so no arm contact has a clear vertical drop (the reference case for tent routing)',
        geometry: () => mergeGeometries([
            new THREE.BoxGeometry(40, 30, 2).translate(0, 0, 1), // base x -20..20, y -15..15, z 0..2
            new THREE.BoxGeometry(8, 6, 28).translate(0, 0, 16), // body x -4..4, z 2..30
            new THREE.BoxGeometry(32, 6, 3).translate(0, 0, 21.5), // arms x -16..16, underside z = 20
        ])!,
        islands: () => [-1, 1].map((side) => ({
            id: `o-arm-${side < 0 ? 'left' : 'right'}`,
            source: 'overhang',
            contact: new THREE.Vector3(side * 10, 0, 20),
            baseZ: 20,
            areaMm2: 11.5 * 6,
            overhangAngleDeg: 0,
            surfaceNormal: { x: 0, y: 0, z: -1 },
            contactVoxels: footprintFromPoints(side < 0 ? patch(-16, -4.5, -3, 3, 0.5, 20) : patch(4.5, 16, -3, 3, 0.5, 20)),
        })) as DetectedIsland[],
    },
    {
        name: 'figure-on-plinth',
        exercises: 'the figure of the reference picture: a plinth a little wider than the body, arms reaching past it 20 mm up, so the arm contacts over the plinth lean out to the plate',
        geometry: () => mergeGeometries([
            new THREE.BoxGeometry(24, 16, 2).translate(0, 0, 1), // plinth x -12..12, y -8..8, z 0..2
            new THREE.BoxGeometry(8, 6, 28).translate(0, 0, 16), // body x -4..4, z 2..30
            new THREE.BoxGeometry(32, 6, 3).translate(0, 0, 21.5), // arms x -16..16, underside z = 20
        ])!,
        islands: () => [-1, 1].map((side) => ({
            id: `o-arm-${side < 0 ? 'left' : 'right'}`,
            source: 'overhang',
            contact: new THREE.Vector3(side * 10, 0, 20),
            baseZ: 20,
            areaMm2: 11.5 * 6,
            overhangAngleDeg: 0,
            surfaceNormal: { x: 0, y: 0, z: -1 },
            contactVoxels: footprintFromPoints(side < 0 ? patch(-16, -4.5, -3, 3, 0.5, 20) : patch(4.5, 16, -3, 3, 0.5, 20)),
        })) as DetectedIsland[],
    },
];

type Member = { ownerId: string; typeId: string; segmentId: string; start: Vec3; end: Vec3; radius: number };

function sub(a: Vec3, b: Vec3): Vec3 { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
function dot(a: Vec3, b: Vec3): number { return a.x * b.x + a.y * b.y + a.z * b.z; }
function len(a: Vec3): number { return Math.hypot(a.x, a.y, a.z); }

/** Shortest distance between segments PQ and RS. */
function segmentDistance(p: Vec3, q: Vec3, r: Vec3, s: Vec3): number {
    const d1 = sub(q, p), d2 = sub(s, r), w = sub(p, r);
    const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, w);
    let sN: number, tN: number;
    if (a < 1e-12 && e < 1e-12) return len(w);
    if (a < 1e-12) { sN = 0; tN = Math.min(1, Math.max(0, f / e)); }
    else {
        const c = dot(d1, w);
        if (e < 1e-12) { tN = 0; sN = Math.min(1, Math.max(0, -c / a)); }
        else {
            const b = dot(d1, d2), denom = a * e - b * b;
            sN = denom > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0;
            tN = (b * sN + f) / e;
            if (tN < 0) { tN = 0; sN = Math.min(1, Math.max(0, -c / a)); }
            else if (tN > 1) { tN = 1; sN = Math.min(1, Math.max(0, (b - c) / a)); }
        }
    }
    const cp = { x: p.x + d1.x * sN, y: p.y + d1.y * sN, z: p.z + d1.z * sN };
    const cq = { x: r.x + d2.x * tN, y: r.y + d2.y * tN, z: r.z + d2.z * tN };
    return len(sub(cp, cq));
}

function shaftMembers(state: SupportState): Member[] {
    const members: Member[] = [];
    for (const descriptor of SUPPORT_TYPES) {
        if (!descriptor.hasSegments) continue;
        const collection = (state as unknown as Record<string, Record<string, { id: string; segments?: Segment[]; rootId?: string }>>)[descriptor.location.key] ?? {};
        const knotField = descriptor.edges.find((edge) => edge.to === 'knots' && edge.ownership === 'hostedBy')?.field;
        for (const entity of Object.values(collection)) {
            const hostKnotId = knotField ? (entity as Record<string, unknown>)[knotField] : undefined;
            const hosts = {
                root: entity.rootId ? state.roots[entity.rootId] : undefined,
                hostKnot: typeof hostKnotId === 'string' ? state.knots[hostKnotId] : undefined,
            };
            (entity.segments ?? []).forEach((segment, index) => {
                const ends = resolveSegmentEndpoints(entity as never, segment, index, hosts as never);
                if (ends) members.push({ ownerId: entity.id, typeId: descriptor.id, segmentId: segment.id, start: ends.start, end: ends.end, radius: (segment.diameter ?? 0) / 2 });
            });
        }
    }
    return members;
}

function axisOf(member: Member): Vec3 {
    const up = member.end.z >= member.start.z;
    const v = up ? sub(member.end, member.start) : sub(member.start, member.end);
    const l = len(v) || 1;
    return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function leanDeg(member: Member): number {
    const axis = axisOf(member);
    return Math.atan2(Math.hypot(axis.x, axis.y), axis.z) * 180 / Math.PI;
}

/** Fraction of the member's length inside the mesh, from rays cast along it. */
function cutsModel(mesh: THREE.Mesh, a: Vec3, b: Vec3, endMarginMm: number): boolean {
    const start = new THREE.Vector3(a.x, a.y, a.z);
    const end = new THREE.Vector3(b.x, b.y, b.z);
    const dir = end.clone().sub(start);
    const length = dir.length();
    if (length <= 2 * endMarginMm) return false;
    dir.normalize();
    const raycaster = new THREE.Raycaster(start.clone().addScaledVector(dir, endMarginMm), dir, 0, length - 2 * endMarginMm);
    (raycaster as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
    return raycaster.intersectObject(mesh, false).length > 0;
}

function presetSettings(id: string) {
    const preset = getAutoSupportPreset(id);
    if (!preset) throw new Error(`unknown preset ${id}`);
    return preset.settings;
}

function runOne(entry: CorpusEntry, presetId: string, grid: boolean) {
    const geometry = entry.geometry();
    geometry.computeVertexNormals();
    accelerateGeometry(geometry);
    const islands = entry.islands ? entry.islands() : [];
    resetStore();
    resetKickstandsInState();
    clearHistory();
    const dispose = registerSupportHistoryHandlers();
    initializeBVH();
    const appSettings = createDefaultSettings();
    appSettings.grid.enabled = grid;
    appSettings.autoSupport = { ...appSettings.autoSupport, ...presetSettings(presetId) };
    setSettings(appSettings);
    const mesh = new THREE.Mesh(geometry);
    mesh.updateMatrixWorld(true);
    setModelMesh(entry.name, mesh);
    try {
        const payload: AutoPlaceWorkerPayload = {
            modelId: entry.name,
            islands: islands.map(serializeIsland),
            settingsOverride: presetSettings(presetId),
            appSettings,
            baseState: getSnapshot(),
            mesh: serializeModelMesh(mesh),
            meshKey: modelMeshKey(mesh),
        };
        const plan = runAutoPlaceRequest(payload);
        if (!plan) throw new Error(`no plan for ${entry.name}`);
        return { state: plan.support, mesh, plan };
    } finally {
        setModelMesh(entry.name, null);
        dispose();
    }
}

/**
 * What tent routing is meant to move: contacts that got no plate support, the
 * members that stand on the model instead of the plate, how far the trunks lean
 * end to end, whether leaning neighbours lean the same way, and the material.
 */
function tentMetrics(plan: AutoSupportPlan, state: SupportState) {
    const members = shaftMembers(state);
    const countOf = (typeId: string) => Object.keys((state as unknown as Record<string, Record<string, unknown>>)[
        SUPPORT_TYPES.find((d) => d.id === typeId)?.location.key ?? ''] ?? {}).length;
    const rejected = Object.values(plan.analytics.rejectionReasons).reduce((sum, n) => sum + (n ?? 0), 0);
    const cavityFallbacks = plan.analytics.placement?.cavityFallbacks.length ?? 0;

    // End-to-end lean of each trunk: from its lowest point to its highest.
    const trunks = new Map<string, Member[]>();
    for (const m of members) if (m.typeId === 'trunk') trunks.set(m.ownerId, [...(trunks.get(m.ownerId) ?? []), m]);
    const leans: { lean: number; base: Vec3; azimuth: number }[] = [];
    for (const list of trunks.values()) {
        const points = list.flatMap((m) => [m.start, m.end]);
        const base = points.reduce((lo, p) => (p.z < lo.z ? p : lo));
        const top = points.reduce((hi, p) => (p.z > hi.z ? p : hi));
        const run = Math.hypot(top.x - base.x, top.y - base.y);
        leans.push({ lean: Math.atan2(run, top.z - base.z) * 180 / Math.PI, base, azimuth: Math.atan2(top.y - base.y, top.x - base.x) });
    }
    const bucket = (lo: number, hi: number) => leans.filter((l) => l.lean >= lo && l.lean < hi).length;

    // Parallel curtains: each leaning trunk against its nearest leaning neighbour.
    const leaning = leans.filter((l) => l.lean > 5);
    const azimuthGaps: number[] = [];
    for (const l of leaning) {
        let nearest: typeof l | null = null;
        let best = Infinity;
        for (const o of leaning) {
            if (o === l) continue;
            const d = Math.hypot(o.base.x - l.base.x, o.base.y - l.base.y);
            if (d < best) { best = d; nearest = o; }
        }
        if (!nearest) continue;
        const diff = Math.abs(((nearest.azimuth - l.azimuth) * 180 / Math.PI + 540) % 360 - 180);
        azimuthGaps.push(diff + Math.abs(nearest.lean - l.lean));
    }
    azimuthGaps.sort((a, b) => a - b);
    const median = azimuthGaps.length ? azimuthGaps[Math.floor(azimuthGaps.length / 2)] : NaN;

    let volume = 0;
    for (const m of members) volume += Math.PI * m.radius * m.radius * len(sub(m.end, m.start));
    for (const brace of Object.values(state.braces)) {
        const a = state.knots[brace.startKnotId], b = state.knots[brace.endKnotId];
        if (!a || !b) continue;
        const r = (brace.profile?.diameter ?? 0.8) / 2;
        volume += Math.PI * r * r * len(sub(b.pos, a.pos));
    }

    return {
        coverage: plan.analytics.areaCoverage * 100,
        rejected,
        cavityFallbacks,
        trunks: countOf('trunk'),
        twigs: countOf('twig'),
        sticks: countOf('stick'),
        stumps: countOf('stump'),
        lean0: bucket(0, 2), lean10: bucket(2, 10), lean30: bucket(10, 30.5), leanOver: bucket(30.5, 91),
        neighbourMismatchDeg: median,
        volume,
    };
}

function check(state: SupportState, mesh: THREE.Mesh) {
    const members = shaftMembers(state);
    const bySegment = new Map(members.map((m) => [m.segmentId, m]));
    const braceable = new Set<string>(SUPPORT_TYPES.filter((d) => d.isAutoBraceable).map((d) => d.id));

    const leaning = members.filter((m) => braceable.has(m.typeId) && m.typeId !== 'kickstand' && leanDeg(m) > LEAN_MIN_DEG && len(sub(m.end, m.start)) > 2);
    const leaningOwners = new Set(leaning.map((m) => m.ownerId));
    const bracedLeanOwners = new Set<string>();

    let braces = 0, onLean = 0, shallow = 0, throughPost = 0, braceCuts = 0, off45 = 0;
    const toShaft: number[] = [], toPlate: number[] = [];
    let worstPlate = 90;
    for (const brace of Object.values(state.braces)) {
        const a = state.knots[brace.startKnotId], b = state.knots[brace.endKnotId];
        if (!a || !b) continue;
        braces++;
        const v = sub(b.pos, a.pos);
        const vl = len(v) || 1;
        const plate = Math.asin(Math.min(1, Math.abs(v.z) / vl)) * 180 / Math.PI;
        const ma = bySegment.get(a.parentShaftId), mb = bySegment.get(b.parentShaftId);
        const lean = [ma, mb].some((m) => m && leanDeg(m) > LEAN_MIN_DEG);
        if (lean) {
            onLean++;
            for (const m of [ma, mb]) if (m && leanDeg(m) > LEAN_MIN_DEG) bracedLeanOwners.add(m.ownerId);
            const axes = [ma, mb].filter(Boolean).map((m) => axisOf(m!));
            const mean = axes.reduce((s, x) => ({ x: s.x + x.x, y: s.y + x.y, z: s.z + x.z }), { x: 0, y: 0, z: 0 });
            const ml = len(mean) || 1;
            toShaft.push(Math.acos(Math.min(1, Math.abs(dot(v, mean)) / (vl * ml))) * 180 / Math.PI);
            toPlate.push(plate);
        }
        worstPlate = Math.min(worstPlate, plate);
        {
            // 45° to the trunk: against the low end shaft, the high end shaft,
            // or their mean (a brace between a vertical and a leaning part).
            // A shaft leaning under 2° is braced as a vertical one (the bracing's
            // own threshold), so the plate's normal is one of its axes too.
            const axes = [ma, mb].filter(Boolean).map((m) => axisOf(m!));
            if (axes.length === 2) axes.push({ x: axes[0].x + axes[1].x, y: axes[0].y + axes[1].y, z: axes[0].z + axes[1].z });
            if ([ma, mb].every((m) => !m || leanDeg(m) < 2)) axes.push({ x: 0, y: 0, z: 1 });
            const deviations = axes.map((axis) => Math.abs(Math.acos(Math.min(1, Math.abs(dot(v, axis)) / (vl * (len(axis) || 1)))) * 180 / Math.PI - 45));
            if (deviations.length > 0 && Math.min(...deviations) > 1) off45++;
        }
        if (plate < SHALLOW_BRACE_DEG) shallow++;
        const r = (brace.profile?.diameter ?? 0.8) / 2;
        for (const m of members) {
            if (m.segmentId === a.parentShaftId || m.segmentId === b.parentShaftId) continue;
            if (ma && m.ownerId === ma.ownerId) continue;
            if (mb && m.ownerId === mb.ownerId) continue;
            // A shaft fused to one of the joined ones (closer than the two radii
            // and a little) is touched by the brace end by construction.
            const joinedMembers = members.filter((j) => j.ownerId === ma?.ownerId || j.ownerId === mb?.ownerId);
            if (joinedMembers.some((j) => segmentDistance(j.start, j.end, m.start, m.end) < j.radius + m.radius + 0.3)) continue;
            // Only the span between the joints: a branch or leaf leaving the same
            // knot touches the brace end by construction.
            const trim = r + m.radius + 0.3;
            if (vl <= 2 * trim) continue;
            const u = { x: v.x / vl, y: v.y / vl, z: v.z / vl };
            const p = { x: a.pos.x + u.x * trim, y: a.pos.y + u.y * trim, z: a.pos.z + u.z * trim };
            const q = { x: b.pos.x - u.x * trim, y: b.pos.y - u.y * trim, z: b.pos.z - u.z * trim };
            if (segmentDistance(p, q, m.start, m.end) < r + m.radius - 0.05) { throughPost++; break; }
        }
        if (cutsModel(mesh, a.pos, b.pos, r + 0.2)) braceCuts++;
    }

    let shaftCuts = 0;
    for (const m of members) if (cutsModel(mesh, m.start, m.end, m.radius + 0.3)) shaftCuts++;

    let coneOverContact = 0;
    for (const descriptor of SUPPORT_STATE_TYPES) {
        const fields = contactEndpointsFor(descriptor.id as Parameters<typeof contactEndpointsFor>[0]).filter((e) => e.end === 'upper').map((e) => e.field);
        for (const entity of Object.values((state as unknown as Record<string, Record<string, Record<string, unknown>>>)[descriptor.location.key] ?? {})) {
            for (const field of fields) {
                const cone = entity[field] as ContactCone | undefined;
                if (!cone?.pos || !cone.normal || !cone.profile) continue;
                const socket = getFinalSocketPosition(cone);
                const lean = Math.hypot(cone.normal.x, cone.normal.y) / (len(cone.normal) || 1);
                if (socket.z + (cone.profile.bodyDiameterMm / 2) * lean > cone.pos.z + 0.01) coneOverContact++;
            }
        }
    }

    const stats = (xs: number[]) => xs.length ? `${Math.min(...xs).toFixed(0)}–${Math.max(...xs).toFixed(0)}°` : '–';
    return {
        trunks: Object.keys(state.trunks).length,
        leaningShafts: leaningOwners.size,
        leaningBraced: bracedLeanOwners.size,
        braces,
        onLean,
        toShaft: stats(toShaft),
        toPlate: stats(toPlate),
        shallow,
        worstPlate: braces ? worstPlate : NaN,
        throughPost,
        braceCuts,
        shaftCuts,
        coneOverContact,
        off45,
    };
}

/**
 * An orthographic three-quarter view of the model (grey, flat-shaded) and its
 * supports (shafts and braces as lines, braces darker), for looking at a forest
 * without the app. Painter's order: everything is drawn far to near.
 */
function renderSvg(state: SupportState, mesh: THREE.Mesh, title: string, view: { yawDeg: number; pitchDeg: number; slice?: [number, number] } = { yawDeg: -35, pitchDeg: 20 }): string {
    const yaw = view.yawDeg * Math.PI / 180;
    const pitch = view.pitchDeg * Math.PI / 180;
    // Keep only what stands in a y slab, so a side view shows one row of the forest.
    const inSlice = (...ps: Vec3[]) => !view.slice || ps.some((p) => p.y >= view.slice![0] && p.y <= view.slice![1]);
    const project = (p: Vec3) => {
        const x1 = p.x * Math.cos(yaw) - p.y * Math.sin(yaw);
        const y1 = p.x * Math.sin(yaw) + p.y * Math.cos(yaw);
        // Screen x, screen y (up), and depth (larger is nearer the viewer).
        return { sx: x1, sy: p.z * Math.cos(pitch) + y1 * Math.sin(pitch), depth: -y1 * Math.cos(pitch) + p.z * Math.sin(pitch) };
    };
    let scale = 1;
    type Item = { depth: number; svg: (map: (p: { sx: number; sy: number }) => string) => string };
    const items: Item[] = [];
    const light = new THREE.Vector3(-0.4, -0.6, 0.7).normalize();
    const position = (mesh.geometry as THREE.BufferGeometry).getAttribute('position');
    const index = (mesh.geometry as THREE.BufferGeometry).getIndex();
    const triangleCount = index ? index.count / 3 : position.count / 3;
    const vertex = (i: number) => {
        const k = index ? index.getX(i) : i;
        return { x: position.getX(k), y: position.getY(k), z: position.getZ(k) };
    };
    for (let t = 0; t < triangleCount; t++) {
        const [a, b, c] = [vertex(3 * t), vertex(3 * t + 1), vertex(3 * t + 2)];
        const n = new THREE.Vector3().crossVectors(
            new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z),
            new THREE.Vector3(c.x - a.x, c.y - a.y, c.z - a.z),
        ).normalize();
        const shade = Math.round(120 + 100 * Math.max(0, n.dot(light)));
        const pa = project(a), pb = project(b), pc = project(c);
        items.push({
            // In a side slice the model is a backdrop: drawn first, translucent.
            depth: view.slice ? -1e9 : (pa.depth + pb.depth + pc.depth) / 3,
            svg: (map) => `<polygon points="${map(pa)} ${map(pb)} ${map(pc)}" fill="rgb(${shade},${shade},${shade + 8})" fill-opacity="${view.slice ? 0.35 : 1}" stroke="rgb(${shade},${shade},${shade + 8})" stroke-opacity="${view.slice ? 0.35 : 1}" stroke-width="0.3"/>`,
        });
    }
    for (const member of shaftMembers(state)) {
        if (!inSlice(member.start, member.end)) continue;
        const pa = project(member.start), pb = project(member.end);
        const width = member.radius * 2;
        items.push({ depth: Math.max(pa.depth, pb.depth), svg: (map) => `<line x1="${map(pa).split(',')[0]}" y1="${map(pa).split(',')[1]}" x2="${map(pb).split(',')[0]}" y2="${map(pb).split(',')[1]}" stroke="#e8899a" stroke-width="${Math.max(1, width * scale).toFixed(1)}" stroke-linecap="round"/>` });
    }
    for (const brace of Object.values(state.braces)) {
        const a = state.knots[brace.startKnotId], b = state.knots[brace.endKnotId];
        if (!a || !b || !inSlice(a.pos, b.pos)) continue;
        const pa = project(a.pos), pb = project(b.pos);
        const width = brace.profile?.diameter ?? 0.8;
        items.push({ depth: Math.max(pa.depth, pb.depth) + 0.01, svg: (map) => `<line x1="${map(pa).split(',')[0]}" y1="${map(pa).split(',')[1]}" x2="${map(pb).split(',')[0]}" y2="${map(pb).split(',')[1]}" stroke="#c9566c" stroke-width="${Math.max(1, width * scale).toFixed(1)}" stroke-linecap="round"/>` });
    }
    // Bounds from the projected model and supports.
    const points: { sx: number; sy: number }[] = [];
    for (let t = 0; t < triangleCount * 3; t++) points.push(project(vertex(t)));
    for (const member of shaftMembers(state)) points.push(project(member.start), project(member.end));
    const minX = Math.min(...points.map((p) => p.sx)), maxX = Math.max(...points.map((p) => p.sx));
    const minY = Math.min(...points.map((p) => p.sy)), maxY = Math.max(...points.map((p) => p.sy));
    scale = 900 / Math.max(maxX - minX, maxY - minY);
    const pad = 30;
    const width = Math.ceil((maxX - minX) * scale + 2 * pad), height = Math.ceil((maxY - minY) * scale + 2 * pad + 24);
    const map = (p: { sx: number; sy: number }) => `${((p.sx - minX) * scale + pad).toFixed(1)},${((maxY - p.sy) * scale + pad + 24).toFixed(1)}`;
    items.sort((x, y) => x.depth - y.depth);
    return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
        `<rect width="100%" height="100%" fill="#14161a"/>`,
        `<text x="${pad}" y="20" fill="#cfd3da" font-family="sans-serif" font-size="14">${title}</text>`,
        ...items.map((item) => item.svg(map)),
        '</svg>',
    ].join('\n');
}

async function main() {
    const args = process.argv.slice(2);
    const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const only = value('--only')?.split(',');
    const presets = value('--preset')?.split(',') ?? ['medium', 'sculpture-lattice', 'fine-lattice'];
    const grids = args.includes('--grid') ? [true] : args.includes('--no-grid') ? [false] : [false, true];
    const entries = [...SYNTHETIC_CORPUS, ...LEANING_CORPUS].filter((e) => !only || only.includes(e.name));

    const original = { log: console.log, info: console.info, warn: console.warn };
    const rows: string[] = [];
    const tentRows: string[] = [];
    const header = 'model              preset             grid  trunks lean  lean+brace braces onLean toShaft  toPlate  <30°  minPlate thruPost braceCut shaftCut coneOver off45';
    for (const preset of presets) for (const grid of grids) for (const entry of entries) {
        console.log = () => {}; console.info = () => {}; console.warn = () => {};
        let line: string;
        try {
            const { state, mesh, plan } = runOne(entry, preset, grid);
            const r = check(state, mesh);
            if (args.includes('--tent')) {
                const t = tentMetrics(plan, state);
                tentRows.push([
                    entry.name.padEnd(18), preset.padEnd(18), (grid ? 'on' : 'off').padEnd(5),
                    t.coverage.toFixed(1).padEnd(6), String(t.rejected).padEnd(5), String(t.cavityFallbacks).padEnd(6),
                    String(t.trunks).padEnd(6), String(t.twigs).padEnd(5), String(t.sticks).padEnd(6), String(t.stumps).padEnd(6),
                    `${t.lean0}/${t.lean10}/${t.lean30}/${t.leanOver}`.padEnd(16),
                    (Number.isNaN(t.neighbourMismatchDeg) ? '–' : `${t.neighbourMismatchDeg.toFixed(0)}°`).padEnd(9),
                    t.volume.toFixed(0),
                ].join(' '));
            }
            const svgDir = value('--svg');
            if (svgDir) {
                const base = `${entry.name}-${preset}-${grid ? 'grid' : 'free'}`;
                const label = `${entry.name} · ${preset} · grid ${grid ? 'on' : 'off'}`;
                writeFileSync(join(svgDir, `${base}.svg`), renderSvg(state, mesh, label));
                writeFileSync(join(svgDir, `${base}-side.svg`), renderSvg(state, mesh, `${label} · side, y 0–3 mm`, { yawDeg: 0, pitchDeg: 0, slice: [0, 3] }));
            }
            line = [
                entry.name.padEnd(18), preset.padEnd(18), (grid ? 'on' : 'off').padEnd(5),
                String(r.trunks).padEnd(6), String(r.leaningShafts).padEnd(5), String(r.leaningBraced).padEnd(10),
                String(r.braces).padEnd(6), String(r.onLean).padEnd(6), r.toShaft.padEnd(8), r.toPlate.padEnd(8),
                String(r.shallow).padEnd(5), (Number.isNaN(r.worstPlate) ? '–' : `${r.worstPlate.toFixed(0)}°`).padEnd(8),
                String(r.throughPost).padEnd(8), String(r.braceCuts).padEnd(8), String(r.shaftCuts).padEnd(8), String(r.coneOverContact).padEnd(8), String(r.off45),
            ].join(' ');
        } catch (error) {
            line = `${entry.name.padEnd(18)} ${preset.padEnd(18)} ${grid ? 'on' : 'off'}   ERROR ${(error as Error).message}`;
        } finally {
            Object.assign(console, original);
        }
        rows.push(line);
        process.stderr.write(`  ${entry.name} ${preset} grid=${grid}\n`);
    }
    console.log(header);
    console.log('-'.repeat(header.length));
    for (const row of rows) console.log(row);
    if (tentRows.length > 0) {
        const tentHeader = 'model              preset             grid  cover% rej   cavity trunks twigs sticks stumps lean 0/≤10/≤30/>30 neighbour volume';
        console.log(`\n${tentHeader}`);
        console.log('-'.repeat(tentHeader.length));
        for (const row of tentRows) console.log(row);
    }
    disposeEventLoopChannel();
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
