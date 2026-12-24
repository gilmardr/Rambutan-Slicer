import * as THREE from 'three';

import { pushSupportHistory } from '@/supports/history/supportHistory';
import { getSettings } from '../Settings/state';
import { getLatticeProfile } from '../autoSupport/latticeProfiles';
import {
    SUPPORT_AUTO_BRACE_REPLACE,
    type SupportReplaceStatePayload,
} from '../history/actionTypes';
import { cloneSupportState, getSnapshot, removeSupportEntities, setSnapshot } from '../state';
import {
    calculateKnotPositionOnSegmentFromT,
} from '../SupportPrimitives/Knot/knotUtils';
import { snapToGridIndex } from '../PlacementLogic/Grid/gridMath';
import { JOINT_DIAMETER_OFFSET_MM } from '../constants';
import { normalizeAxisAngleRad, axisSeparationDeg, hasQualifiedTwoAxisBracing } from './twoAxisDetection';
import type {
    Brace,
    Branch,
    Knot,
    Segment,
    SupportState,
    Trunk,
    Vec3,
} from '../types';
import {
    AUTO_BRACING_HARD_RULES,
    normalizeAutoBracingSettings,
    type AutoBracingSettings,
} from './settings';
import { partitionSupportsWithVoronoi } from './voronoiPartitioning';
import { applyInitialPattern } from './initialPattern';
import { applyRepeatingPattern } from './repeatingPattern';
import { runZigZagChain } from './zigzagChain';
import { buildBraceProfile } from './braceDiameter';
import type { KickstandBuildResult } from '../SupportTypes/Kickstand/types';
import { generateLateralStabilisers, getSupportTypeDescriptor, parsePrefixedSegmentId, isAutoBraceableShaftType, isLateralStabiliserType, lateralStabiliserTypes, spanKnotHostType, SUPPORT_TYPES, type SupportCollectionKey, type SupportEdge, type SupportTypeDescriptor, type SupportTypeId } from '../supportTypeRegistry';
import { resolveSegmentEndpoints } from '../SupportPrimitives/Knot/segmentEndpoints';
import { linePassesMeshClearance } from './meshClearance';
import { segmentToSegmentDistance } from '../geometry/segmentDistance';
import { SpatialHashGrid2D } from '@/volumeAnalysis/Islands/spatialHashGrid2D';

const EPS = 0.000001;
/** The types auto-bracing samples. Derived, so a ninth type joins by declaring it. */
type SidebarPanel = SupportTypeId;

function maxHorizontalRunFromBraceLen(maxBraceLenMm: number): number {
    return maxBraceLenMm;
}

const BRACE_RISE_SCAN_STEP_MM = 0.25;

/** Links in one truss chain at most: a 200 mm post at 1 mm links is the worst. */
const TRUSS_CHAIN_MAX_LINKS = 400;
/** How far a chain climbs to look again when no link lands where it stands. */
const TRUSS_CHAIN_RETRY_STEP_MM = 0.5;
/** Consecutive failed heights before a chain gives up. */
const TRUSS_CHAIN_MAX_MISSES = 8;

/**
 * Braces each pair as one continuous truss, a Warren chain: each link starts on
 * the post the one before it landed on, at the height it landed, and runs to
 * the other post at the target angle to the shafts. Between vertical posts the
 * links rise one spacing each and zigzag; on a 45° lean, 45° from the shafts is
 * level one way and upright the other, so the links alternate a level and an
 * upright member. A height no link fits from is climbed past in small steps,
 * first trying the link the other way round, so the chain survives an
 * obstruction instead of stopping under it.
 */
function runContinuousTrussChains(
    edges: ReadonlyArray<{ a: SupportSample; b: SupportSample }>,
    startZ: number,
    maxZ: number,
    place: (
        low: SupportSample,
        high: SupportSample,
        section: 'initial' | 'repeating',
        atZ: number,
        minRiseMm?: number,
    ) => number | null,
): void {
    edges.forEach((edge, edgeIndex) => {
        // Neighbouring chains start from opposite ends, so they mirror.
        let low = edgeIndex % 2 === 0 ? edge.a : edge.b;
        let high = edgeIndex % 2 === 0 ? edge.b : edge.a;
        let z = startZ;
        let section: 'initial' | 'repeating' = 'initial';
        let misses = 0;
        let levelLinks = 0;
        for (let link = 0; link < TRUSS_CHAIN_MAX_LINKS && z < maxZ && misses < TRUSS_CHAIN_MAX_MISSES; link++) {
            let landedZ = place(low, high, section, z);
            if (landedZ === null && section === 'initial') {
                // Before the chain has a link, the other way round from the same
                // height. Once it runs, the way round is the chain's own: the
                // reverse would only repeat the link just placed.
                landedZ = place(high, low, section, z);
                if (landedZ !== null) [low, high] = [high, low];
            }
            if (landedZ === null) {
                z += TRUSS_CHAIN_RETRY_STEP_MM;
                misses++;
                continue;
            }
            misses = 0;
            section = 'repeating';
            // Two level links in a row would shuttle between the posts without
            // climbing: step up instead.
            levelLinks = landedZ <= z + EPS ? levelLinks + 1 : 0;
            z = levelLinks >= 2 ? landedZ + TRUSS_CHAIN_RETRY_STEP_MM : landedZ;
            if (levelLinks >= 2) levelLinks = 0;
            [low, high] = [high, low];
        }
    });
}
/** A shaft leaning less than this off vertical is braced as a vertical one. */
const SHAFT_LEAN_MIN_DEG = 2;
/** Past the two radii, how far from each joint a crossing stops counting. */
const BRACE_JOINT_TRIM_MM = 0.3;
/** An overlap this small grazes a shaft rather than running through it: one
 *  pixel at 0.05 mm XY resolution. */
const BRACE_GRAZE_TOLERANCE_MM = 0.05;

/** One shaft segment a brace must keep clear of, with its plan-and-height box. */
type ShaftObstacle = {
    supportId: string;
    start: Vec3;
    end: Vec3;
    radiusMm: number;
    min: Vec3;
    max: Vec3;
};

function shaftObstacles(samples: readonly SupportSample[]): ShaftObstacle[] {
    return samples.flatMap((sample) => sample.segments.map((segment) => {
        const radiusMm = Math.max(0, segment.diameterMm ?? 0) / 2;
        return {
            supportId: sample.supportId,
            start: segment.start,
            end: segment.end,
            radiusMm,
            min: {
                x: Math.min(segment.start.x, segment.end.x) - radiusMm,
                y: Math.min(segment.start.y, segment.end.y) - radiusMm,
                z: Math.min(segment.start.z, segment.end.z) - radiusMm,
            },
            max: {
                x: Math.max(segment.start.x, segment.end.x) + radiusMm,
                y: Math.max(segment.start.y, segment.end.y) + radiusMm,
                z: Math.max(segment.start.z, segment.end.z) + radiusMm,
            },
        };
    }));
}


/**
 * Whether a brace from `a` to `b` runs through a shaft other than the two it
 * joins: closer than the two radii between axes anywhere along its span. The
 * span is measured between the joints, since a branch or leaf leaving the same
 * knot touches the brace end by construction.
 */
function braceRunsThroughOtherShaft(
    a: Vec3,
    b: Vec3,
    braceRadiusMm: number,
    obstacles: readonly ShaftObstacle[],
    joinedIds: ReadonlySet<string>,
): boolean {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (length < EPS) return false;
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length };
    const lo = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) };
    const hi = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) };
    const joined = obstacles.filter((obstacle) => joinedIds.has(obstacle.supportId));
    for (const obstacle of obstacles) {
        if (joinedIds.has(obstacle.supportId)) continue;
        const reach = braceRadiusMm + obstacle.radiusMm;
        if (obstacle.max.x < lo.x - reach || obstacle.min.x > hi.x + reach
            || obstacle.max.y < lo.y - reach || obstacle.min.y > hi.y + reach
            || obstacle.max.z < lo.z - reach || obstacle.min.z > hi.z + reach) continue;
        // A shaft fused to one the brace joins (closer than their radii and the
        // trim) is met by the brace end there, not crossed by its span.
        if (joined.some((own) => segmentToSegmentDistance(own.start, own.end, obstacle.start, obstacle.end)
            < own.radiusMm + obstacle.radiusMm + BRACE_JOINT_TRIM_MM)) continue;
        const trim = reach + BRACE_JOINT_TRIM_MM;
        if (length <= 2 * trim) continue;
        const p = { x: a.x + u.x * trim, y: a.y + u.y * trim, z: a.z + u.z * trim };
        const q = { x: b.x - u.x * trim, y: b.y - u.y * trim, z: b.z - u.z * trim };
        if (segmentToSegmentDistance(p, q, obstacle.start, obstacle.end) < reach - BRACE_GRAZE_TOLERANCE_MM) return true;
    }
    return false;
}

/** A lean zone shorter than this has no room for a brace. */
const LEAN_ZONE_MIN_MM = 0.5;
/** A brace this far below a lean zone already ties the pair at it. */
const LEAN_ZONE_COVERED_SLACK_MM = 0.25;

function segmentLeans(segment: SegmentSample): boolean {
    const run = Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y);
    const rise = Math.abs(segment.end.z - segment.start.z);
    return Math.atan2(run, rise) * 180 / Math.PI > SHAFT_LEAN_MIN_DEG;
}

/**
 * The heights at which a brace from `low` to `high` would leave a leaning part
 * of either shaft: from the lowest lean of the two up to where both shafts
 * still stand. Null when neither leans there.
 */
function leanZone(low: SupportSample, high: SupportSample): { lo: number; hi: number } | null {
    const leanBottoms = [...low.segments, ...high.segments]
        .filter(segmentLeans)
        .map((segment) => Math.min(segment.start.z, segment.end.z));
    if (leanBottoms.length === 0) return null;
    const lo = Math.max(Math.min(...leanBottoms), low.bottomReferenceZ + 0.1, high.bottomReferenceZ + 0.1);
    const hi = Math.min(low.topReferenceZ, high.topReferenceZ) - 0.1;
    return hi - lo >= LEAN_ZONE_MIN_MM ? { lo, hi } : null;
}

function segmentAxis(support: SupportSample, segmentId: string): Vec3 | null {
    const segment = support.segments.find((s) => s.segmentId === segmentId);
    if (!segment) return null;
    const up = segment.end.z >= segment.start.z;
    const from = up ? segment.start : segment.end;
    const to = up ? segment.end : segment.start;
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    if (length < EPS) return null;
    return { x: (to.x - from.x) / length, y: (to.y - from.y) / length, z: (to.z - from.z) / length };
}

/**
 * The smallest rise dz in [minDz, maxDz] at which the brace from `lowPos` to the
 * high shaft makes the target angle with `axis`: its component along the axis is
 * `sinTarget` of its length (the target being the angle from the plate a brace
 * takes on a vertical trunk). Scanned for a sign change, then bisected; null when
 * none is found before the high shaft ends.
 */
function solveShaftRelativeBraceRise(
    highS: SupportSample,
    atZ: number,
    lowPos: Vec3,
    lowAxis: Vec3,
    sinTarget: number,
    minDz: number,
    maxDz: number,
): { rise: number; axis: Vec3 } | null {
    // The axis is the mean of the two segments the brace would actually join:
    // the high end can land on a segment of its shaft that leans differently
    // from the one standing at the low end height.
    const axisAt = (dz: number): Vec3 | null => {
        const anchor = resolveAnchorAtZ(highS, atZ + dz);
        if (!anchor) return null;
        const highAxis = segmentAxis(highS, anchor.segmentId) ?? lowAxis;
        const sum = { x: lowAxis.x + highAxis.x, y: lowAxis.y + highAxis.y, z: lowAxis.z + highAxis.z };
        const length = Math.hypot(sum.x, sum.y, sum.z);
        return length < EPS ? null : { x: sum.x / length, y: sum.y / length, z: sum.z / length };
    };
    const excess = (dz: number): number | null => {
        const anchor = resolveAnchorAtZ(highS, atZ + dz);
        const axis = axisAt(dz);
        if (!anchor || !axis) return null;
        const bx = anchor.pos.x - lowPos.x;
        const by = anchor.pos.y - lowPos.y;
        const bz = anchor.pos.z - lowPos.z;
        const length = Math.hypot(bx, by, bz);
        if (length < EPS) return null;
        return (bx * axis.x + by * axis.y + bz * axis.z) / length - sinTarget;
    };
    const result = (rise: number) => {
        const axis = axisAt(rise);
        return axis ? { rise, axis } : null;
    };
    let below = minDz;
    let belowValue = excess(below);
    if (belowValue === null || maxDz <= minDz) return null;
    if (Math.abs(belowValue) < 1e-6) return result(below);
    for (let dz = minDz + BRACE_RISE_SCAN_STEP_MM; dz < maxDz + BRACE_RISE_SCAN_STEP_MM; dz += BRACE_RISE_SCAN_STEP_MM) {
        const at = Math.min(dz, maxDz);
        const value = excess(at);
        if (value === null) return null;
        if (Math.sign(value) !== Math.sign(belowValue)) {
            let above = at;
            const aboveSign = Math.sign(value);
            for (let i = 0; i < 40 && above - below > 1e-5; i++) {
                const mid = (below + above) / 2;
                const midValue = excess(mid);
                if (midValue === null) return null;
                if (Math.sign(midValue) === aboveSign) above = mid;
                else below = mid;
            }
            // At a bend the host axis jumps. A change of sign there can skip
            // the target angle entirely, so keep scanning for a real crossing.
            const rise = (below + above) / 2;
            const error = excess(rise);
            if (error !== null && Math.abs(error) < 1e-4) return result(rise);
        }
        below = at;
        belowValue = value;
        if (at >= maxDz) break;
    }
    return null;
}

/**
 * The smallest rise dz in [minDz, maxDz] at which a brace from the low anchor
 * reaches the high shaft at the target slope: `riseAt(dz) = dz`, where `riseAt`
 * is the rise the slope asks for at that height. Below the answer the brace
 * would be too shallow (`riseAt(dz) > dz`); it is bracketed by a scan and then
 * bisected. Null when the high shaft ends first, or when the brace has no run.
 */
function solveBraceRise(
    riseAt: (dz: number) => number | null,
    minDz: number,
    maxDz: number,
): number | null {
    const excess = (dz: number): number | null => {
        const rise = riseAt(dz);
        return rise === null ? null : rise - dz;
    };
    let below = minDz;
    const start = excess(below);
    if (start === null || start <= 0) return null;
    for (let dz = minDz + BRACE_RISE_SCAN_STEP_MM; dz < maxDz + BRACE_RISE_SCAN_STEP_MM; dz += BRACE_RISE_SCAN_STEP_MM) {
        const at = Math.min(dz, maxDz);
        const value = excess(at);
        if (value === null) return null;
        if (value <= 0) {
            let above = at;
            for (let i = 0; i < 30 && above - below > 1e-4; i++) {
                const mid = (below + above) / 2;
                const midValue = excess(mid);
                if (midValue === null || midValue <= 0) above = mid;
                else below = mid;
            }
            return above;
        }
        below = at;
        if (at >= maxDz) break;
    }
    return null;
}

type SegmentSample = {
    segmentId: string;
    segment: Segment;
    start: Vec3;
    end: Vec3;
    diameterMm: number;
};

type SupportSample = {
    supportId: string;
    supportKind: SidebarPanel;
    modelId: string;
    segments: SegmentSample[];
    topReferenceZ: number;
    bottomReferenceZ: number;
    sortAnchor: Vec3;
    hostSegmentId?: string;
};

type AnchorPoint = {
    supportId: string;
    modelId: string;
    segmentId: string;
    t: number;
    pos: Vec3;
    hostDiameterMm: number;
};

type AnchorCandidate = {
    segment: SegmentSample;
    t: number;
    pos: Vec3;
    score: number;
};

type PairDistanceOverride = {
    ignoreMaxDistance: boolean;
};

/**
 * Outcome of a bracing run, as a code rather than a sentence.
 *
 * The engine has no business producing display copy: it is imported by the unit
 * tests, which run under tsx with no Lingui macro transform, and a localized
 * string here would also freeze the language at call time. The UI turns the code
 * and the counts below into text — see `formatAutoBraceStatus`.
 */
export type AutoBraceStatus =
    /** Fewer eligible support shafts than the minimum group size — nothing to brace. */
    | 'no-eligible-supports'
    /** Braces were generated and/or legacy braces removed; see the counts. */
    | 'complete';

export interface AutoBraceResult {
    generatedBraceCount: number;
    removedBraceCount: number;
    skippedSupportCount: number;
    changed: boolean;
    status: AutoBraceStatus;
}

function sortSupports(a: SupportSample, b: SupportSample): number {
    if (a.modelId !== b.modelId) return a.modelId.localeCompare(b.modelId);
    if (a.sortAnchor.x !== b.sortAnchor.x) return a.sortAnchor.x - b.sortAnchor.x;
    if (a.sortAnchor.y !== b.sortAnchor.y) return a.sortAnchor.y - b.sortAnchor.y;
    return a.sortAnchor.z - b.sortAnchor.z;
}

function createUniqueIdFactory(prefix: string, existingIds: Set<string>) {
    let index = 1;
    return () => {
        while (true) {
            const id = `${prefix}-${index}`;
            index += 1;
            if (!existingIds.has(id)) {
                existingIds.add(id);
                return id;
            }
        }
    };
}

function collectSegmentExtrema(segments: SegmentSample[]): { topReferenceZ: number; bottomReferenceZ: number; sortAnchor: Vec3 } {
    let topPoint: Vec3 | null = null;
    let bottomPoint: Vec3 | null = null;

    for (const segment of segments) {
        for (const point of [segment.start, segment.end]) {
            if (!topPoint || point.z > topPoint.z) topPoint = point;
            if (!bottomPoint || point.z < bottomPoint.z) bottomPoint = point;
        }
    }

    return {
        topReferenceZ: topPoint?.z ?? 0,
        bottomReferenceZ: bottomPoint?.z ?? 0,
        sortAnchor: topPoint ?? { x: 0, y: 0, z: 0 },
    };
}

/**
 * Shaft samples for every type auto-bracing can brace.
 *
 * Endpoints now come from the shared walker, and which types take part is
 * declared as `isAutoBraceable`.
 */
function buildSupportSamples(
    snapshot: SupportState,
    include: (descriptor: SupportTypeDescriptor) => boolean = (descriptor) => descriptor.isAutoBraceable,
): SupportSample[] {
    const supports: SupportSample[] = [];

    for (const descriptor of SUPPORT_TYPES) {
        if (!include(descriptor) || !descriptor.hasSegments) continue;

        const collection = snapshot[descriptor.location.key as SupportCollectionKey] as unknown as Record<string, {
            id: string;
            modelId: string;
            segments: Segment[];
            rootId?: string;
            parentKnotId?: string;
            hostKnotId?: string;
            hostSegmentId?: string;
        }>;

        const knotField = descriptor.edges.find(
            (edge: SupportEdge) => edge.to === 'knots' && edge.ownership === 'hostedBy',
        )?.field;

        for (const entity of Object.values(collection ?? {})) {
            const hostKnotId = knotField ? (entity as Record<string, unknown>)[knotField] : undefined;
            const hosts = {
                root: entity.rootId ? snapshot.roots[entity.rootId] : undefined,
                hostKnot: typeof hostKnotId === 'string' ? snapshot.knots[hostKnotId] : undefined,
            };

            const segments: SegmentSample[] = [];
            entity.segments.forEach((seg, idx) => {
                const ep = resolveSegmentEndpoints(entity, seg, idx, hosts);
                if (ep) segments.push({ segmentId: seg.id, segment: seg, start: ep.start, end: ep.end, diameterMm: seg.diameter });
            });
            if (segments.length === 0) continue;

            supports.push({
                supportId: entity.id,
                supportKind: descriptor.id,
                modelId: entity.modelId,
                segments,
                ...collectSegmentExtrema(segments),
                ...(entity.hostSegmentId ? { hostSegmentId: entity.hostSegmentId } : {}),
            });
        }
    }

    supports.sort(sortSupports);
    return supports;
}

/**
 * The slice of SupportState a lateral stabiliser reads and rewrites.
 *
 * Pick<> rather than a bespoke shape: these ARE SupportState's collections, so
 * a field added to one of them cannot drift out of sync here.
 */
type StabiliserSource = Pick<SupportState, 'kickstands' | 'roots' | 'knots'>;

/**
 * Samples for stabilisers held outside the store -- the set a regeneration
 * pass has just built, which is not yet on SupportState.
 */
function buildStabiliserSamples(stabiliserState: StabiliserSource): SupportSample[] {
    return buildSupportSamples(stabiliserState as SupportState);
}

function resolveAnchorAtZ(support: SupportSample, targetZ: number): AnchorPoint | null {
    let best: AnchorCandidate | null = null;

    for (const segment of support.segments) {
        const minZ = Math.min(segment.start.z, segment.end.z);
        const maxZ = Math.max(segment.start.z, segment.end.z);
        if (targetZ < minZ - EPS || targetZ > maxZ + EPS) continue;

        const dz = segment.end.z - segment.start.z;
        const t = Math.abs(dz) < EPS ? 0 : (targetZ - segment.start.z) / dz;
        const clampedT = THREE.MathUtils.clamp(t, 0, 1);
        const pos = calculateKnotPositionOnSegmentFromT(segment.start, segment.end, segment.segment, clampedT);
        const score = Math.abs(pos.z - targetZ);

        if (!best || score < best.score - EPS) {
            best = { segment, t: clampedT, pos, score };
        }
    }

    if (!best) return null;
    return {
        supportId: support.supportId,
        modelId: support.modelId,
        segmentId: best.segment.segmentId,
        t: best.t,
        pos: best.pos,
        hostDiameterMm: best.segment.diameterMm,
    };
}

type Edge = {
    a: SupportSample;
    b: SupportSample;
    hDist: number;
    angleRad: number;
    /** A checkerboard-selected, adjacent-cell diagonal in the plan grid. */
    gridDiagonal?: boolean;
    /** Selected for the sparse side trellis, including when it is also structural. */
    lateralTrellis?: boolean;
};

const KICKSTAND_MAX_EDGES_PER_TRUNK = 2;
const KICKSTAND_MAX_EDGES_PER_KICKSTAND = 2;

function referenceZForDistance(a: SupportSample, b: SupportSample): number {
    const low = Math.max(a.bottomReferenceZ, b.bottomReferenceZ);
    const high = Math.min(a.topReferenceZ, b.topReferenceZ);
    if (high > low + 0.001) return (low + high) / 2;
    return Math.min(a.topReferenceZ, b.topReferenceZ);
}

function horizontalDistanceAtZ(a: SupportSample, b: SupportSample, z: number): { hDist: number; angleRad: number } | null {
    const aAnchor = resolveAnchorAtZ(a, z);
    const bAnchor = resolveAnchorAtZ(b, z);
    const aPos = aAnchor?.pos ?? a.sortAnchor;
    const bPos = bAnchor?.pos ?? b.sortAnchor;

    const dx = bPos.x - aPos.x;
    const dy = bPos.y - aPos.y;
    const hDist = Math.sqrt(dx * dx + dy * dy);
    if (hDist < 0.000001) return null;
    return { hDist, angleRad: normalizeAxisAngleRad(Math.atan2(dy, dx)) };
}

function getSupportBottomAnchor(support: SupportSample): Vec3 {
    let bottomPoint: Vec3 | null = null;

    for (const segment of support.segments) {
        for (const point of [segment.start, segment.end]) {
            if (!bottomPoint || point.z < bottomPoint.z) bottomPoint = point;
        }
    }

    return bottomPoint ?? support.sortAnchor;
}

function getGridCorrelatedPoint(
    support: SupportSample,
    gridSettings?: { enabled: boolean; spacingMm: number },
): { x: number; y: number } {
    const base = getSupportBottomAnchor(support);
    if (!gridSettings?.enabled || gridSettings.spacingMm <= 0) {
        return { x: base.x, y: base.y };
    }

    const gx = snapToGridIndex(base.x, gridSettings.spacingMm);
    const gy = snapToGridIndex(base.y, gridSettings.spacingMm);
    return {
        x: gx * gridSettings.spacingMm,
        y: gy * gridSettings.spacingMm,
    };
}

function isCardinalDelta(dx: number, dy: number, spacingMm: number): boolean {
    const axisToleranceMm = Math.max(0.1, spacingMm * 0.05);
    return Math.abs(dx) <= axisToleranceMm || Math.abs(dy) <= axisToleranceMm;
}

/**
 * Permit one plan diagonal per adjacent grid square. Alternating its slope by
 * square parity makes a checkerboard trellis instead of crossing both
 * diagonals through every cell. Longer diagonals skip support bays.
 */
function isPreferredAdjacentGridDiagonal(
    a: { x: number; y: number },
    b: { x: number; y: number },
    spacingMm: number,
): boolean {
    if (!(spacingMm > 0) || !Number.isFinite(spacingMm)) return false;

    const ax = Math.round(a.x / spacingMm);
    const ay = Math.round(a.y / spacingMm);
    const bx = Math.round(b.x / spacingMm);
    const by = Math.round(b.y / spacingMm);
    const dx = bx - ax;
    const dy = by - ay;
    if (Math.abs(dx) !== 1 || Math.abs(dy) !== 1) return false;

    const squareParity = (Math.min(ax, bx) + Math.min(ay, by)) % 2;
    const preferPositiveSlope = squareParity === 0;
    return (dx * dy > 0) === preferPositiveSlope;
}

// Supports closer than this are one post: two brace surfaces that overlap
// cannot be bridged, so the floor follows the brace diameter.
function autoBracingMinPairSpanMm(settings: AutoBracingSettings): number {
    return Math.max(AUTO_BRACING_HARD_RULES.minPairSpanMm, settings.braceDiameterMm);
}

/**
 * Whether the plan segment between posts `aIndex` and `bIndex` comes closer
 * than `clearanceMm` to any other post. Only interior points count: the ends
 * are the two posts being joined. `postGrid` holds the index of every post, so
 * only the ones around the segment are measured.
 */
function segmentPassesThroughOtherPost(
    points: ReadonlyArray<{ x: number; y: number }>,
    aIndex: number,
    bIndex: number,
    clearanceMm: number,
    postGrid: SpatialHashGrid2D<number>,
): boolean {
    const a = points[aIndex];
    const b = points[bIndex];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq < EPS) return false;
    const reachMm = Math.sqrt(lengthSq) / 2 + clearanceMm;
    for (const i of postGrid.query((a.x + b.x) / 2, (a.y + b.y) / 2, reachMm)) {
        if (i === aIndex || i === bIndex) continue;
        const p = points[i];
        // A post standing on one of the ends is that end's twin (closer than
        // a brace can bridge), not one the brace runs through.
        if (Math.hypot(p.x - a.x, p.y - a.y) < clearanceMm || Math.hypot(p.x - b.x, p.y - b.y) < clearanceMm) continue;
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
        if (t <= 0 || t >= 1) continue;
        const distance = Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
        if (distance < clearanceMm) return true;
    }
    return false;
}

function buildGroupPairs(
    group: SupportSample[],
    maxLen: number,
    gridSettings?: { enabled: boolean; spacingMm: number },
    minSpanMm = 0,
    lateralTrellisEnabled = false,
): Edge[] {
    if (group.length < 2) return [];

    const maxRun = maxHorizontalRunFromBraceLen(maxLen);
    const gridCardinalOnly = Boolean(gridSettings?.enabled);
    const axisToleranceMm = Math.max(0.1, (gridSettings?.spacingMm ?? 1) * 0.05);

    // Grid-correlated plan points once per support, not once per pair: this is
    // the inner call of an O(n²) loop.
    const points = group.map((s) => getGridCorrelatedPoint(s, gridSettings));
    // Where the posts really stand: the grid-correlated points can put two
    // posts in one cell, which would hide the one a brace runs through.
    const footprints = group.map((s) => {
        const base = getSupportBottomAnchor(s);
        return { x: base.x, y: base.y };
    });
    const postClearanceMm = Math.max(0.5, minSpanMm);
    const postGrid = new SpatialHashGrid2D<number>(Math.max(1, maxRun / 4));
    footprints.forEach((p, index) => postGrid.insert(p.x, p.y, index));

    const edges: Edge[] = [];
    for (let i = 0; i < group.length; i++) {
        const aPoint = points[i];
        for (let j = i + 1; j < group.length; j++) {
            const bPoint = points[j];
            const dx = bPoint.x - aPoint.x;
            const dy = bPoint.y - aPoint.y;

            // On the grid the spanning braces follow rows and columns. The
            // The lateral trellis also braces one preferred plan diagonal in
            // adjacent cells, so those pairs are kept but flagged.
            const gridDiagonal = gridCardinalOnly && Math.abs(dx) > axisToleranceMm && Math.abs(dy) > axisToleranceMm;
            if (gridDiagonal && (!lateralTrellisEnabled || !gridSettings
                || !isPreferredAdjacentGridDiagonal(aPoint, bPoint, gridSettings.spacingMm))) continue;

            const hDist = Math.sqrt(dx * dx + dy * dy);
            // below minSpanMm the two supports are one post: bracing between
            // them is material with no stiffness to show for it
            if (hDist < Math.max(0.001, minSpanMm) || hDist > maxRun) continue;
            const edge: Edge = { a: group[i], b: group[j], hDist, angleRad: normalizeAxisAngleRad(Math.atan2(dy, dx)) };
            if (gridDiagonal) edge.gridDiagonal = true;
            // A brace that runs through a third post does not tie two
            // neighbours together: it pierces that shaft on the way.
            if (segmentPassesThroughOtherPost(footprints, i, j, postClearanceMm, postGrid)) continue;
            edges.push(edge);
        }
    }
    edges.sort((x, y) => x.hDist - y.hDist);

    const result: Edge[] = [];
    const adjacency = new Map<string, Edge[]>();
    for (const s of group) adjacency.set(s.supportId, []);

    // Incident edges per support, in `edges` order. The two-axis pass below
    // walks one support's own edges instead of scanning the whole list per
    // support (O(n·E), and it built a sorted string key for every edge it
    // looked at) — on a few hundred supports that scan was the run's second
    // biggest cost.
    const edgesBySupport = new Map<string, number[]>();
    for (let ei = 0; ei < edges.length; ei++) {
        for (const id of [edges[ei].a.supportId, edges[ei].b.supportId]) {
            const list = edgesBySupport.get(id);
            if (list) list.push(ei);
            else edgesBySupport.set(id, [ei]);
        }
    }
    const addedEdges = new Set<number>();

    // Braced neighbours per support, rebuilt only when that support gains an
    // edge — the redundancy rule needs them for both endpoints of every
    // candidate edge.
    const neighbourCache = new Map<string, Set<string>>();
    const neighboursOf = (id: string): Set<string> => {
        let set = neighbourCache.get(id);
        if (!set) {
            set = new Set<string>();
            for (const e of adjacency.get(id) ?? []) {
                set.add(e.a.supportId === id ? e.b.supportId : e.a.supportId);
            }
            neighbourCache.set(id, set);
        }
        return set;
    };

    const link = (ei: number): void => {
        const e = edges[ei];
        result.push(e);
        addedEdges.add(ei);
        adjacency.get(e.a.supportId)!.push(e);
        adjacency.get(e.b.supportId)!.push(e);
        neighbourCache.delete(e.a.supportId);
        neighbourCache.delete(e.b.supportId);
    };

    // 1. Minimum Spanning Tree (MST)
    const parent = new Map<string, string>();
    const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
    for (const s of group) parent.set(s.supportId, s.supportId);

    for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        if (e.gridDiagonal) continue;
        if (find(e.a.supportId) !== find(e.b.supportId)) {
            parent.set(find(e.a.supportId), find(e.b.supportId));
            link(ei);
        }
    }

    // 2. Two-Axis Priority (90/50 rule)
    for (const s of group) {
        const currentEdges = adjacency.get(s.supportId)!;
        const axes = currentEdges.map(e => e.angleRad);

        const isQualified = () => {
            for (let i = 0; i < axes.length; i++) {
                for (let j = i + 1; j < axes.length; j++) {
                    if (axisSeparationDeg(axes[i], axes[j]) >= AUTO_BRACING_HARD_RULES.minAxisSeparationDeg) return true;
                }
            }
            return false;
        };

        if (isQualified()) continue;

        // Find nearest best axial fallback
        let bestCandidate = -1;
        let bestScore = -1; // Higher is better (closer to 90)

        const ownNeighbours = neighboursOf(s.supportId);
        for (const ei of edgesBySupport.get(s.supportId) ?? []) {
            if (addedEdges.has(ei)) continue;
            const e = edges[ei];
            if (e.gridDiagonal) continue;
            const otherId = e.a.supportId === s.supportId ? e.b.supportId : e.a.supportId;

            // Rule: Skip if they already share a braced neighbor to reduce redundancy
            let sharesNeighbour = false;
            for (const id of neighboursOf(otherId)) {
                if (ownNeighbours.has(id)) {
                    sharesNeighbour = true;
                    break;
                }
            }
            if (sharesNeighbour) continue;

            for (const existing of axes) {
                const sep = axisSeparationDeg(existing, e.angleRad);
                if (sep >= AUTO_BRACING_HARD_RULES.minAxisSeparationDeg) {
                    const score = 90 - Math.abs(90 - sep);
                    if (score > bestScore) {
                        bestScore = score;
                        bestCandidate = ei;
                    }
                }
            }
        }

        if (bestCandidate >= 0) link(bestCandidate);
    }

    // The spanning tree and two-axis pass keep the forest connected, but they
    // intentionally choose only a sparse set of edges. A side trellis needs
    // nearby posts in each local direction too, otherwise long rows can have
    // large unbraced bays. Keep at most three local neighbors per shaft. In
    // grid mode, trellis diagonals are limited to one adjacent cell and alternate
    // slope by square so the plan lattice cannot form overlapping X crossings.
    if (lateralTrellisEnabled) {
        const supportIndex = new Map(group.map((support, index) => [support.supportId, index] as const));
        const trellisCandidates = new Set<number>();
        const sectorWidth = Math.PI / 4;
        const maxNeighbors = AUTO_BRACING_HARD_RULES.maxTrellisNeighborsPerSupport;

        for (const support of group) {
            const ownIndex = supportIndex.get(support.supportId);
            if (ownIndex === undefined) continue;
            const ownPoint = points[ownIndex];
            const nearestBySector = new Map<number, number>();

            for (const edgeIndex of edgesBySupport.get(support.supportId) ?? []) {
                const edge = edges[edgeIndex];
                const otherId = edge.a.supportId === support.supportId ? edge.b.supportId : edge.a.supportId;
                const otherIndex = supportIndex.get(otherId);
                if (otherIndex === undefined) continue;
                const otherPoint = points[otherIndex];
                const angle = Math.atan2(otherPoint.y - ownPoint.y, otherPoint.x - ownPoint.x);
                const sector = (Math.round(angle / sectorWidth) + 8) % 8;
                const currentIndex = nearestBySector.get(sector);
                if (currentIndex === undefined) {
                    nearestBySector.set(sector, edgeIndex);
                    continue;
                }

                const currentEdge = edges[currentIndex];
                if (edge.hDist < currentEdge.hDist - EPS
                    || (Math.abs(edge.hDist - currentEdge.hDist) <= EPS && edgeIndex < currentIndex)) {
                    nearestBySector.set(sector, edgeIndex);
                }
            }

            const nearestEdges = [...nearestBySector.values()]
                .sort((aIndex, bIndex) => {
                    const distance = edges[aIndex].hDist - edges[bIndex].hDist;
                    if (Math.abs(distance) > EPS) return distance;
                    return aIndex - bIndex;
                })
                .slice(0, maxNeighbors);
            for (const edgeIndex of nearestEdges) trellisCandidates.add(edgeIndex);
        }

        const orderedCandidates = [...trellisCandidates].sort((aIndex, bIndex) => {
            const distance = edges[aIndex].hDist - edges[bIndex].hDist;
            if (Math.abs(distance) > EPS) return distance;
            return aIndex - bIndex;
        });
        for (const edgeIndex of orderedCandidates) {
            const edge = edges[edgeIndex];
            if (addedEdges.has(edgeIndex)) {
                edge.lateralTrellis = true;
                continue;
            }
            if ((adjacency.get(edge.a.supportId)?.length ?? 0) >= maxNeighbors
                || (adjacency.get(edge.b.supportId)?.length ?? 0) >= maxNeighbors) continue;
            edge.lateralTrellis = true;
            link(edgeIndex);
        }
    }

    return result;
}

/** Kickstand state is derived from the snapshot; a second argument could only disagree. */
export function buildAutoBracedSnapshot(
    snapshot: SupportState,
    inputSettings: AutoBracingSettings,
    placement?: { sizingPreset?: string; modelIds: readonly string[] },
): BuildSnapshotResult {
    const lattice = getLatticeProfile(placement?.sizingPreset)?.brace;
    const targets = lattice && placement ? new Set(placement.modelIds) : null;
    const inScope = (modelId: unknown) => !targets || (typeof modelId === 'string' && targets.has(modelId));
    const stabiliserBase: StabiliserSource = {
        kickstands: snapshot.kickstands,
        roots: snapshot.roots,
        knots: snapshot.knots,
    };
    const settings = normalizeAutoBracingSettings(lattice ? {
        ...inputSettings,
        braceDiameterMm: lattice.widthMm,
        maxBraceLengthMm: lattice.spanMm,
        initialPattern: 'crossDiagonal',
        repeatingPattern: 'crossDiagonal',
        lateralTrellisEnabled: true,
    } : inputSettings);
    // A brace always stands at 45° to the trunk it ties, in every preset: rise
    // equals run against the trunk axis (the plate's normal on a vertical trunk).
    const slope = 1;
    // A lattice preset braces its cage as one lattice, not along grid rows and
    // columns: its posts use their collision-checked plate positions.
    const activeGridSettings = lattice ? { ...getSettings().grid, enabled: false } : getSettings().grid;
    const maxRun = maxHorizontalRunFromBraceLen(settings.maxBraceLengthMm);
    // Every declared braceable shaft type -- trunk AND branch. This filtered on
    // the literal 'trunk', so branch samples were built and then discarded here.
    const trunkSamples = buildSupportSamples(snapshot).filter(s => inScope(s.modelId) && isAutoBraceableShaftType(s.supportKind));

    // A lone routed lattice post may need a second rail along its free arm.
    const isolatedArm = lattice && trunkSamples.length === 1 && trunkSamples[0].segments.some(({ start, end }) =>
        Math.hypot(end.x - start.x, end.y - start.y) >= AUTO_BRACING_HARD_RULES.latticeRailMinRunMm);
    if (trunkSamples.length < AUTO_BRACING_HARD_RULES.minGroupSize && !isolatedArm) {
        return {
            snapshot,
            generatedBraceCount: 0,
            removedBraceCount: 0,
            skippedSupportCount: trunkSamples.length,
            changed: false,
            status: 'no-eligible-supports',
        };
    }

    let stabiliserState = stabiliserBase;
    let selectedStabiliserCleared: boolean | null = null;
    {
        const nextStabilisers: StabiliserSource['kickstands'] = {};
        const nextRoots: StabiliserSource['roots'] = {};
        const nextKnots: StabiliserSource['knots'] = {};
        let removedAutoGeneratedCount = 0;

        // Keeps every stabiliser this run did not generate, along with the
        // primitives it claims through its declared edges.
        for (const typeId of lateralStabiliserTypes()) {
            const descriptor = getSupportTypeDescriptor(typeId);
            const collection = (stabiliserState as unknown as Record<string, Record<string, Record<string, unknown>>>)[descriptor.location.key] ?? {};

            for (const [id, entity] of Object.entries(collection)) {
                if (entity.generatedBy === 'autoBracing' && inScope(entity.modelId)) {
                    removedAutoGeneratedCount += 1;
                    continue;
                }

                nextStabilisers[id] = entity as unknown as StabiliserSource['kickstands'][string];

                for (const edge of descriptor.edges) {
                    const linkedId = entity[edge.field];
                    if (typeof linkedId !== 'string') continue;

                    if (edge.to === 'roots') {
                        const root = stabiliserState.roots[linkedId];
                        if (root) nextRoots[root.id] = root;
                    } else if (edge.to === 'knots') {
                        const knot = stabiliserState.knots[linkedId];
                        if (knot) nextKnots[knot.id] = knot;
                    }
                }
            }
        }

        if (removedAutoGeneratedCount > 0) {
            // A selected kickstand that just got regenerated away leaves the
            // selection dangling.
            if (selectedStabiliserCleared === null && snapshot.selectedId
                && snapshot.kickstands[snapshot.selectedId] && !nextStabilisers[snapshot.selectedId]) {
                selectedStabiliserCleared = true;
            }

            stabiliserState = {
                ...stabiliserState,
                kickstands: nextStabilisers,
                roots: nextRoots,
                knots: nextKnots,
            };
        }
    }

    const trunkById = new Map(trunkSamples.map((trunk) => [trunk.supportId, trunk]));
    // seedSpacingMm / seedJitterMm are already mm — do not scale by grid spacing.
    const effectiveSeedSpacingMm = settings.seedSpacingMm;
    const effectiveSeedJitterMm = settings.seedJitterMm;

    const trunkGroupIds = partitionSupportsWithVoronoi(
        trunkSamples.map((trunk) => {
            const base = getGridCorrelatedPoint(trunk, activeGridSettings);
            const visualBase = getSupportBottomAnchor(trunk);
            return {
                supportId: trunk.supportId,
                modelId: trunk.modelId,
                point: { x: base.x, y: base.y },
                debugPoint: { x: visualBase.x, y: visualBase.y },
            };
        }),
        {
            seedSpacingMm: effectiveSeedSpacingMm,
            seedJitterMm: effectiveSeedJitterMm,
            maxNeighborDistanceMm: maxRun,
        },
    );

    // -- PRELIMINARY BRACING SNAPSHOT (To detect trunks needing generative fallback) --
    // Use the same current-run pairing logic that this invocation will apply,
    // not legacy snapshot braces that are about to be replaced. Paired
    // MODEL-WIDE (per model, distance-limited) — the Voronoi partition can
    // isolate single trunks at dense auto-grid spacings, and per-cluster
    // pairing would read them as braceless and spawn kickstands despite
    // braceable neighbors.
    const existingTrunkEdges: Array<{ a: string; b: string; angleRad: number }> = [];
    const trunksByModel = new Map<string, SupportSample[]>();
    for (const trunk of trunkSamples) {
        const list = trunksByModel.get(trunk.modelId) ?? [];
        list.push(trunk);
        trunksByModel.set(trunk.modelId, list);
    }
    for (const modelTrunks of trunksByModel.values()) {
        const pairs = buildGroupPairs(
            modelTrunks,
            settings.maxBraceLengthMm,
            activeGridSettings,
            autoBracingMinPairSpanMm(settings),
            settings.lateralTrellisEnabled,
        );
        for (const pair of pairs) {
            existingTrunkEdges.push({
                a: pair.a.supportId,
                b: pair.b.supportId,
                angleRad: pair.angleRad,
            });
        }
    }

    // -- GENERATIVE PHASE --
    // Only generate Kickstands if a tall trunk failed to find 2-axis bracing
    // amongst the existing trunks in the preliminary pass.
    // A tall shaft needs two bracing axes; when no neighbour is in reach there
    // is nothing to brace against, so ask for a support that stands alone.
    const generatedStabilisers = lateralStabiliserTypes().flatMap((typeId) =>
        generateLateralStabilisers(typeId, {
            snapshot,
            existing: stabiliserState,
            settings,
            existingEdges: existingTrunkEdges,
            latticeModelIds: targets ?? undefined,
            gridSettings: activeGridSettings,
        }) as KickstandBuildResult[]);
    
    const generatedStabiliserIds = new Set<string>();
    if (generatedStabilisers.length > 0) {
        const nextStabilisers = { ...stabiliserState.kickstands };
        const nextRoots = { ...stabiliserState.roots };
        const nextKnots = { ...stabiliserState.knots };

        for (const build of generatedStabilisers) {
            build.kickstand.hostSegmentId = build.kickstand.hostSegmentId || build.hostKnot.parentShaftId;
            // The draft has not reached the store from which legacy IDs resolve.
            if (lattice) build.kickstand.typeId = 'kickstand';
            build.kickstand.generatedBy = 'autoBracing';
            generatedStabiliserIds.add(build.kickstand.id);
            nextStabilisers[build.kickstand.id] = build.kickstand;
            nextRoots[build.root.id] = build.root;
            nextKnots[build.hostKnot.id] = build.hostKnot;
        }

        stabiliserState = {
            ...stabiliserState,
            kickstands: nextStabilisers,
            roots: nextRoots,
            knots: nextKnots
        };

    }

    const stabiliserSamples = buildStabiliserSamples(stabiliserState);

    const segmentOwnerTrunkId = new Map<string, string>();
    for (const trunk of Object.values(snapshot.trunks)) {
        for (const seg of trunk.segments) {
            segmentOwnerTrunkId.set(seg.id, trunk.id);
        }
    }

    const assignedHostIdByStabiliserId = new Map<string, string>();
    const stabilisersByHostId = new Map<string, SupportSample[]>();

    const findNearestTrunkId = (sb: SupportSample): string | null => {
        let bestId: string | null = null;
        let bestDist = Infinity;
        for (const trunk of trunkSamples) {
            if (trunk.modelId !== sb.modelId) continue;
            const zRef = referenceZForDistance(trunk, sb);
            const d = horizontalDistanceAtZ(trunk, sb, zRef);
            if (!d) continue;
            if (d.hDist < bestDist) {
                bestDist = d.hDist;
                bestId = trunk.supportId;
            }
        }
        if (!bestId) return null;
        if (bestDist > maxRun + EPS) return null;
        return bestId;
    };

    for (const kickstand of stabiliserSamples) {
        const hostSegmentId = kickstand.hostSegmentId;
        const hostTrunkId = hostSegmentId ? (segmentOwnerTrunkId.get(hostSegmentId) ?? null) : null;

        const assignedTrunkId = hostTrunkId ?? findNearestTrunkId(kickstand);
        if (!assignedTrunkId) continue;

        assignedHostIdByStabiliserId.set(kickstand.supportId, assignedTrunkId);
        const list = stabilisersByHostId.get(assignedTrunkId) ?? [];
        list.push(kickstand);
        stabilisersByHostId.set(assignedTrunkId, list);
    }

    const groupedSupports: SupportSample[][] = [];
    for (const groupIds of trunkGroupIds) {
        const g = groupIds
            .map((id) => trunkById.get(id))
            .filter((trunk): trunk is SupportSample => Boolean(trunk));

        const members: SupportSample[] = [...g];
        for (const trunk of g) {
            const kickstands = stabilisersByHostId.get(trunk.supportId);
            if (kickstands && kickstands.length > 0) members.push(...kickstands);
        }
        groupedSupports.push(members);
    }

    const groupedIds = new Set<string>();
    groupedSupports.forEach(g => g.forEach(s => { if (isAutoBraceableShaftType(s.supportKind)) groupedIds.add(s.supportId); }));

    // Keep braces this tool did not generate; `generatedBy` distinguishes them.
    const keptBraces: SupportState['braces'] = {};
    for (const [id, brace] of Object.entries(snapshot.braces)) {
        const isOurs = brace.generatedBy === 'autoBracing';
        if (isOurs && settings.removeExistingBracing && inScope(brace.modelId)) continue;
        keptBraces[id] = brace;
    }

    // The collection this pass rebuilds, so its kept set is read instead of the
    // snapshot's. The brace type comes from the registry rather than being
    // written as 'brace': it is the type whose knot host is a selectable span.
    const bracesKey = getSupportTypeDescriptor(spanKnotHostType()).location.key;

    const replacedStabilisers = Object.values(snapshot.kickstands).filter((ks) => !stabiliserState.kickstands[ks.id]);
    const removableKnotIds = new Set(replacedStabilisers.map((ks) => ks.hostKnotId));
    for (const b of Object.values(snapshot.braces)) { removableKnotIds.add(b.startKnotId); removableKnotIds.add(b.endKnotId); }

    /** Knots the entities in `collection` hang from, by declared knot edges. */
    const addHostKnots = (
        descriptor: SupportTypeDescriptor,
        collection: Record<string, unknown>,
        into: Set<string>,
    ) => {
        const knotFields = descriptor.edges
            .filter((edge) => edge.to === 'knots' && edge.ownership === 'hostedBy')
            .map((edge) => edge.field);
        if (knotFields.length === 0) return;

        for (const entity of Object.values(collection ?? {})) {
            const fields = entity as Record<string, unknown>;
            for (const field of knotFields) {
                const knotId = fields[field];
                if (typeof knotId === 'string') into.add(knotId);
            }
        }
    };

    // A knot survives if anything still hanging from it needs it -- every type
    // the registry says hangs from a knot, rather than the branch and leaf this
    // replaces. Kickstand host knots were already safe by another route (the
    // stabiliser pass above re-adds them), so this changes nothing today; it is
    // the ninth type that would otherwise be missed.
    //
    // Braces read from `keptBraces` rather than the snapshot: the ones this pass
    // is removing must NOT hold their endpoints alive.
    const preservedKnotIds = new Set<string>();
    for (const descriptor of SUPPORT_TYPES) {
        const collection = descriptor.location.key === bracesKey
            ? keptBraces as unknown as Record<string, unknown>
            : descriptor.location.key === 'kickstands' ? stabiliserState.kickstands
            : snapshot[descriptor.location.key] as unknown as Record<string, unknown>;
        addHostKnots(descriptor, collection, preservedKnotIds);
    }

    const nextKnots: Record<string, Knot> = {};
    for (const [id, k] of Object.entries(snapshot.knots)) { if (!removableKnotIds.has(id) || preservedKnotIds.has(id)) nextKnots[id] = k; }

    const selectedBraceId = snapshot.selectedId
        ? parsePrefixedSegmentId(snapshot.selectedId)?.entityId ?? snapshot.selectedId
        : undefined;
    const nextSnapshot: SupportState = {
        ...snapshot,
        braces: keptBraces,
        knots: nextKnots,
        selectedId: (selectedBraceId && snapshot.braces[selectedBraceId] && !keptBraces[selectedBraceId])
            ? null
            : snapshot.selectedId,
    };

    const braceIds = new Set<string>(Object.keys(nextSnapshot.braces));
    const knotIds = new Set<string>(Object.keys(nextSnapshot.knots));
    const createBraceId = createUniqueIdFactory('auto-brace', braceIds);
    const createKnotId = createUniqueIdFactory('auto-brace-knot', knotIds);

    const generatedBraces: Record<string, Brace> = {};
    const generatedKnots: Record<string, Knot> = {};

    // Trunk-to-trunk brace axes actually placed by the ladder — used by the
    // post-ladder reconciliation to drop redundant kickstands.
    const bracedAxesByTrunkId = new Map<string, number[]>();

    // Model-wide pair sets, shared by every group's kickstand-edge selection
    // and the ladder. The Voronoi partition can isolate single trunks at
    // dense auto-grid spacings (a seed cell claims one node); per-group
    // pairing then finds no edges for them and they get kickstands despite
    // braceable neighbors. Distance limits (maxRun) keep the global pairing
    // local.
    const pairsByModel = new Map<string, Edge[]>();
    const pairDistanceOverrides = new Map<string, PairDistanceOverride>();
    // Plan-diagonal trellis pairs on the grid: the ladder's row-and-column
    // check below must let these through.
    const gridDiagonalPairKeys = new Set<string>();
    const pairKey = (aId: string, bId: string) => [aId, bId].sort().join(':');
    const braceProfile = buildBraceProfile(settings.braceDiameterMm);

    for (let groupIndex = 0; groupIndex < groupedSupports.length; groupIndex += 1) {
        const groupMembers = groupedSupports[groupIndex];
        const groupTrunks = groupMembers.filter((s) => isAutoBraceableShaftType(s.supportKind));
        const modelId = groupTrunks[0]?.modelId;
        let pairs = modelId ? pairsByModel.get(modelId) : undefined;
        if (!pairs) {
            const modelTrunks = trunkSamples.filter((s) => s.modelId === modelId);
            pairs = buildGroupPairs(
                modelTrunks,
                settings.maxBraceLengthMm,
                activeGridSettings,
                autoBracingMinPairSpanMm(settings),
                settings.lateralTrellisEnabled,
            );
            if (modelId) pairsByModel.set(modelId, pairs);
            for (const pair of pairs) {
                if (pair.gridDiagonal) gridDiagonalPairKeys.add(pairKey(pair.a.supportId, pair.b.supportId));
            }
        }
        const extra = groupMembers.filter((s) => isLateralStabiliserType(s.supportKind));
        if (extra.length > 0 && groupTrunks.length > 0) {
            const stabiliserCandidateEdges: Edge[] = [];
            for (const sb of extra) {
                const ignoreDistanceForSb = generatedStabiliserIds.has(sb.supportId);
                for (const trunk of groupTrunks) {
                    let d: { hDist: number; angleRad: number } | null = null;

                    if (activeGridSettings.enabled) {
                        const aBase = getGridCorrelatedPoint(trunk, activeGridSettings);
                        const bBase = getGridCorrelatedPoint(sb, activeGridSettings);
                        const dx = bBase.x - aBase.x;
                        const dy = bBase.y - aBase.y;
                        if (!isCardinalDelta(dx, dy, activeGridSettings.spacingMm)) continue;

                        const hDist = Math.sqrt(dx * dx + dy * dy);
                        if (hDist < 0.000001) continue;
                        d = { hDist, angleRad: normalizeAxisAngleRad(Math.atan2(dy, dx)) };
                    } else {
                        const zRef = referenceZForDistance(trunk, sb);
                        d = horizontalDistanceAtZ(trunk, sb, zRef);
                        if (!d) continue;
                    }

                    if (!d) continue;
                    if (d.hDist > maxRun + EPS && !ignoreDistanceForSb) continue;
                    stabiliserCandidateEdges.push({
                        a: trunk,
                        b: sb,
                        hDist: d.hDist,
                        angleRad: d.angleRad,
                    });
                }
            }

            // Also check for kickstands near each other (like 2 generated braces on an isolated trunk)
            for (let i = 0; i < extra.length; i++) {
                for (let j = i + 1; j < extra.length; j++) {
                    const sb1 = extra[i];
                    const sb2 = extra[j];
                    const ignoreDistanceForPair = generatedStabiliserIds.has(sb1.supportId)
                        || generatedStabiliserIds.has(sb2.supportId);
                    let d: { hDist: number; angleRad: number } | null = null;

                    if (activeGridSettings.enabled) {
                        const aBase = getGridCorrelatedPoint(sb1, activeGridSettings);
                        const bBase = getGridCorrelatedPoint(sb2, activeGridSettings);
                        const dx = bBase.x - aBase.x;
                        const dy = bBase.y - aBase.y;
                        if (!isCardinalDelta(dx, dy, activeGridSettings.spacingMm)) continue;

                        const hDist = Math.sqrt(dx * dx + dy * dy);
                        if (hDist < 0.000001) continue;
                        d = { hDist, angleRad: normalizeAxisAngleRad(Math.atan2(dy, dx)) };
                    } else {
                        const zRef = referenceZForDistance(sb1, sb2);
                        d = horizontalDistanceAtZ(sb1, sb2, zRef);
                        if (!d) continue;
                    }

                    if (!d) continue;
                    if (d.hDist > maxRun + EPS && !ignoreDistanceForPair) continue;
                    stabiliserCandidateEdges.push({
                        a: sb1,
                        b: sb2,
                        hDist: d.hDist,
                        angleRad: d.angleRad,
                    });
                }
            }

            const edgeId = (e: Edge) => [e.a.supportId, e.b.supportId].sort().join(':');
            const existingEdgeIds = new Set(pairs.map(edgeId));
            const trunkEdgeCount = new Map<string, number>();
            const stabiliserEdgeCount = new Map<string, number>();

            const inc = (map: Map<string, number>, key: string) => {
                map.set(key, (map.get(key) ?? 0) + 1);
            };

            const canTake = (trunkId: string, sbId: string) => {
                const tCount = trunkEdgeCount.get(trunkId) ?? 0;
                const sbCount = stabiliserEdgeCount.get(sbId) ?? 0;
                return tCount < KICKSTAND_MAX_EDGES_PER_TRUNK && sbCount < KICKSTAND_MAX_EDGES_PER_KICKSTAND;
            };

            const addEdge = (e: Edge) => {
                pairs.push(e);
                existingEdgeIds.add(edgeId(e));
                inc(trunkEdgeCount, e.a.supportId);
                inc(stabiliserEdgeCount, e.b.supportId);
                if (generatedStabiliserIds.has(e.a.supportId) || generatedStabiliserIds.has(e.b.supportId)) {
                    pairDistanceOverrides.set(pairKey(e.a.supportId, e.b.supportId), { ignoreMaxDistance: true });
                }
            };

            for (const sb of extra) {
                const candidates = stabiliserCandidateEdges
                    .filter((e) => e.b.supportId === sb.supportId)
                    .sort((x, y) => x.hDist - y.hDist);

                let chosen: Edge | null = null;
                const assignedHostTrunkId = assignedHostIdByStabiliserId.get(sb.supportId) ?? null;
                if (assignedHostTrunkId) {
                    for (const cand of candidates) {
                        if (cand.a.supportId !== assignedHostTrunkId) continue;
                        if (existingEdgeIds.has(edgeId(cand))) continue;
                        if (canTake(cand.a.supportId, cand.b.supportId)) {
                            chosen = cand;
                            break;
                        }
                    }
                }

                if (!chosen && assignedHostTrunkId) {
                    for (const cand of candidates) {
                        if (cand.a.supportId !== assignedHostTrunkId) continue;
                        if (existingEdgeIds.has(edgeId(cand))) continue;
                        chosen = cand;
                        break;
                    }
                }

                if (!chosen) {
                    for (const cand of candidates) {
                        if (existingEdgeIds.has(edgeId(cand))) continue;
                        if (canTake(cand.a.supportId, cand.b.supportId)) {
                            chosen = cand;
                            break;
                        }
                    }
                }

                if (!chosen) {
                    for (const cand of candidates) {
                        if (existingEdgeIds.has(edgeId(cand))) continue;
                        chosen = cand;
                        break;
                    }
                }

                if (chosen) {
                    addEdge(chosen);
                }
            }

            for (const trunk of groupTrunks) {
                const axes: number[] = [];
                for (const e of pairs) {
                    if (e.a.supportId === trunk.supportId || e.b.supportId === trunk.supportId) {
                        axes.push(e.angleRad);
                    }
                }

                let qualified = false;
                for (let i = 0; i < axes.length; i++) {
                    for (let j = i + 1; j < axes.length; j++) {
                        if (axisSeparationDeg(axes[i], axes[j]) >= AUTO_BRACING_HARD_RULES.minAxisSeparationDeg) {
                            qualified = true;
                            break;
                        }
                    }
                    if (qualified) break;
                }
                if (qualified) continue;

                let bestCandidate: Edge | null = null;
                let bestScore = -1;

                for (const cand of stabiliserCandidateEdges) {
                    if (cand.a.supportId !== trunk.supportId) continue;
                    if (existingEdgeIds.has(edgeId(cand))) continue;

                    if (!canTake(cand.a.supportId, cand.b.supportId)) continue;

                    if (axes.length === 0) {
                        bestCandidate = cand;
                        break;
                    }

                    for (const existing of axes) {
                        const sep = axisSeparationDeg(existing, cand.angleRad);
                        if (sep >= AUTO_BRACING_HARD_RULES.minAxisSeparationDeg) {
                            const score = 90 - Math.abs(90 - sep);
                            if (score > bestScore) {
                                bestScore = score;
                                bestCandidate = cand;
                            }
                        }
                    }
                }

                if (bestCandidate) {
                    addEdge(bestCandidate);
                }
            }
        }
    }

    // ── Ladder ─────────────────────────────────────────────────────
    // Runs once per model over the model-wide pairs (shared with the
    // kickstand decisions), so a trunk's braces match what the kickstand
    // logic saw — no kickstands next to fully braced trunks.
    for (const [modelId, pairs] of pairsByModel) {
        const modelTrunks = trunkSamples.filter((s) => s.modelId === modelId);
        const maxZ = Math.max(...modelTrunks.map(s => s.topReferenceZ));
        const linkedPairs = new Set<string>();
        // Every shaft of the model a brace could run through, whatever its type
        // or bracing group: the stabilisers this run kept or built, and the rest
        // of the forest as it stands.
        const obstacles = shaftObstacles([
            ...buildSupportSamples(snapshot, (descriptor) => !isLateralStabiliserType(descriptor.id)),
            ...buildStabiliserSamples(stabiliserState),
        ].filter((sample) => sample.modelId === modelId));
        const braceRadiusMm = settings.braceDiameterMm / 2;
        /** Low-end heights of the braces placed so far, per `low>high` pair. */
        const braceLowZsByOrientedPair = new Map<string, number[]>();

        const tierIntervalMm = settings.patternIntervalMm;
        const ladder: number[] = [settings.initialDistanceMm];
        let curr = settings.initialDistanceMm + tierIntervalMm;
        while (curr <= maxZ) { ladder.push(curr); curr += tierIntervalMm; }

            const place = (
                lowS: SupportSample,
                highS: SupportSample,
                section: 'initial' | 'repeating',
                atZ: number,
                minRiseMm = 0,
                shaftRelativeOnly = false,
            ): number | null => {
                const distanceOverride = pairDistanceOverrides.get(pairKey(lowS.supportId, highS.supportId));
                const ignoreMaxDistance = Boolean(distanceOverride?.ignoreMaxDistance);
                const lowAnchor = resolveAnchorAtZ(lowS, atZ);
                if (!lowAnchor) return null;

                const sameTierAnchor = resolveAnchorAtZ(highS, atZ);
                if (!sameTierAnchor) return null;

                // Solve for the target slope, but never
                // rise less than the caller's floor: a chain passing a floor
                // makes the link steeper instead of denser.
                let dzGuess = Math.max(minRiseMm, slope * Math.sqrt(
                    (sameTierAnchor.pos.x - lowAnchor.pos.x) ** 2
                    + (sameTierAnchor.pos.y - lowAnchor.pos.y) ** 2,
                ));

                // The rise the target slope asks for when the high end sits dz
                // above the low one, or null once dz runs off the high shaft.
                const riseAt = (dz: number): number | null => {
                    const anchor = resolveAnchorAtZ(highS, atZ + dz);
                    if (!anchor) return null;
                    return Math.max(minRiseMm, slope * Math.sqrt(
                        (anchor.pos.x - lowAnchor.pos.x) ** 2
                        + (anchor.pos.y - lowAnchor.pos.y) ** 2,
                    ));
                };

                // On vertical shafts the plan distance does not depend on dz,
                // so this settles in one step.
                let converged = false;
                // Three steps without settling still left a usable rise, close to
                // the slope, which the brace has always been placed at.
                let unsettledButUsable = true;
                for (let iter = 0; iter < 3; iter++) {
                    const nextGuess = riseAt(dzGuess);
                    if (nextGuess === null) {
                        unsettledButUsable = false;
                        break;
                    }
                    if (Math.abs(nextGuess - dzGuess) < 0.01) {
                        dzGuess = nextGuess;
                        converged = true;
                        break;
                    }
                    dzGuess = nextGuess;
                    if (dzGuess < EPS) {
                        unsettledButUsable = false;
                        break;
                    }
                }
                // On shafts that lean, it can swing instead: two trunks drifting
                // the same way at 45° alternate between a rise and zero and never
                // settle. Search the high shaft for the first height that does,
                // and keep the unsettled rise as the fallback it always was.
                const rises: Array<{ rise: number; axis: Vec3 | null }> = [];
                // Where the shafts lean, the target angle is taken against the
                // shafts, as it is against a vertical trunk: a brace between two
                // posts leaning at 45° stands at 45° from them, not from the plate.
                // Lean is involved when the low end sits on a leaning segment or
                // the high shaft leans anywhere above the low end height.
                const lowAxis = segmentAxis(lowS, lowAnchor.segmentId);
                const leanInvolved = Boolean(lowAxis) && (
                    lowS.segments.some((segment) => segment.segmentId === lowAnchor.segmentId && segmentLeans(segment))
                    || highS.segments.some((segment) => segmentLeans(segment) && Math.max(segment.start.z, segment.end.z) > atZ)
                );
                if (leanInvolved && lowAxis) {
                    const alongShaft = solveShaftRelativeBraceRise(
                        highS,
                        atZ,
                        lowAnchor.pos,
                        lowAxis,
                        Math.sin(Math.atan(slope)),
                        minRiseMm,
                        highS.topReferenceZ - atZ,
                    );
                    if (alongShaft !== null) rises.push(alongShaft);
                }
                // The plate-relative rises serve vertical shafts only: where a
                // shaft leans, the brace takes 45° to it or is not placed.
                const plateRelative = !shaftRelativeOnly && !leanInvolved;
                if (plateRelative && converged) {
                    rises.push({ rise: dzGuess, axis: null });
                } else if (plateRelative) {
                    const solved = solveBraceRise(riseAt, Math.max(minRiseMm, EPS), highS.topReferenceZ - atZ);
                    if (solved !== null) rises.push({ rise: solved, axis: null });
                    if (unsettledButUsable) rises.push({ rise: dzGuess, axis: null });
                }

                const joinedIds = new Set([lowS.supportId, highS.supportId]);
                // The brace a rise lands, or null when a limit refuses it.
                // The span and grid limits read the brace across the shafts: its
                // plan run on vertical trunks, and on a lean the part of it
                // square to the shaft axis, which is the same thing tilted.
                const fit = (rise: number, axis: Vec3 | null) => {
                    if (atZ >= lowS.topReferenceZ - 0.1 || atZ + rise >= highS.topReferenceZ - 0.1) return null;
                    const anchor = resolveAnchorAtZ(highS, atZ + rise);
                    if (!anchor) return null;
                    let runX = anchor.pos.x - lowAnchor.pos.x;
                    let runY = anchor.pos.y - lowAnchor.pos.y;
                    let climb = rise;
                    if (axis) {
                        const runZ = anchor.pos.z - lowAnchor.pos.z;
                        climb = runX * axis.x + runY * axis.y + runZ * axis.z;
                        runX -= climb * axis.x;
                        runY -= climb * axis.y;
                    }
                    if (lattice) {
                        const length = Math.hypot(anchor.pos.x - lowAnchor.pos.x, anchor.pos.y - lowAnchor.pos.y, rise);
                        const across = Math.sqrt(Math.max(0, length * length - climb * climb));
                        const combinedRadius = (lowAnchor.hostDiameterMm + anchor.hostDiameterMm) / 2;
                        if (across < Math.max(combinedRadius, settings.braceDiameterMm) - EPS) return null;
                    }
                    if (!ignoreMaxDistance && climb > maxRun * slope + EPS) return null;
                    if (activeGridSettings.enabled && !gridDiagonalPairKeys.has(pairKey(lowS.supportId, highS.supportId))) {
                        if (!ignoreMaxDistance && !isCardinalDelta(runX, runY, activeGridSettings.spacingMm)) return null;
                    }
                    if (!ignoreMaxDistance && Math.sqrt(runX * runX + runY * runY) > settings.maxBraceLengthMm + EPS) return null;
                    if (!linePassesMeshClearance(lowAnchor.pos, anchor.pos, lowAnchor.modelId, settings.braceDiameterMm)) return null;
                    if (braceRunsThroughOtherShaft(lowAnchor.pos, anchor.pos, braceRadiusMm, obstacles, joinedIds)) return null;
                    return { highAnchor: anchor, dx: runX, dy: runY };
                };

                let landed: ReturnType<typeof fit> = null;
                for (const { rise, axis } of rises) {
                    landed = fit(rise, axis);
                    if (landed) break;
                }
                if (!landed) return null;
                const { highAnchor, dx, dy } = landed;

                const sId = createKnotId(), eId = createKnotId(), bId = createBraceId();
                generatedKnots[sId] = { id: sId, parentShaftId: lowAnchor.segmentId, t: lowAnchor.t, pos: lowAnchor.pos, diameter: lowAnchor.hostDiameterMm + JOINT_DIAMETER_OFFSET_MM };
                generatedKnots[eId] = { id: eId, parentShaftId: highAnchor.segmentId, t: highAnchor.t, pos: highAnchor.pos, diameter: highAnchor.hostDiameterMm + JOINT_DIAMETER_OFFSET_MM };
                generatedBraces[bId] = { id: bId, modelId: lowAnchor.modelId, startKnotId: sId, endKnotId: eId, profile: braceProfile, debugSection: section, generatedBy: 'autoBracing' };
                if (lattice) linkedPairs.add(pairKey(lowS.supportId, highS.supportId));
                const orientedKey = `${lowS.supportId}>${highS.supportId}`;
                const lowZs = braceLowZsByOrientedPair.get(orientedKey) ?? [];
                lowZs.push(lowAnchor.pos.z);
                braceLowZsByOrientedPair.set(orientedKey, lowZs);

                // Only trunk↔trunk braces count toward the two-axis stability
                // contract — braces to kickstands are the kickstand's own bracing.
                if (isAutoBraceableShaftType(lowS.supportKind) && isAutoBraceableShaftType(highS.supportKind)) {
                    const angleRad = normalizeAxisAngleRad(Math.atan2(dy, dx));
                    for (const tid of [lowS.supportId, highS.supportId]) {
                        const list = bracedAxesByTrunkId.get(tid) ?? [];
                        list.push(angleRad);
                        bracedAxesByTrunkId.set(tid, list);
                    }
                }
                return highAnchor.pos.z;
            };
        // A lattice preset braces each pair as one continuous truss: every link
        // starts where the one before it landed, on the other post, at 45° to
        // the shafts. Between vertical posts that is a zigzag; on a 45° lean it
        // alternates a level and an upright member. The fixed ladder below is
        // for the other presets.
        if (lattice) {
            runContinuousTrussChains(pairs, settings.initialDistanceMm, maxZ, place);
        }
        // Zigzag runs as continuous per-edge chains (each link starts where
        // the previous ended, stepping by its own rise) rather than the
        // fixed-interval ladder — patternInterval does not apply to it.
        // The chain still climbs at least this per link; the floor is
        // independent of initialDistanceMm / patternIntervalMm, which describe
        // where tiers start, not how tight a single chain may be.
        const zigZagMinRiseMm = AUTO_BRACING_HARD_RULES.minZigZagRiseMm;
        if (!lattice && settings.initialPattern === 'zigZag') {
            runZigZagChain(pairs, settings.initialDistanceMm, maxZ, 'initial', place, zigZagMinRiseMm);
        } else if (!lattice && settings.repeatingPattern === 'zigZag') {
            runZigZagChain(
                pairs,
                settings.initialDistanceMm + settings.patternIntervalMm,
                maxZ,
                'repeating',
                place,
                zigZagMinRiseMm,
            );
        }
        // The truss chains are the lattice preset's whole pattern: no ladder.
        (lattice ? [] : ladder).forEach((anchorZ, tierIndex) => {
            const isInitial = tierIndex === 0;
            const pattern = isInitial ? settings.initialPattern : settings.repeatingPattern;
            // Zigzag tiers are covered by the chains above.
            if (pattern === 'zigZag') return;
            const placeAtTier = (lowS: SupportSample, highS: SupportSample, section: 'initial' | 'repeating') =>
                place(lowS, highS, section, anchorZ);
            if (isInitial) {
                applyInitialPattern(pairs, pattern, placeAtTier);
                return;
            }

            const trellisPairs = pairs.filter((pair) => pair.lateralTrellis);
            const structuralPairs = pairs.filter((pair) => !pair.lateralTrellis);
            applyRepeatingPattern(structuralPairs, pattern, placeAtTier);

            if (pattern === 'crossDiagonal') {
                // Keep the selected Cross Diagonal pattern for the primary
                // spanning braces. The side trellis uses one alternating
                // diagonal per tier, avoiding a full X on every neighboring bay.
                trellisPairs.forEach((pair, pairIndex) => {
                    const reverse = (tierIndex + pairIndex) % 2 === 1;
                    placeAtTier(
                        reverse ? pair.b : pair.a,
                        reverse ? pair.a : pair.b,
                        'repeating',
                    );
                });
            } else {
                applyRepeatingPattern(trellisPairs, pattern, placeAtTier);
            }
        });

        if (lattice) {
            // Fixed tiers can all miss a clear window between a pair of shafts.
            // Retry only pairs already selected by the sparse lattice.
            for (const { a, b, hDist } of pairs) {
                if (!isAutoBraceableShaftType(a.supportKind) || !isAutoBraceableShaftType(b.supportKind)) continue;
                const key = pairKey(a.supportId, b.supportId);
                if (linkedPairs.has(key)) continue;
                for (const [low, high] of [[a, b], [b, a]]) {
                    const start = Math.max(low.bottomReferenceZ, high.bottomReferenceZ) + 0.1;
                    const end = Math.min(low.topReferenceZ, high.topReferenceZ - hDist * slope) - 0.1;
                    if (end <= start) continue;
                    for (const fraction of [0.5, 0.25, 0.75, 0.05, 0.95]) {
                        place(low, high, 'repeating', start + (end - start) * fraction);
                        if (linkedPairs.has(key)) break;
                    }
                    if (linkedPairs.has(key)) break;
                }
            }
        }

        // The router leans a trunk where it leaves the tip, so the lean sits at
        // the top of the shaft, above the last tier the fixed ladder reached:
        // with the default 2 mm start and 8 mm interval, a lean from 12 to
        // 17 mm is never touched. Each pair whose lean no brace reached gets one
        // try inside it, in each direction, which on a 45° lean is the level and
        // the upright member of the sheared lattice.
        for (const { a, b } of pairs) {
            if (!isAutoBraceableShaftType(a.supportKind) || !isAutoBraceableShaftType(b.supportKind)) continue;
            for (const [low, high] of [[a, b], [b, a]]) {
                const zone = leanZone(low, high);
                if (!zone) continue;
                const orientedKey = `${low.supportId}>${high.supportId}`;
                const braced = () => (braceLowZsByOrientedPair.get(orientedKey) ?? []).some((z) => z >= zone.lo - LEAN_ZONE_COVERED_SLACK_MM);
                if (braced()) continue;
                for (const fraction of [0.5, 0.25, 0.1, 0.01]) {
                    place(low, high, 'repeating', zone.lo + (zone.hi - zone.lo) * fraction, 0, true);
                    if (braced()) break;
                }
            }
        }
    }

    // ── Post-ladder reconciliation ──────────────────────────────────
    // Kickstands are generated from the PRELIMINARY pairing, before the
    // ladder places real trunk-to-trunk braces. A kickstand whose host trunk
    // ended up with two qualified trunk-trunk brace axes is redundant — drop
    // it (and its braces/knots) so the forest braces trunks together instead
    // of stacking a kickstand next to an already-stable trunk.
    if (generatedStabilisers.length > 0 && bracedAxesByTrunkId.size > 0) {
        const drops = new Set<string>();
        for (const build of generatedStabilisers) {
            const hostTrunkId = segmentOwnerTrunkId.get(build.kickstand.hostSegmentId);
            if (!hostTrunkId) continue;
            const axes = bracedAxesByTrunkId.get(hostTrunkId) ?? [];
            if (hasQualifiedTwoAxisBracing(axes, AUTO_BRACING_HARD_RULES.minAxisSeparationDeg)) {
                drops.add(build.kickstand.id);
            }
        }

        if (drops.size > 0) {
            const droppedSegmentIds = new Set<string>();
            for (const id of drops) {
                const ks = stabiliserState.kickstands[id];
                if (!ks) continue;
                for (const seg of ks.segments) droppedSegmentIds.add(seg.id);
            }

            const keptStabilisers: StabiliserSource['kickstands'] = {};
            const keptRoots: StabiliserSource['roots'] = {};
            const keptKnots: StabiliserSource['knots'] = {};
            for (const [id, ks] of Object.entries(stabiliserState.kickstands)) {
                if (drops.has(id)) continue;
                keptStabilisers[id] = ks;
                const root = stabiliserState.roots[ks.rootId];
                if (root) keptRoots[root.id] = root;
                const knot = stabiliserState.knots[ks.hostKnotId];
                if (knot) keptKnots[knot.id] = knot;
            }
            stabiliserState = { ...stabiliserState, kickstands: keptStabilisers, roots: keptRoots, knots: keptKnots };

            // Drop braces + knots attached to the removed kickstands.
            for (const [bId, brace] of Object.entries(generatedBraces)) {
                const sk = generatedKnots[brace.startKnotId];
                const ek = generatedKnots[brace.endKnotId];
                const touchesDropped = (sk && droppedSegmentIds.has(sk.parentShaftId))
                    || (ek && droppedSegmentIds.has(ek.parentShaftId));
                if (touchesDropped) {
                    delete generatedBraces[bId];
                    if (sk) delete generatedKnots[brace.startKnotId];
                    if (ek) delete generatedKnots[brace.endKnotId];
                }
            }
        }
    }

    nextSnapshot.knots = { ...nextSnapshot.knots, ...generatedKnots };
    nextSnapshot.braces = { ...keptBraces, ...generatedBraces };

    const generatedBraceCount = Object.keys(generatedBraces).length;
    const removedBraceCount = Object.keys(snapshot.braces).length;
    const changed = generatedBraceCount > 0 || removedBraceCount > 0 || replacedStabilisers.length > 0 || generatedStabiliserIds.size > 0;

    // Fold the kickstand result back in: nextSnapshot was spread from the input
    // and still holds the pre-regeneration kickstands.
    // Only kickstand-owned roots and knots: stabiliserState comes from the input
    // snapshot, so a wholesale merge would restore the pruned brace knots.
    const snapshotWithStabilisers: SupportState = {
        ...nextSnapshot,
        kickstands: stabiliserState.kickstands,
        roots: { ...nextSnapshot.roots },
        knots: { ...nextSnapshot.knots },
        selectedId: selectedStabiliserCleared ? null : nextSnapshot.selectedId,
    };
    for (const ks of replacedStabilisers) delete snapshotWithStabilisers.roots[ks.rootId];
    for (const kickstand of Object.values(stabiliserState.kickstands)) {
        const root = stabiliserState.roots[kickstand.rootId];
        if (root) snapshotWithStabilisers.roots[root.id] = root;
        const hostKnot = stabiliserState.knots[kickstand.hostKnotId];
        if (hostKnot) snapshotWithStabilisers.knots[hostKnot.id] = hostKnot;
    }

    return {
        snapshot: snapshotWithStabilisers,
        generatedBraceCount,
        removedBraceCount,
        skippedSupportCount: trunkSamples.length - groupedIds.size,
        changed,
        status: changed ? 'complete' : 'no-eligible-supports',
    };
}

export function runAutoBracing(): AutoBraceResult {
    const before = cloneSupportState(getSnapshot());
    // Bracing on its own (the panel's button, the Magic Prep stage) braces as
    // the active preset does: a lattice preset's cage is re-braced as its
    // continuous lattice, not as a default forest.
    const sizingPreset = getSettings().autoSupport?.sizingPreset;
    const placement = getLatticeProfile(sizingPreset)
        ? {
            sizingPreset,
            modelIds: [...new Set([...Object.values(before.trunks), ...Object.values(before.branches)].map((s) => s.modelId))],
        }
        : undefined;
    const built = buildAutoBracedSnapshot(before, getSettings().autoBracing, placement);
    if (!built.changed) return built;

    setSnapshot(built.snapshot);
    pushSupportHistory({
        type: SUPPORT_AUTO_BRACE_REPLACE,
        payload: {
            before,
            after: built.snapshot,
        },
    });
    return built;
}

/**
 * Removes every brace of one model and returns how many went.
 *
 * The whole sweep is one cascade, one state write, and one history entry: the
 * payload is a before/after pair, which is what makes it one undo step rather
 * than one per brace. Removing brace by brace rebuilt the dependency graph per
 * brace, so Clear All was quadratic in brace count and froze the main thread.
 */
export function clearBracesForModel(modelId: string | null | undefined): number {
    if (!modelId) return 0;

    const braceIds = Object.values(getSnapshot().braces)
        .filter((brace) => brace.modelId === modelId)
        .map((brace) => brace.id);
    if (braceIds.length === 0) return 0;

    const before = cloneSupportState(getSnapshot());
    removeSupportEntities(braceIds.map((id) => ({ collection: 'braces', id })));

    pushSupportHistory({
        type: SUPPORT_AUTO_BRACE_REPLACE,
        payload: {
            before,
            after: cloneSupportState(getSnapshot()),
        },
    });
    return braceIds.length;
}

type BuildSnapshotResult = AutoBraceResult & { snapshot: SupportState };
