import { getKernel, KernelHandle } from '../../../src/kernel';

describe('T2.1 Topology ID stability invariants', () => {
    const handles: KernelHandle[] = [];

    afterEach(async () => {
        const kernel = getKernel();
        for (const h of handles.splice(0)) {
            await kernel.lifecycle.disposeHandle(h);
        }
    });

    it('preserves all 6 faceIds 1:1 across cloneHandle without mutating original', async () => {
        const kernel = getKernel();
        const boxRes = await kernel.primitives.createBox({
            center: [0, 0, 0],
            size: [10, 20, 30],
        });
        expect(boxRes.ok).toBe(true);
        if (!boxRes.ok) return;
        handles.push(boxRes.value);

        const origMeshRes = await kernel.tessellation.tessellate(boxRes.value, { quality: 'standard' });
        expect(origMeshRes.ok).toBe(true);
        if (!origMeshRes.ok) return;
        const origFaceIds = origMeshRes.value.faces.map((f) => f.faceId).sort((a, b) => a - b);
        const origEdgeIds = origMeshRes.value.edges.map((e) => e.edgeId).sort((a, b) => a - b);
        expect(origFaceIds).toHaveLength(6);
        expect(origEdgeIds).toHaveLength(12);

        const cloneRes = await kernel.lifecycle.cloneHandle(boxRes.value);
        expect(cloneRes.ok).toBe(true);
        if (!cloneRes.ok) return;
        handles.push(cloneRes.value);

        const cloneMeshRes = await kernel.tessellation.tessellate(cloneRes.value, { quality: 'standard' });
        expect(cloneMeshRes.ok).toBe(true);
        if (!cloneMeshRes.ok) return;
        const cloneFaceIds = cloneMeshRes.value.faces.map((f) => f.faceId).sort((a, b) => a - b);
        const cloneEdgeIds = cloneMeshRes.value.edges.map((e) => e.edgeId).sort((a, b) => a - b);

        expect(cloneFaceIds).toEqual(origFaceIds);
        expect(cloneEdgeIds).toEqual(origEdgeIds);
    });

    it('preserves all 6 faceIds 1:1 across transformHandle while keeping original handle immutable', async () => {
        const kernel = getKernel();
        const boxRes = await kernel.primitives.createBox({
            center: [0, 0, 0],
            size: [10, 10, 10],
        });
        expect(boxRes.ok).toBe(true);
        if (!boxRes.ok) return;
        handles.push(boxRes.value);

        const origMeshRes = await kernel.tessellation.tessellate(boxRes.value, { quality: 'standard' });
        expect(origMeshRes.ok).toBe(true);
        if (!origMeshRes.ok) return;
        const origFaceIds = origMeshRes.value.faces.map((f) => f.faceId).sort((a, b) => a - b);

        // Column-major translation by (+25, -10, +5)
        const matrix = [
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            25, -10, 5, 1,
        ];
        const movedRes = await kernel.lifecycle.transformHandle(boxRes.value, matrix);
        expect(movedRes.ok).toBe(true);
        if (!movedRes.ok) return;
        handles.push(movedRes.value);

        const movedMeshRes = await kernel.tessellation.tessellate(movedRes.value, { quality: 'standard' });
        expect(movedMeshRes.ok).toBe(true);
        if (!movedMeshRes.ok) return;
        const movedFaceIds = movedMeshRes.value.faces.map((f) => f.faceId).sort((a, b) => a - b);

        expect(movedFaceIds).toEqual(origFaceIds);

        // Verify original handle centroid is untouched (CoW)
        const origProps = await kernel.queries.computeMassProperties(boxRes.value);
        const movedProps = await kernel.queries.computeMassProperties(movedRes.value);
        expect(origProps.ok && movedProps.ok).toBe(true);
        if (origProps.ok && movedProps.ok) {
            expect(origProps.value.centroid[0]).toBeCloseTo(0, 4);
            expect(origProps.value.centroid[1]).toBeCloseTo(0, 4);
            expect(origProps.value.centroid[2]).toBeCloseTo(0, 4);
            expect(movedProps.value.centroid[0]).toBeCloseTo(25, 4);
            expect(movedProps.value.centroid[1]).toBeCloseTo(-10, 4);
            expect(movedProps.value.centroid[2]).toBeCloseTo(5, 4);
        }
    });
});
