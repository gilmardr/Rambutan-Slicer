import assert from 'node:assert/strict';
import test from 'node:test';

import {
    resetToActivePreset,
    setActiveAutoSupportPreset,
} from '../Settings/autoSupportPresets';
import { getRaftSettings, setRaftSettings, updateRaftSettings } from '../Rafts/Crenelated/RaftState';
import { DEFAULT_RAFT_SETTINGS } from '../Rafts/Crenelated/RaftDefaults';
import type { RaftSettings } from '../Rafts/Crenelated/RaftTypes';

/**
 * A lattice preset writes its own raft (solid, no wall, relief openings) over
 * the scene's. Leaving the lattice for a preset that has no raft of its own must
 * hand the user's raft back, or one look at a lattice changes the raft for good.
 */

const USER_RAFT: RaftSettings = {
    ...DEFAULT_RAFT_SETTINGS,
    bottomMode: 'solid',
    wallEnabled: true,
    thickness: 1.2,
    baseReliefEnabled: false,
    baseReliefPattern: DEFAULT_RAFT_SETTINGS.baseReliefPattern,
    baseReliefHoleDiameterMm: 4,
    baseReliefPitchMm: 9,
};

const LATTICE_KEYS = [
    'bottomMode',
    'wallEnabled',
    'thickness',
    'baseReliefEnabled',
    'baseReliefPattern',
    'baseReliefHoleDiameterMm',
    'baseReliefPitchMm',
] as const;

function pick(settings: RaftSettings) {
    return Object.fromEntries(LATTICE_KEYS.map((key) => [key, settings[key]]));
}

function startFromUserRaft(): void {
    setActiveAutoSupportPreset('medium');
    setRaftSettings(USER_RAFT);
}

test('leaving a lattice preset restores the raft the user had before it', () => {
    startFromUserRaft();

    setActiveAutoSupportPreset('sculpture-lattice');
    const lattice = getRaftSettings();
    assert.equal(lattice.thickness, 0.4);
    assert.equal(lattice.baseReliefEnabled, true);
    assert.equal(lattice.wallEnabled, false);

    setActiveAutoSupportPreset('light');
    assert.deepEqual(pick(getRaftSettings()), pick(USER_RAFT));
});

test('a lattice-to-lattice switch keeps the raft from before the first lattice', () => {
    startFromUserRaft();

    setActiveAutoSupportPreset('sculpture-lattice');
    setActiveAutoSupportPreset('fine-lattice');
    assert.equal(getRaftSettings().thickness, 0.5, 'the second lattice applies its own raft');

    setActiveAutoSupportPreset('heavy');
    assert.deepEqual(pick(getRaftSettings()), pick(USER_RAFT));
});

test('a raft field the user edited under the lattice keeps the edit', () => {
    startFromUserRaft();

    setActiveAutoSupportPreset('sculpture-lattice');
    updateRaftSettings({ thickness: 0.8 });

    setActiveAutoSupportPreset('medium');
    const raft = getRaftSettings();
    assert.equal(raft.thickness, 0.8, 'the hand edit is not reverted');
    assert.equal(raft.wallEnabled, true, 'untouched lattice fields return to the user value');
    assert.equal(raft.baseReliefEnabled, false);
    assert.equal(raft.baseReliefPitchMm, 9);
});

test('re-applying the active lattice does not take the lattice raft as the user raft', () => {
    startFromUserRaft();

    setActiveAutoSupportPreset('sculpture-lattice');
    resetToActivePreset();

    setActiveAutoSupportPreset('medium');
    assert.deepEqual(pick(getRaftSettings()), pick(USER_RAFT));
});

test('switching between presets without a raft leaves the raft alone', () => {
    startFromUserRaft();
    updateRaftSettings({ thickness: 0.9 });

    setActiveAutoSupportPreset('light');
    setActiveAutoSupportPreset('heavy');
    assert.equal(getRaftSettings().thickness, 0.9);
    assert.equal(getRaftSettings().wallEnabled, true);
});

test('a restore happens once: later preset changes do not rewrite the raft again', () => {
    startFromUserRaft();

    setActiveAutoSupportPreset('sculpture-lattice');
    setActiveAutoSupportPreset('medium');
    updateRaftSettings({ thickness: 0.7, wallEnabled: false });

    setActiveAutoSupportPreset('light');
    assert.equal(getRaftSettings().thickness, 0.7);
    assert.equal(getRaftSettings().wallEnabled, false);
});
