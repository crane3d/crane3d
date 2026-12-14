import { SmlibKernel } from "../../src/kernel/smlib";
import { PlanarRegionExtractor } from "../../src/kernel/geometry2d/PlanarRegionExtractor";
import type { RawHandle } from "../../src/kernel/types";

describe("Contour & Planar Region extraction via SMLib (T3.2)", () => {
    let kernel: SmlibKernel;
    let extractor: PlanarRegionExtractor;

    beforeAll(() => {
        kernel = new SmlibKernel();
        expect(kernel.lifecycle.init().ok).toBe(true);
        extractor = new PlanarRegionExtractor(kernel);
    });

    afterEach(() => {
        kernel.lifecycle.disposeAll();
    });

    test("joins connected open segments into a closed contour and extracts exact planar region", () => {
        const segs: RawHandle[] = [
            kernel.curves.createLine({ start: [0, 0, 0], end: [4, 0, 0] }),
            kernel.curves.createLine({ start: [4, 0, 0], end: [4, 3, 0] }),
            kernel.curves.createLine({ start: [4, 3, 0], end: [0, 3, 0] }),
            kernel.curves.createLine({ start: [0, 3, 0], end: [0, 0, 0] }),
        ].map((r) => {
            expect(r.ok).toBe(true);
            return (r as { ok: true; value: RawHandle }).value;
        });

        const joined = kernel.curves.joinCurves({ handles: segs, tolerance: 1e-4 });
        expect(joined.ok).toBe(true);
        if (joined.ok) {
            const sampled = kernel.curves.sampleCurve({ handle: joined.value });
            expect(sampled.ok).toBe(true);
            if (sampled.ok) {
                expect(sampled.value.length).toBeCloseTo(14, 1);
                expect(sampled.value.isClosed).toBe(true);
            }
        }

        const regions = extractor.extractRegions(segs);
        expect(regions.ok).toBe(true);
        if (regions.ok) {
            expect(regions.value.length).toBe(1);
            expect(regions.value[0].area).toBeCloseTo(12, 1);
        }
    });
});
