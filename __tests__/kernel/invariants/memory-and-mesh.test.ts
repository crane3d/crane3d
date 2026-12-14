import {
    getKernel,
    HandleRef,
    KernelExecutionQueue,
    setKernelForTesting,
    SmlibKernel,
    type IKernel,
    type KernelMeshData,
    type KernelResult,
} from '../../../src/kernel';

function unwrap<T>(res: KernelResult<T>): T {
    if (!res.ok) {
        throw new Error(`Kernel call failed (${res.error.code} in ${res.error.operation}): ${res.error.message}`);
    }
    return res.value;
}

function computeSignedMeshVolume(mesh: KernelMeshData): number {
    let volume = 0;
    for (const face of mesh.faces) {
        const { positions, normals, indices } = face;
        for (let i = 0; i < positions.length; i++) {
            expect(Number.isFinite(positions[i])).toBe(true);
        }
        for (let i = 0; i < normals.length; i++) {
            expect(Number.isFinite(normals[i])).toBe(true);
        }
        for (let i = 0; i < indices.length; i += 3) {
            const i0 = indices[i] * 3;
            const i1 = indices[i + 1] * 3;
            const i2 = indices[i + 2] * 3;
            const x0 = positions[i0];
            const y0 = positions[i0 + 1];
            const z0 = positions[i0 + 2];
            const x1 = positions[i1];
            const y1 = positions[i1 + 1];
            const z1 = positions[i1 + 2];
            const x2 = positions[i2];
            const y2 = positions[i2 + 1];
            const z2 = positions[i2 + 2];
            const cx = y1 * z2 - z1 * y2;
            const cy = z1 * x2 - x1 * z2;
            const cz = x1 * y2 - y1 * x2;
            volume += (x0 * cx + y0 * cy + z0 * cz) / 6;
        }
    }
    return volume;
}

describe('SMLib mesh orientation, generational handle safety, and memory invariants', () => {
    let kernel: IKernel;

    beforeAll(() => {
        setKernelForTesting(new SmlibKernel());
        kernel = getKernel();
        unwrap(kernel.lifecycle.init());
    });

    afterEach(() => {
        unwrap(kernel.lifecycle.disposeAll());
    });

    afterAll(() => {
        setKernelForTesting(null);
    });

    test('Tessellated mesh signed volume is positive and within 1% of analytical volume with finite vertices/normals', () => {
        const cases: Array<{ name: string; create: () => KernelResult<ReturnType<typeof unwrap<any>>>; analyticVolume: number }> = [
            {
                name: 'Box(10,20,30)',
                create: () => kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 20, 30] }),
                analyticVolume: 6000,
            },
            {
                name: 'Sphere(r=5)',
                create: () => kernel.primitives.createSphere({ center: [0, 0, 0], radius: 5 }),
                analyticVolume: (4 / 3) * Math.PI * 125,
            },
            {
                name: 'Cylinder(r=4,h=10)',
                create: () =>
                    kernel.primitives.createCylinder({
                        origin: [0, 0, 0],
                        axis: [0, 0, 1],
                        radius: 4,
                        height: 10,
                    }),
                analyticVolume: Math.PI * 16 * 10,
            },
            {
                name: 'Torus(R=10,r=2)',
                create: () =>
                    kernel.primitives.createTorus({
                        center: [0, 0, 0],
                        axis: [0, 0, 1],
                        majorRadius: 10,
                        minorRadius: 2,
                    }),
                analyticVolume: 2 * Math.PI * Math.PI * 10 * 4,
            },
        ];

        for (const item of cases) {
            const handle = unwrap(item.create());
            const mesh = unwrap(kernel.tessellation.tessellate(handle, { quality: 'fine' }));
            const signedVol = computeSignedMeshVolume(mesh);

            expect(signedVol).toBeGreaterThan(0);
            const relError = Math.abs(signedVol - item.analyticVolume) / item.analyticVolume;
            expect(relError).toBeLessThan(0.01);

            unwrap(kernel.lifecycle.disposeHandle(handle));
        }
    });

    test('Generational handle safety rejects stale handles with INVALID_HANDLE without crashing', () => {
        const staleHandle = unwrap(kernel.primitives.createBox({ center: [0, 0, 0], size: [2, 2, 2] }));
        expect(unwrap(kernel.lifecycle.disposeHandle(staleHandle))).toBe(true);

        // Allocate a new handle that reuses the freed slot with an incremented generation.
        const freshHandle = unwrap(kernel.primitives.createBox({ center: [0, 0, 0], size: [3, 3, 3] }));
        expect(freshHandle.id).toBe(staleHandle.id);
        expect(freshHandle.generation).toBeGreaterThan(staleHandle.generation);

        const res = kernel.tessellation.tessellate(staleHandle, { quality: 'standard' });
        expect(res.ok).toBe(false);
        if (!res.ok) {
            expect(res.error.code).toBe('INVALID_HANDLE');
        }

        // Verify HandleRef retain/release lifecycle.
        const ref = new HandleRef(freshHandle, (h) => {
            kernel.lifecycle.disposeHandle(h);
        });
        ref.retain();
        ref.release();
        expect(ref.isDisposed).toBe(false);
        ref.release();
        expect(ref.isDisposed).toBe(true);
        expect(unwrap(kernel.lifecycle.getHandleStats()).activeBrepCount).toBe(0);
    });

    test('KernelExecutionQueue executes serially and cancels superseded preview channel tasks', async () => {
        const queue = new KernelExecutionQueue();
        const order: string[] = [];

        const p1 = queue.enqueue(() => {
            order.push('t1');
            return 1;
        });
        const p2 = queue.enqueue(
            () => {
                order.push('preview-old');
                return 2;
            },
            { channelId: 'preview:extrude' },
        );
        const p3 = queue.enqueue(
            () => {
                order.push('preview-new');
                return 3;
            },
            { channelId: 'preview:extrude' },
        );

        await expect(p1).resolves.toBe(1);
        await expect(p2).rejects.toMatchObject({ code: 'CANCELLED', operation: 'preview:extrude' });
        await expect(p3).resolves.toBe(3);
        expect(order).toEqual(['t1', 'preview-new']);
    });

    test(
        '10,000-iteration createBox -> tessellate -> dispose stress test leaves zero active handles and < 50 MB RSS growth',
        () => {
            // Warm up allocations before sampling baseline RSS.
            for (let i = 0; i < 100; i++) {
                const h = unwrap(kernel.primitives.createBox({ center: [0, 0, 0], size: [1, 1, 1] }));
                unwrap(kernel.tessellation.tessellate(h, { quality: 'preview' }));
                unwrap(kernel.lifecycle.disposeHandle(h));
            }

            const rssBefore = process.memoryUsage().rss;
            const iterations = 10_000;

            for (let i = 0; i < iterations; i++) {
                const h = unwrap(kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 20, 30] }));
                const mesh = unwrap(kernel.tessellation.tessellate(h, { quality: 'preview' }));
                if (mesh.faces.length !== 6) {
                    throw new Error(`Expected 6 faces at iteration ${i}, got ${mesh.faces.length}`);
                }
                unwrap(kernel.lifecycle.disposeHandle(h));
            }

            const stats = unwrap(kernel.lifecycle.getHandleStats());
            expect(stats.activeBrepCount).toBe(0);
            expect(stats.activeCurveCount).toBe(0);
            expect(stats.activeSurfaceCount).toBe(0);

            const rssAfter = process.memoryUsage().rss;
            const rssGrowthMB = (rssAfter - rssBefore) / (1024 * 1024);
            expect(rssGrowthMB).toBeLessThan(50);
        },
        60_000,
    );
});
