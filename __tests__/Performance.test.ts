import { performance } from 'perf_hooks';
import { SmlibKernel } from '../src/kernel/smlib';
import { CachedSerialMeshCreator } from '../src/editor/MeshCreator';

describe('SMLib Performance Benchmarks (T4.2)', () => {
    let kernel: SmlibKernel;

    beforeAll(() => {
        kernel = new SmlibKernel();
        const initRes = kernel.lifecycle.init();
        expect(initRes.ok).toBe(true);
    });

    beforeEach(() => {
        kernel.lifecycle.disposeAll();
    });

    afterEach(() => {
        kernel.lifecycle.disposeAll();
    });

    test('Primitive creation benchmark (100x box + cylinder + sphere)', () => {
        const N = 100;
        const t0 = performance.now();
        for (let i = 0; i < N; i++) {
            const b = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
            const c = kernel.primitives.createCylinder({ origin: [0, 0, 0], axis: [0, 0, 1], radius: 3, height: 10 });
            const s = kernel.primitives.createSphere({ center: [0, 0, 0], radius: 5 });
            expect(b.ok && c.ok && s.ok).toBe(true);
            if (b.ok) kernel.lifecycle.disposeHandle(b.value);
            if (c.ok) kernel.lifecycle.disposeHandle(c.value);
            if (s.ok) kernel.lifecycle.disposeHandle(s.value);
        }
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs).toBeLessThan(15000);
    });

    test('Boolean subtract & fillet benchmark (50 iterations)', () => {
        const N = 50;
        const t0 = performance.now();
        for (let i = 0; i < N; i++) {
            const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
            const cyl = kernel.primitives.createCylinder({ origin: [0, 0, -6], axis: [0, 0, 1], radius: 2, height: 12 });
            expect(box.ok && cyl.ok).toBe(true);
            if (!box.ok || !cyl.ok) continue;

            const sub = kernel.solids.booleanSubtract({ target: box.value, tools: [cyl.value] });
            expect(sub.ok).toBe(true);
            if (sub.ok) {
                const h = sub.value.handle;
                const fil = kernel.solids.filletEdges({
                    handle: h,
                    edgeIds: [0],
                    radius: 0.25,
                });
                if (fil.ok) {
                    kernel.lifecycle.disposeHandle(fil.value.handle);
                }
                kernel.lifecycle.disposeHandle(h);
            }
            kernel.lifecycle.disposeHandle(cyl.value);
            kernel.lifecycle.disposeHandle(box.value);
        }
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs).toBeLessThan(30000);
    }, 35000);

    test('Tessellation cold vs LRU cached benchmark', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const cyl = kernel.primitives.createCylinder({ origin: [0, 0, -6], axis: [0, 0, 1], radius: 2, height: 12 });
        expect(box.ok && cyl.ok).toBe(true);
        if (!box.ok || !cyl.ok) return;

        const sub = kernel.solids.booleanSubtract({ target: box.value, tools: [cyl.value] });
        expect(sub.ok).toBe(true);
        if (!sub.ok) return;

        const targetHandle = sub.value.handle;
        const meshCreator = new CachedSerialMeshCreator(256, () => kernel);

        const tCold0 = performance.now();
        const coldMesh = meshCreator.createKernelMesh(targetHandle, 'standard');
        const coldMs = performance.now() - tCold0;
        expect(coldMesh.faces.length).toBeGreaterThanOrEqual(7);

        const tWarm0 = performance.now();
        for (let i = 0; i < 100; i++) {
            const warmMesh = meshCreator.createKernelMesh(targetHandle, 'standard');
            expect(warmMesh).toBe(coldMesh);
        }
        const warm100Ms = performance.now() - tWarm0;
        expect(warm100Ms).toBeLessThan(Math.max(coldMs * 20, 50));

        kernel.lifecycle.disposeHandle(targetHandle);
        kernel.lifecycle.disposeHandle(cyl.value);
        kernel.lifecycle.disposeHandle(box.value);
    });

    test('.smb binary serialization roundtrip benchmark (50 iterations)', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;

        const N = 50;
        const t0 = performance.now();
        for (let i = 0; i < N; i++) {
            const ser = kernel.io.serializeToSmb(box.value);
            expect(ser.ok).toBe(true);
            if (!ser.ok) continue;
            expect(ser.value.byteLength).toBeGreaterThan(0);

            const deser = kernel.io.deserializeFromSmb(ser.value);
            expect(deser.ok).toBe(true);
            if (deser.ok) {
                kernel.lifecycle.disposeHandle(deser.value);
            }
        }
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs).toBeLessThan(15000);
        kernel.lifecycle.disposeHandle(box.value);
    });
});
