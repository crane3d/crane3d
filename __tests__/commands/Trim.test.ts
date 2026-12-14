import { SmlibKernel } from "../../src/kernel/smlib";

describe("Trim & Curve Intersection via SMLib (T3.2)", () => {
    let kernel: SmlibKernel;

    beforeAll(() => {
        kernel = new SmlibKernel();
        expect(kernel.lifecycle.init().ok).toBe(true);
    });

    afterEach(() => {
        kernel.lifecycle.disposeAll();
    });

    test("computes exact intersection parameter and splits line into trimmed sub-segments", () => {
        const lineA = kernel.curves.createLine({ start: [0, 0, 0], end: [10, 0, 0] });
        const lineB = kernel.curves.createLine({ start: [4, -5, 0], end: [4, 5, 0] });
        expect(lineA.ok && lineB.ok).toBe(true);
        if (!lineA.ok || !lineB.ok) return;

        const inter = kernel.queries.intersectCurves({ curveA: lineA.value, curveB: lineB.value });
        expect(inter.ok).toBe(true);
        if (!inter.ok) return;

        expect(inter.value.length).toBe(1);
        expect(inter.value[0].point[0]).toBeCloseTo(4, 4);
        expect(inter.value[0].point[1]).toBeCloseTo(0, 4);
        expect(inter.value[0].paramA).toBeCloseTo(0.4, 3);
        expect(inter.value[0].paramB).toBeCloseTo(0.5, 3);

        // Trim left segment [0, paramA] -> length 4
        const ev0 = kernel.curves.evaluateCurve({ handle: lineA.value, t: 0 });
        const evCut = kernel.curves.evaluateCurve({ handle: lineA.value, t: inter.value[0].paramA });
        expect(ev0.ok && evCut.ok).toBe(true);
        if (ev0.ok && evCut.ok) {
            const trimmed = kernel.curves.createLine({ start: ev0.value.point, end: evCut.value.point });
            expect(trimmed.ok).toBe(true);
            if (trimmed.ok) {
                const s = kernel.curves.sampleCurve({ handle: trimmed.value });
                expect(s.ok).toBe(true);
                if (s.ok) expect(s.value.length).toBeCloseTo(4, 3);
            }
        }
    });
});
