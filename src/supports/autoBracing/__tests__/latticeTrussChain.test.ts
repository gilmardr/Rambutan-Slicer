import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAutoBracedSnapshot } from '../autoBrace';
import { createDefaultAutoBracingSettings } from '../settings';
import { createEmptySupportCollections } from '../../supportTypeRegistry';
import type { SupportState, Vec3 } from '../../types';

/**
 * A lattice preset braces two posts as one Warren truss: each brace starts on
 * the post the one before it landed on, at the height it landed, and runs to
 * the other post at 45° to the shafts. Between vertical posts the chain
 * zigzags; on a 45° lean it alternates a level and an upright member.
 */

/** Posts in a row along X, `spacing` apart: vertical to `kinkZ`, then `drift` mm of lean in X to `topZ`. */
function row(count: number, spacing: number, kinkZ: number, topZ: number, drift: number): SupportState {
    const snapshot: SupportState = {
        ...createEmptySupportCollections(),
        selectedId: null,
        selectedCategory: null,
        hoveredId: null,
        hoveredCategory: 'none',
        interactionWarning: null,
    };
    for (let i = 0; i < count; i++) {
        const x = i * spacing;
        snapshot.roots[`r${i}`] = {
            id: `r${i}`,
            modelId: 'm',
            transform: { pos: { x, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 } },
            diameter: 3,
            diskHeight: 0.5,
            coneHeight: 0.5,
        };
        snapshot.trunks[`t${i}`] = {
            id: `t${i}`,
            typeId: 'trunk',
            modelId: 'm',
            rootId: `r${i}`,
            segments: drift > 0
                ? [
                    { id: `v${i}`, diameter: 1, topJoint: { id: `jv${i}`, pos: { x, y: 0, z: kinkZ }, diameter: 1.2 } },
                    { id: `d${i}`, diameter: 1, topJoint: { id: `jd${i}`, pos: { x: x + drift, y: 0, z: topZ }, diameter: 1.2 } },
                ]
                : [{ id: `v${i}`, diameter: 1, topJoint: { id: `jv${i}`, pos: { x, y: 0, z: topZ }, diameter: 1.2 } }],
        };
    }
    return snapshot;
}

type Link = { from: Vec3; to: Vec3; fromPost: string; toPost: string };

/** The braces between posts 0 and 1, low end first, in climbing order. */
function linksBetween0And1(snapshot: SupportState): Link[] {
    const post = (segmentId: string) => segmentId.slice(1);
    return Object.values(snapshot.braces)
        .map((brace) => {
            const a = snapshot.knots[brace.startKnotId]!;
            const b = snapshot.knots[brace.endKnotId]!;
            const [lo, hi] = a.pos.z <= b.pos.z ? [a, b] : [b, a];
            return { from: lo.pos, to: hi.pos, fromPost: post(lo.parentShaftId), toPost: post(hi.parentShaftId) };
        })
        .filter((link) => new Set([link.fromPost, link.toPost]).size === 2
            && [link.fromPost, link.toPost].every((p) => p === '0' || p === '1'))
        .sort((x, y) => x.from.z - y.from.z || x.to.z - y.to.z);
}

const near = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.05;

test('the truss never places the same brace twice', () => {
    for (const [kinkZ, topZ, drift] of [[20, 20, 0], [4, 18, 14], [10, 18, 4.6]] as const) {
        const result = buildAutoBracedSnapshot(row(4, 4, kinkZ, topZ, drift), createDefaultAutoBracingSettings(),
            { sizingPreset: 'sculpture-lattice', modelIds: ['m'] });
        const seen = new Set<string>();
        for (const brace of Object.values(result.snapshot.braces)) {
            const ends = [result.snapshot.knots[brace.startKnotId]!.pos, result.snapshot.knots[brace.endKnotId]!.pos]
                .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`)
                .sort()
                .join('|');
            assert.ok(!seen.has(ends), `a brace is placed twice (${ends}) on the ${drift ? 'lean' : 'vertical'} row`);
            seen.add(ends);
        }
    }
});

function assertChained(links: Link[], label: string) {
    assert.ok(links.length >= 3, `${label}: ${links.length} links between the posts`);
    for (let k = 1; k < links.length; k++) {
        const previous = links[k - 1];
        const current = links[k];
        // The next link starts where this one landed, so they share a point.
        const joined = near(previous.to, current.from) || near(previous.to, current.to)
            || near(previous.from, current.from);
        assert.ok(joined, `${label}: link ${k} does not start where link ${k - 1} ended`);
    }
}

test('between vertical posts the lattice is one zigzag, each brace starting where the last ended', () => {
    const result = buildAutoBracedSnapshot(row(3, 4, 20, 20, 0), createDefaultAutoBracingSettings(),
        { sizingPreset: 'sculpture-lattice', modelIds: ['m'] });
    const links = linksBetween0And1(result.snapshot);
    assertChained(links, 'vertical');
    for (const link of links) {
        const rise = Math.abs(link.to.z - link.from.z);
        const run = Math.hypot(link.to.x - link.from.x, link.to.y - link.from.y);
        assert.ok(Math.abs(rise - run) < 0.05, 'a vertical-post link is a 45° diagonal');
    }
    // A zigzag, not stacked X's: no two links between the posts cross.
    for (let k = 1; k < links.length; k++) {
        assert.ok(links[k].from.z >= links[k - 1].to.z - 0.05 || near(links[k].from, links[k - 1].to),
            'links climb one after another instead of crossing');
    }
});

test('on a 45° lean the chain alternates a level and an upright member', () => {
    // Vertical to 4 mm, then 14 mm of lean in X up to 18 mm: the posts lean along their own row.
    const result = buildAutoBracedSnapshot(row(3, 4, 4, 18, 14), createDefaultAutoBracingSettings(),
        { sizingPreset: 'sculpture-lattice', modelIds: ['m'] });
    const onLean = linksBetween0And1(result.snapshot).filter((link) => link.from.z > 4.5);
    assertChained(onLean, 'lean');
    const kinds = onLean.map((link) => {
        const rise = Math.abs(link.to.z - link.from.z);
        const run = Math.hypot(link.to.x - link.from.x, link.to.y - link.from.y);
        return rise < 0.05 ? 'level' : run < 0.05 ? 'upright' : 'other';
    });
    assert.ok(!kinds.includes('other'), `every link on the lean is level or upright (${kinds.join(', ')})`);
    for (let k = 1; k < kinds.length; k++) assert.notEqual(kinds[k], kinds[k - 1], 'level and upright alternate');
});


test('one long lateral arm gets a single tapered partner with braces above and below the bend', () => {
    const placement = { sizingPreset: 'sculpture-lattice', modelIds: ['m'] };
    const settings = createDefaultAutoBracingSettings();
    const result = buildAutoBracedSnapshot(row(1, 4, 20, 34, 14), settings, placement);
    const state = result.snapshot;
    const partners = Object.values(state.kickstands);
    assert.equal(partners.length, 1);
    const rail = partners[0];
    const base = state.roots[rail.rootId].transform.pos;
    const bend = rail.segments[0].topJoint!.pos;
    assert.deepEqual([bend.x, bend.y], [base.x, base.y]);
    const joinedShafts = Object.values(state.braces).flatMap((brace) =>
        [state.knots[brace.startKnotId]!.parentShaftId, state.knots[brace.endKnotId]!.parentShaftId]);
    assert.ok(joinedShafts.includes('v0'), 'lower column is braced');
    assert.ok(joinedShafts.includes('d0'), 'upper arm is braced');
    const again = buildAutoBracedSnapshot(state, settings, placement).snapshot;
    assert.equal(Object.keys(again.roots).length, 2, 'regenerating keeps only the current feet');
    assert.equal(Object.keys(again.knots).length, Object.keys(state.knots).length);
});

test('a short isolated shaft has no extra foot or braces', () => {
    for (const drift of [0, 2]) {
        const result = buildAutoBracedSnapshot(row(1, 4, 6, 10, drift), createDefaultAutoBracingSettings(),
            { sizingPreset: 'fine-lattice', modelIds: ['m'] });
        assert.equal(Object.keys(result.snapshot.kickstands).length, 0);
        assert.equal(result.generatedBraceCount, 0);
    }
});
