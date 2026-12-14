import { SmlibKernel } from '../src/kernel/smlib';
import { HandleRef } from '../src/kernel/smlib/handle-ref';
import type { RawHandle } from '../src/kernel/types';

describe('SMLib Memory Management & 1,000-Round Stress Test (T4.2)', () => {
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

    test('1,000 rounds of create -> boolean -> fillet -> tessellate -> dispose return active handles to 0 with stable RSS', () => {
        const TOTAL_ROUNDS = 1000;
        const WARMUP_ROUNDS = 50;

        const baselineStats = kernel.lifecycle.getHandleStats();
        expect(baselineStats.ok).toBe(true);
        if (baselineStats.ok) {
            expect(baselineStats.value.activeBrepCount).toBe(0);
            expect(baselineStats.value.activeCurveCount).toBe(0);
            expect(baselineStats.value.activeSurfaceCount).toBe(0);
        }

        let warmupRssBytes = 0;

        for (let round = 1; round <= TOTAL_ROUNDS; round++) {
            const boxRes = kernel.primitives.createBox({
                center: [0, 0, 0],
                size: [10, 10, 10],
            });
            expect(boxRes.ok).toBe(true);
            if (!boxRes.ok) throw new Error(`Round ${round} createBox failed`);
            const boxHandle = boxRes.value;

            const cylRes = kernel.primitives.createCylinder({
                origin: [0, 0, -6],
                axis: [0, 0, 1],
                radius: 2,
                height: 12,
            });
            expect(cylRes.ok).toBe(true);
            if (!cylRes.ok) throw new Error(`Round ${round} createCylinder failed`);
            const cylHandle = cylRes.value;

            const boolRes = kernel.solids.booleanSubtract({
                target: boxHandle,
                tools: [cylHandle],
            });
            expect(boolRes.ok).toBe(true);
            if (!boolRes.ok) throw new Error(`Round ${round} booleanSubtract failed`);
            const drilledHandle = boolRes.value.handle;

            // Fillet edge 0 on the solid (box outer edge)
            let finalHandle: RawHandle = drilledHandle;
            let filletedHandle: RawHandle | null = null;
            const filletRes = kernel.solids.filletEdges({
                handle: drilledHandle,
                edgeIds: [0],
                radius: 0.25,
            });
            if (filletRes.ok) {
                filletedHandle = filletRes.value.handle;
                finalHandle = filletedHandle;
            }

            const meshRes = kernel.tessellation.tessellate(finalHandle, {
                chordTolerance: 0.1,
                angleToleranceDeg: 15,
            });
            expect(meshRes.ok).toBe(true);
            if (meshRes.ok) {
                expect(meshRes.value.faces.length).toBeGreaterThan(0);
            }

            // Explicit undo/dispose of all handles created in this round
            if (filletedHandle !== null) {
                expect(kernel.lifecycle.disposeHandle(filletedHandle).ok).toBe(true);
            }
            expect(kernel.lifecycle.disposeHandle(drilledHandle).ok).toBe(true);
            expect(kernel.lifecycle.disposeHandle(cylHandle).ok).toBe(true);
            expect(kernel.lifecycle.disposeHandle(boxHandle).ok).toBe(true);

            if (round === WARMUP_ROUNDS) {
                warmupRssBytes = process.memoryUsage().rss;
            }

            if (round % 250 === 0) {
                const midStats = kernel.lifecycle.getHandleStats();
                expect(midStats.ok).toBe(true);
                if (midStats.ok) {
                    expect(midStats.value.activeBrepCount).toBe(0);
                    expect(midStats.value.activeCurveCount).toBe(0);
                    expect(midStats.value.activeSurfaceCount).toBe(0);
                }
            }
        }

        const endRssBytes = process.memoryUsage().rss;
        const rssGrowthMb = (endRssBytes - warmupRssBytes) / (1024 * 1024);

        const finalStats = kernel.lifecycle.getHandleStats();
        expect(finalStats.ok).toBe(true);
        if (finalStats.ok) {
            expect(finalStats.value.activeBrepCount).toBe(0);
            expect(finalStats.value.activeCurveCount).toBe(0);
            expect(finalStats.value.activeSurfaceCount).toBe(0);
        }

        // RSS growth after warmup should stay well within 150 MB across 950 rounds
        expect(rssGrowthMb).toBeLessThan(150);
    }, 120000);

    test('HandleRef double-release is idempotent and disposeAll reclaims all active handles', () => {
        const refs: HandleRef[] = [];
        for (let i = 0; i < 20; i++) {
            const res = kernel.primitives.createBox({
                center: [i * 2, 0, 0],
                size: [1, 1, 1],
            });
            expect(res.ok).toBe(true);
            if (res.ok) {
                refs.push(new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); }));
            }
        }

        const beforeStats = kernel.lifecycle.getHandleStats();
        expect(beforeStats.ok).toBe(true);
        if (beforeStats.ok) {
            expect(beforeStats.value.activeBrepCount).toBe(20);
        }

        // Release first 10 via HandleRef (including intentional double release)
        for (let i = 0; i < 10; i++) {
            refs[i].release();
            refs[i].release();
            expect(refs[i].isDisposed).toBe(true);
        }

        const midStats = kernel.lifecycle.getHandleStats();
        expect(midStats.ok).toBe(true);
        if (midStats.ok) {
            expect(midStats.value.activeBrepCount).toBe(10);
        }

        // Reclaim remaining 10 via disposeAll
        kernel.lifecycle.disposeAll();
        const afterStats = kernel.lifecycle.getHandleStats();
        expect(afterStats.ok).toBe(true);
        if (afterStats.ok) {
            expect(afterStats.value.activeBrepCount).toBe(0);
        }
    });
});
