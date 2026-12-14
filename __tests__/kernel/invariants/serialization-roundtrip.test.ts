import { SmlibKernel } from '../../../src/kernel/smlib';
import type { RawHandle } from '../../../src/kernel/types';

describe('SMLib .smb serialization roundtrip invariant (T2.5)', () => {
    let kernel: SmlibKernel;

    beforeAll(() => {
        kernel = new SmlibKernel();
        const initRes = kernel.lifecycle.init();
        expect(initRes.ok).toBe(true);
    });

    afterAll(() => {
        kernel.lifecycle.disposeAll();
    });

    test('complex boolean solid roundtrips through .smb preserving volume, faceCount, bbox, and exact faceIds', () => {
        const outer = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const hole = kernel.primitives.createBox({ center: [0, 0, 0], size: [4, 4, 12] });
        expect(outer.ok && hole.ok).toBe(true);
        if (!outer.ok || !hole.ok) return;

        const boolRes = kernel.solids.booleanSubtract({
            target: outer.value,
            tools: [hole.value],
        });
        expect(boolRes.ok).toBe(true);
        if (!boolRes.ok) return;
        const complexHandle: RawHandle = boolRes.value.handle;

        // Capture pre-serialization ground truth
        const propsBefore = kernel.queries.computeMassProperties(complexHandle);
        const meshBefore = kernel.tessellation.tessellate(complexHandle, { quality: 'standard' });
        expect(propsBefore.ok && meshBefore.ok).toBe(true);
        if (!propsBefore.ok || !meshBefore.ok) return;

        const faceIdsBefore = meshBefore.value.faces.map((f) => f.faceId).sort((a, b) => a - b);
        expect(propsBefore.value.volume).toBeCloseTo(840, 2);
        expect(faceIdsBefore.length).toBe(propsBefore.value.faceCount);

        // Serialize to .smb Uint8Array
        const serRes = kernel.io.serializeToSmb(complexHandle);
        expect(serRes.ok).toBe(true);
        if (!serRes.ok) return;
        expect(serRes.value).toBeInstanceOf(Uint8Array);
        expect(serRes.value.byteLength).toBeGreaterThan(32);

        // Dispose original handles completely
        kernel.lifecycle.disposeHandle(complexHandle);
        kernel.lifecycle.disposeHandle(outer.value);
        kernel.lifecycle.disposeHandle(hole.value);

        // Deserialize from .smb bytes
        const deserRes = kernel.io.deserializeFromSmb(serRes.value);
        expect(deserRes.ok).toBe(true);
        if (!deserRes.ok) return;
        const restoredHandle = deserRes.value;

        const propsAfter = kernel.queries.computeMassProperties(restoredHandle);
        const meshAfter = kernel.tessellation.tessellate(restoredHandle, { quality: 'standard' });
        expect(propsAfter.ok && meshAfter.ok).toBe(true);
        if (!propsAfter.ok || !meshAfter.ok) return;

        const faceIdsAfter = meshAfter.value.faces.map((f) => f.faceId).sort((a, b) => a - b);

        // Strict assertions: volume, faceCount, boundingBox, and ALL faceIds must match
        expect(propsAfter.value.volume).toBeCloseTo(propsBefore.value.volume, 3);
        expect(propsAfter.value.faceCount).toBe(propsBefore.value.faceCount);
        expect(propsAfter.value.isManifold).toBe(true);
        for (let i = 0; i < 6; i++) {
            expect(propsAfter.value.boundingBox[i]).toBeCloseTo(propsBefore.value.boundingBox[i], 4);
        }
        expect(faceIdsAfter).toEqual(faceIdsBefore);

        kernel.lifecycle.disposeHandle(restoredHandle);
    });
});
