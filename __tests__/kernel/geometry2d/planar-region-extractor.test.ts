import { SmlibKernel } from '../../../src/kernel/smlib';
import { PlanarRegionExtractor } from '../../../src/kernel/geometry2d/PlanarRegionExtractor';
import type { RawHandle } from '../../../src/kernel/types';

describe('PlanarRegionExtractor (T3.2 DCEL)', () => {
    let kernel: SmlibKernel;
    let extractor: PlanarRegionExtractor;

    beforeAll(() => {
        kernel = new SmlibKernel();
        const init = kernel.lifecycle.init();
        expect(init.ok).toBe(true);
        extractor = new PlanarRegionExtractor(kernel);
    });

    afterEach(() => {
        kernel.lifecycle.disposeAll();
    });

    test('1. single rectangle produces 1 closed region with exact area', () => {
        const rect = kernel.curves.createRectangle({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            xAxis: [1, 0, 0],
            width: 10,
            height: 6,
        });
        expect(rect.ok).toBe(true);
        if (!rect.ok) return;

        const res = extractor.extractRegions([rect.value]);
        expect(res.ok).toBe(true);
        if (!res.ok) return;

        expect(res.value.length).toBe(1);
        expect(res.value[0].holeLoops.length).toBe(0);
        expect(res.value[0].area).toBeCloseTo(60, 1);
        expect(res.value[0].brepHandle).toBeDefined();
        expect(res.value[0].brepHandle?.kind).toBe('region');

        const props = kernel.queries.computeMassProperties(res.value[0].brepHandle!);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.surfaceArea).toBeCloseTo(60, 1);
        }
    });

    test('2. hashtag (4 crossing lines) prunes 8 dangling edges and extracts 1 central region', () => {
        // Horizontal lines at y=0 and y=4 spanning x=[-2, 6]
        // Vertical lines at x=0 and x=4 spanning y=[-2, 6]
        const lines: RawHandle[] = [
            kernel.curves.createLine({ start: [-2, 0, 0], end: [6, 0, 0] }),
            kernel.curves.createLine({ start: [-2, 4, 0], end: [6, 4, 0] }),
            kernel.curves.createLine({ start: [0, -2, 0], end: [0, 6, 0] }),
            kernel.curves.createLine({ start: [4, -2, 0], end: [4, 6, 0] }),
        ].map((r) => {
            expect(r.ok).toBe(true);
            return (r as { ok: true; value: RawHandle }).value;
        });

        const res = extractor.extractRegions(lines);
        expect(res.ok).toBe(true);
        if (!res.ok) return;

        expect(res.value.length).toBe(1);
        expect(res.value[0].holeLoops.length).toBe(0);
        expect(res.value[0].area).toBeCloseTo(16, 1);
        expect(res.value[0].brepHandle).toBeDefined();
        const props = kernel.queries.computeMassProperties(res.value[0].brepHandle!);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.surfaceArea).toBeCloseTo(16, 1);
        }
    });

    test('3. concentric circles (R=5, r=2) produce 1 annular region with 1 hole and area pi*(R^2 - r^2)', () => {
        const outer = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 5 });
        const inner = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 2 });
        expect(outer.ok && inner.ok).toBe(true);
        if (!outer.ok || !inner.ok) return;

        const res = extractor.extractRegions([outer.value, inner.value]);
        expect(res.ok).toBe(true);
        if (!res.ok) return;

        const expectedArea = Math.PI * (25 - 4);
        expect(res.value.length).toBe(1);
        expect(res.value[0].holeLoops.length).toBe(1);
        expect(res.value[0].area).toBeCloseTo(expectedArea, 0);
        expect(res.value[0].brepHandle).toBeDefined();

        const props = kernel.queries.computeMassProperties(res.value[0].brepHandle!);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.surfaceArea).toBeCloseTo(expectedArea, 2);
        }
    });

    test('4. 2x2 grid (田 shape, 6 lines) produces 4 independent regions', () => {
        const lines: RawHandle[] = [
            // Horizontal y = 0, 5, 10
            kernel.curves.createLine({ start: [0, 0, 0], end: [10, 0, 0] }),
            kernel.curves.createLine({ start: [0, 5, 0], end: [10, 5, 0] }),
            kernel.curves.createLine({ start: [0, 10, 0], end: [10, 10, 0] }),
            // Vertical x = 0, 5, 10
            kernel.curves.createLine({ start: [0, 0, 0], end: [0, 10, 0] }),
            kernel.curves.createLine({ start: [5, 0, 0], end: [5, 10, 0] }),
            kernel.curves.createLine({ start: [10, 0, 0], end: [10, 10, 0] }),
        ].map((r) => {
            expect(r.ok).toBe(true);
            return (r as { ok: true; value: RawHandle }).value;
        });

        const res = extractor.extractRegions(lines);
        expect(res.ok).toBe(true);
        if (!res.ok) return;

        expect(res.value.length).toBe(4);
        for (const region of res.value) {
            expect(region.holeLoops.length).toBe(0);
            expect(region.area).toBeCloseTo(25, 1);
            expect(region.brepHandle).toBeDefined();
        }
    });
});
