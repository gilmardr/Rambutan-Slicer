import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAutoBracedSnapshot, runAutoBracing } from '../autoBrace';
import { getSettings, updateAutoSupportSettings } from '../../Settings/state';
import { getSnapshot, setSnapshot } from '../../state';
import { createDefaultAutoBracingSettings } from '../settings';
import { createEmptySupportCollections } from '../../supportTypeRegistry';
import type { SupportState } from '../../types';

/**
 * A lattice preset braces the whole height as one continuous lattice: each 45°
 * brace starts where the one below it ends, so the X's stack into diamonds. The
 * fixed 8 mm tier interval left them as clusters at 2 and 10 mm with bare shaft
 * between.
 */

function verticalForest(spacingMm: number, topZ: number): SupportState {
    const snapshot: SupportState = {
        ...createEmptySupportCollections(),
        selectedId: null,
        selectedCategory: null,
        hoveredId: null,
        hoveredCategory: 'none',
        interactionWarning: null,
    };
    let i = 0;
    for (let ix = 0; ix < 3; ix++) {
        for (let iy = 0; iy < 2; iy++, i++) {
            const x = ix * spacingMm, y = iy * spacingMm;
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
                segments: [{ id: `s${i}`, diameter: 1, topJoint: { id: `j${i}`, pos: { x, y, z: topZ }, diameter: 1.2 } }],
            };
        }
    }
    return snapshot;
}

/** Low-end heights of the braces between each pair, sorted, and the pair plan spacing. */
const pairSpacing = new Map<string, number>();
function braceHeightsByPair(snapshot: SupportState): Map<string, number[]> {
    const byPair = new Map<string, number[]>();
    for (const brace of Object.values(snapshot.braces)) {
        const a = snapshot.knots[brace.startKnotId]!;
        const b = snapshot.knots[brace.endKnotId]!;
        const key = [a.parentShaftId, b.parentShaftId].sort().join('-');
        pairSpacing.set(key, Math.hypot(b.pos.x - a.pos.x, b.pos.y - a.pos.y));
        const list = byPair.get(key) ?? [];
        list.push(Math.min(a.pos.z, b.pos.z));
        byPair.set(key, list);
    }
    for (const list of byPair.values()) list.sort((x, y) => x - y);
    return byPair;
}

for (const preset of ['sculpture-lattice', 'fine-lattice']) {
    test(`${preset}: braced pairs carry a brace every trunk spacing up the shaft`, () => {
        const spacing = 2.5;
        const result = buildAutoBracedSnapshot(verticalForest(spacing, 20), createDefaultAutoBracingSettings(),
            { sizingPreset: preset, modelIds: ['m'] });
        const byPair = braceHeightsByPair(result.snapshot);
        assert.ok(byPair.size > 0, 'the forest is braced');
        for (const [pair, heights] of byPair) {
            const own = Math.max(spacing, pairSpacing.get(pair) ?? spacing);
            // From the first tier up to where a 45° brace still fits under the top.
            assert.ok(heights[heights.length - 1] >= 20 - own - spacing - 0.5,
                `pair ${pair} stops at ${heights[heights.length - 1].toFixed(1)} mm on 20 mm shafts`);
            for (let k = 1; k < heights.length; k++) {
                const gap = heights[k] - heights[k - 1];
                assert.ok(gap <= own + 0.5, `pair ${pair} leaves ${gap.toFixed(1)} mm bare between braces`);
            }
        }
    });
}

test('bracing on its own uses the active lattice preset', () => {
    // The panel button and the Magic Prep stage call runAutoBracing, which named
    // no preset and re-braced a lattice cage as a default forest.
    const previous = getSettings().autoSupport.sizingPreset;
    updateAutoSupportSettings({ sizingPreset: 'sculpture-lattice' });
    try {
        setSnapshot(verticalForest(2.5, 20));
        runAutoBracing();
        const byPair = braceHeightsByPair(getSnapshot());
        assert.ok(byPair.size > 0, 'the forest is braced');
        const tiers = new Set([...byPair.values()].flat().map((z) => Math.round(z * 10) / 10));
        assert.ok(tiers.size >= 5, `braces at ${tiers.size} heights: the lattice is continuous, not the 8 mm default`);
    } finally {
        updateAutoSupportSettings({ sizingPreset: previous });
    }
});

test('the default bracing keeps its configured tier interval', () => {
    const result = buildAutoBracedSnapshot(verticalForest(2.5, 20), createDefaultAutoBracingSettings());
    const heights = new Set([...braceHeightsByPair(result.snapshot).values()].flat().map((z) => Math.round(z)));
    assert.deepEqual([...heights].sort((a, b) => a - b), [2, 10, 18].filter((z) => heights.has(z)));
});
