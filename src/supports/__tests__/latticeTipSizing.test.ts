import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveSizingBand, sizeParameters } from '../autoSupport/parameterSizing';
import { latticeProfiles } from '../autoSupport/latticeProfiles';
import type { CandidatePoint } from '../autoSupport/types';

/**
 * The lattice presets change the contact (diameter, penetration, sphere), not
 * the cone the router builds and the forest renders.
 *
 * A 1 mm cone left the router no room on a steep face: the socket end of a cone
 * leaning past atan(length / body radius) rises over its own contact, so every
 * trunk on a 60° face was refused and the face was carried by twigs off the
 * model. And the router validated a 0.6–0.8 mm body that the forest then widened
 * to the shaft (`syncContactConeDiameters`), so a cone it had cleared could end
 * up over its contact anyway.
 */

// A contact on a face 60° from horizontal, facing down and out.
const steepCandidate: CandidatePoint = {
    id: 'steep',
    tipPos: { x: 0, y: 0, z: 16 },
    tipNormal: { x: Math.sin(Math.PI / 3), y: 0, z: -Math.cos(Math.PI / 3) },
    modelId: 'm',
    source: 'overhang',
    islandAreaMm2: 4,
    zHeight: 16,
    priority: 0,
};

for (const [id, profile] of Object.entries(latticeProfiles)) {
    test(`${profile.name} keeps the band's cone length`, () => {
        const sized = sizeParameters(steepCandidate, 1, undefined, id);
        assert.equal(sized.tipLengthMm, resolveSizingBand(id).tipLengthMm);
    });

    test(`${profile.name} sizes the cone body the forest will render`, () => {
        const sized = sizeParameters(steepCandidate, 1, undefined, id);
        assert.equal(sized.tipBodyDiameterMm, sized.shaftDiameterMm);
    });

    test(`${profile.name} still applies its own contact`, () => {
        const sized = sizeParameters(steepCandidate, 1, undefined, id);
        assert.equal(sized.tipContactDiameterMm, profile.tip.contactDiameterMm);
        assert.equal(sized.tipPenetrationMm, profile.tip.penetrationMm);
        assert.equal(sized.tipUseProfilePenetration, true);
        assert.equal(sized.tipSphereDiameterMm, profile.tip.sphereDiameterMm);
    });
}
