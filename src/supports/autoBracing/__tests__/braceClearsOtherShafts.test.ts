import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAutoBracedSnapshot } from '../autoBrace';
import { createDefaultAutoBracingSettings } from '../settings';
import { createEmptySupportCollections } from '../../supportTypeRegistry';
import type { SupportState, Vec3 } from '../../types';

/**
 * A generated brace must not run through a shaft it does not join.
 *
 * The plan guard measured the pair's base footprints against the other posts of
 * its own group, with 0.5 mm of clearance: a 1 mm brace beside a 1 mm shaft
 * needs 1 mm between axes, posts of a neighbouring group were never looked at,
 * and a brace that leaves a leaning shaft is not where its base footprint is.
 */

type Post = { x: number; y: number; topZ?: number; lean?: { kinkZ: number; dx: number; dy: number } };

function forest(posts: Post[], shaftDiameterMm = 1): SupportState {
    const snapshot: SupportState = {
        ...createEmptySupportCollections(),
        selectedId: null,
        selectedCategory: null,
        hoveredId: null,
        hoveredCategory: 'none',
        interactionWarning: null,
    };
    posts.forEach(({ x, y, topZ = 20, lean }, i) => {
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
            segments: lean
                ? [
                    { id: `s${i}a`, diameter: shaftDiameterMm, topJoint: { id: `j${i}a`, pos: { x, y, z: lean.kinkZ }, diameter: 1.2 } },
                    { id: `s${i}b`, diameter: shaftDiameterMm, topJoint: { id: `j${i}b`, pos: { x: x + lean.dx, y: y + lean.dy, z: topZ }, diameter: 1.2 } },
                ]
                : [{ id: `s${i}a`, diameter: shaftDiameterMm, topJoint: { id: `j${i}a`, pos: { x, y, z: topZ }, diameter: 1.2 } }],
        };
    });
    return snapshot;
}

/** The shaft segments of the forest, as world segments with their trunk index. */
function shafts(posts: Post[]): Array<{ trunk: number; segmentId: string; start: Vec3; end: Vec3 }> {
    return posts.flatMap(({ x, y, topZ = 20, lean }, i) => lean
        ? [
            { trunk: i, segmentId: `s${i}a`, start: { x, y, z: 1 }, end: { x, y, z: lean.kinkZ } },
            { trunk: i, segmentId: `s${i}b`, start: { x, y, z: lean.kinkZ }, end: { x: x + lean.dx, y: y + lean.dy, z: topZ } },
        ]
        : [{ trunk: i, segmentId: `s${i}a`, start: { x, y, z: 1 }, end: { x, y, z: topZ } }]);
}

function closestDistance(p: Vec3, q: Vec3, r: Vec3, s: Vec3): number {
    // Sampled: plenty for a test, and independent of the code under test.
    let best = Infinity;
    for (let i = 0; i <= 200; i++) {
        const t = i / 200;
        const a = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t };
        for (let j = 0; j <= 200; j++) {
            const u = j / 200;
            const b = { x: r.x + (s.x - r.x) * u, y: r.y + (s.y - r.y) * u, z: r.z + (s.z - r.z) * u };
            best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
        }
    }
    return best;
}

function assertNoBraceThroughAThirdShaft(posts: Post[], { expectBraces = true } = {}) {
    const settings = createDefaultAutoBracingSettings();
    const result = buildAutoBracedSnapshot(forest(posts), settings);
    if (expectBraces) assert.ok(result.generatedBraceCount > 0, 'the forest gets braced at all');
    const all = shafts(posts);
    const clearance = settings.braceDiameterMm / 2 + 0.5;
    for (const brace of Object.values(result.snapshot.braces)) {
        const start = result.snapshot.knots[brace.startKnotId]!;
        const end = result.snapshot.knots[brace.endKnotId]!;
        const joined = new Set([start.parentShaftId, end.parentShaftId].map((id) => all.find((s) => s.segmentId === id)!.trunk));
        for (const shaft of all) {
            if (joined.has(shaft.trunk)) continue;
            // A post standing within a shaft width of a joined post is fused to
            // it: the brace end touches both, which is no crossing.
            const fused = [...joined].some((j) => Math.hypot(posts[j].x - posts[shaft.trunk].x, posts[j].y - posts[shaft.trunk].y) < 1.3);
            if (fused) continue;
            const distance = closestDistance(start.pos, end.pos, shaft.start, shaft.end);
            assert.ok(
                distance >= clearance - 0.05,
                `brace t${[...joined].join('-t')} passes ${distance.toFixed(2)} mm from t${shaft.trunk} (needs ${clearance.toFixed(2)})`,
            );
        }
    }
}

test('a post 0.7 mm off the line between two others is not run through', () => {
    assertNoBraceThroughAThirdShaft([
        { x: 0, y: 0 }, { x: 5, y: 0.7 }, { x: 10, y: 0 },
        { x: 0, y: 6 }, { x: 5, y: 6.7 }, { x: 10, y: 6 },
    ]);
});

test('a dense row of posts keeps every brace clear of the posts it passes', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const posts: Post[] = [];
    for (let i = 0; i < 24; i++) posts.push({ x: random() * 18, y: random() * 6 });
    assertNoBraceThroughAThirdShaft(posts);
});

test('a brace between leaning shafts clears a vertical post standing in its way', () => {
    // Two shafts lean towards +x from 4 mm; a vertical post stands where their
    // upper parts pass, far from either base footprint. The plan guard let a
    // brace between the two leaning shafts 0.08 mm from its axis.
    assertNoBraceThroughAThirdShaft([
        { x: 0, y: 0, topZ: 18, lean: { kinkZ: 4, dx: 8, dy: 0 } },
        { x: 0, y: 6, topZ: 18, lean: { kinkZ: 4, dx: 8, dy: 0 } },
        { x: 5, y: 3 },
    ]);
});
