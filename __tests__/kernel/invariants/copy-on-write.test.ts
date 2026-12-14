import { getKernel, RawHandle } from '../../../src/kernel';

describe('T2.3 Copy-on-Write Immutability Invariants', () => {
    const handles: RawHandle[] = [];

    afterEach(() => {
        const kernel = getKernel();
        for (const h of handles.splice(0)) {
            kernel.lifecycle.disposeHandle(h);
        }
    });

    it('booleanUnion, booleanSubtract, booleanIntersect leave original target and tool completely immutable', () => {
        const kernel = getKernel();
        const targetRes = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const toolRes = kernel.primitives.createBox({ center: [5, 0, 0], size: [10, 10, 10] });
        expect(targetRes.ok && toolRes.ok).toBe(true);
        if (!targetRes.ok || !toolRes.ok) return;
        handles.push(targetRes.value, toolRes.value);

        const getFaceIds = (h: RawHandle) => {
            const m = kernel.tessellation.tessellate(h, { quality: 'standard' });
            if (!m.ok) throw new Error(m.error.message);
            return m.value.faces.map((f) => f.faceId).sort((a, b) => a - b);
        };

        const origTargetFaceIds = getFaceIds(targetRes.value);
        const origToolFaceIds = getFaceIds(toolRes.value);

        const u = kernel.solids.booleanUnion({ target: targetRes.value, tools: [toolRes.value] });
        const s = kernel.solids.booleanSubtract({ target: targetRes.value, tools: [toolRes.value] });
        const i = kernel.solids.booleanIntersect({ target: targetRes.value, tools: [toolRes.value] });
        expect(u.ok && s.ok && i.ok).toBe(true);
        if (u.ok) handles.push(u.value.handle);
        if (s.ok) handles.push(s.value.handle);
        if (i.ok) handles.push(i.value.handle);

        // Assert original target & tool are untouched: volume === 1000, faceCount === 6, identical faceIds
        const tProps = kernel.queries.computeMassProperties(targetRes.value);
        const toolProps = kernel.queries.computeMassProperties(toolRes.value);
        expect(tProps.ok && toolProps.ok).toBe(true);
        if (tProps.ok && toolProps.ok) {
            expect(Math.abs(tProps.value.volume - 1000.0)).toBeLessThan(1e-3);
            expect(tProps.value.faceCount).toBe(6);
            expect(Math.abs(toolProps.value.volume - 1000.0)).toBeLessThan(1e-3);
            expect(toolProps.value.faceCount).toBe(6);
        }

        expect(getFaceIds(targetRes.value)).toEqual(origTargetFaceIds);
        expect(getFaceIds(toolRes.value)).toEqual(origToolFaceIds);
    });
});
