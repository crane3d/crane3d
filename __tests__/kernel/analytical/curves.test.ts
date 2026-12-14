import { getKernel, RawHandle } from '../../../src/kernel';

describe('T2.2 Analytical Curve Ground Truths', () => {
    const handles: RawHandle[] = [];

    afterEach(() => {
        const kernel = getKernel();
        for (const h of handles.splice(0)) {
            kernel.lifecycle.disposeHandle(h);
        }
    });

    it('line segment length and endpoints match exact Euclidean geometry', () => {
        const kernel = getKernel();
        const res = kernel.curves.createLine({ start: [1, 2, 3], end: [4, 6, 3] });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        handles.push(res.value);

        const sampled = kernel.curves.sampleCurve({ handle: res.value, chordTolerance: 0.01 });
        expect(sampled.ok).toBe(true);
        if (!sampled.ok) return;
        expect(sampled.value.length).toBeCloseTo(5.0, 5);
        expect(sampled.value.isClosed).toBe(false);

        const mid = kernel.curves.evaluateCurve({ handle: res.value, t: 0.5 });
        expect(mid.ok).toBe(true);
        if (!mid.ok) return;
        expect(mid.value.point[0]).toBeCloseTo(2.5, 5);
        expect(mid.value.point[1]).toBeCloseTo(4.0, 5);
        expect(mid.value.point[2]).toBeCloseTo(3.0, 5);
        expect(mid.value.tangent[0]).toBeCloseTo(0.6, 5);
        expect(mid.value.tangent[1]).toBeCloseTo(0.8, 5);
    });

    it('circle circumference equals 2*pi*r within 1e-5', () => {
        const kernel = getKernel();
        const r = 7.5;
        const res = kernel.curves.createCircle({ center: [1, -2, 3], normal: [0, 0, 1], radius: r });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        handles.push(res.value);

        const sampled = kernel.curves.sampleCurve({ handle: res.value });
        expect(sampled.ok).toBe(true);
        if (!sampled.ok) return;
        expect(sampled.value.isClosed).toBe(true);
        expect(Math.abs(sampled.value.length - 2 * Math.PI * r)).toBeLessThan(1e-5);
    });

    it('arc length equals r * theta within 1e-5 (center+angle and 3-point)', () => {
        const kernel = getKernel();
        const r = 5.0;
        const theta = Math.PI / 2;
        const arcRes = kernel.curves.createArc({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            start: [r, 0, 0],
            angleRad: theta,
        });
        expect(arcRes.ok).toBe(true);
        if (!arcRes.ok) return;
        handles.push(arcRes.value);

        const sampled = kernel.curves.sampleCurve({ handle: arcRes.value });
        expect(sampled.ok).toBe(true);
        if (!sampled.ok) return;
        expect(sampled.value.isClosed).toBe(false);
        expect(Math.abs(sampled.value.length - r * theta)).toBeLessThan(1e-5);

        const arc3Res = kernel.curves.createArc3Pt({
            p1: [r, 0, 0],
            p2: [0, r, 0],
            p3: [-r, 0, 0],
        });
        expect(arc3Res.ok).toBe(true);
        if (!arc3Res.ok) return;
        handles.push(arc3Res.value);

        const sampled3 = kernel.curves.sampleCurve({ handle: arc3Res.value });
        expect(sampled3.ok).toBe(true);
        if (!sampled3.ok) return;
        expect(Math.abs(sampled3.value.length - r * Math.PI)).toBeLessThan(1e-5);
    });

    it('rectangle perimeter equals 2*(w + h) within 1e-5', () => {
        const kernel = getKernel();
        const w = 12.0;
        const h = 7.5;
        const res = kernel.curves.createRectangle({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            xAxis: [1, 0, 0],
            width: w,
            height: h,
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        handles.push(res.value);

        const sampled = kernel.curves.sampleCurve({ handle: res.value });
        expect(sampled.ok).toBe(true);
        if (!sampled.ok) return;
        expect(sampled.value.isClosed).toBe(true);
        expect(Math.abs(sampled.value.length - 2 * (w + h))).toBeLessThan(1e-5);
    });

    it('regular hexagon perimeter equals 6 * r within 1e-5', () => {
        const kernel = getKernel();
        const r = 4.0;
        const res = kernel.curves.createPolygon({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            radius: r,
            sides: 6,
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        handles.push(res.value);

        const sampled = kernel.curves.sampleCurve({ handle: res.value });
        expect(sampled.ok).toBe(true);
        if (!sampled.ok) return;
        expect(sampled.value.isClosed).toBe(true);
        expect(Math.abs(sampled.value.length - 6 * r)).toBeLessThan(1e-5);
    });

    it('offset circle has radius r + d (circumference 2*pi*(r+d)) within 1e-4', () => {
        const kernel = getKernel();
        const r = 10.0;
        const d = 2.5;
        const cRes = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: r });
        expect(cRes.ok).toBe(true);
        if (!cRes.ok) return;
        handles.push(cRes.value);

        const offRes = kernel.curves.offsetCurve({ handle: cRes.value, distance: d, planeNormal: [0, 0, 1] });
        expect(offRes.ok).toBe(true);
        if (!offRes.ok) return;
        handles.push(offRes.value);

        const sampled = kernel.curves.sampleCurve({ handle: offRes.value });
        expect(sampled.ok).toBe(true);
        if (!sampled.ok) return;
        // Offset distance may go outward (r+d) or inward (r-d) depending on curve sense; verify exact r+d
        expect(Math.abs(sampled.value.length - 2 * Math.PI * (r + d))).toBeLessThan(1e-4);
    });

    it('ellipse, interpolated spline, joinCurves, and projectCurveOntoBrep succeed', () => {
        const kernel = getKernel();

        const ellRes = kernel.curves.createEllipse({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            majorAxis: [1, 0, 0],
            majorRadius: 6,
            minorRadius: 4,
        });
        expect(ellRes.ok).toBe(true);
        if (!ellRes.ok) return;
        handles.push(ellRes.value);
        const ellSample = kernel.curves.sampleCurve({ handle: ellRes.value });
        expect(ellSample.ok).toBe(true);
        if (ellSample.ok) {
            expect(ellSample.value.isClosed).toBe(true);
            // Ramanujan approximation for a=6, b=4 is ~31.7309
            expect(ellSample.value.length).toBeCloseTo(31.7309, 2);
        }

        const spRes = kernel.curves.createInterpolatedSpline({
            points: [[0, 0, 0], [1, 2, 0], [3, 1, 0], [5, 0, 0]],
            closed: false,
        });
        expect(spRes.ok).toBe(true);
        if (!spRes.ok) return;
        handles.push(spRes.value);
        const spStart = kernel.curves.evaluateCurve({ handle: spRes.value, t: 0 });
        const spEnd = kernel.curves.evaluateCurve({ handle: spRes.value, t: 1 });
        expect(spStart.ok && spEnd.ok).toBe(true);
        if (spStart.ok && spEnd.ok) {
            expect(spStart.value.point[0]).toBeCloseTo(0, 4);
            expect(spEnd.value.point[0]).toBeCloseTo(5, 4);
        }

        // Join two connected lines
        const l1 = kernel.curves.createLine({ start: [0, 0, 0], end: [3, 0, 0] });
        const l2 = kernel.curves.createLine({ start: [3, 0, 0], end: [3, 4, 0] });
        expect(l1.ok && l2.ok).toBe(true);
        if (l1.ok && l2.ok) {
            handles.push(l1.value, l2.value);
            const joined = kernel.curves.joinCurves({ handles: [l1.value, l2.value], tolerance: 1e-4 });
            expect(joined.ok).toBe(true);
            if (joined.ok) {
                handles.push(joined.value);
                const jSample = kernel.curves.sampleCurve({ handle: joined.value });
                expect(jSample.ok).toBe(true);
                if (jSample.ok) {
                    expect(jSample.value.length).toBeCloseTo(7.0, 4);
                }
            }
        }

        // Project a line onto a box
        const boxRes = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const projLine = kernel.curves.createLine({ start: [-2, 0, 10], end: [2, 0, 10] });
        expect(boxRes.ok && projLine.ok).toBe(true);
        if (boxRes.ok && projLine.ok) {
            handles.push(boxRes.value, projLine.value);
            const projRes = kernel.curves.projectCurveOntoBrep({
                curveHandle: projLine.value,
                brepHandle: boxRes.value,
                direction: [0, 0, -1],
            });
            expect(projRes.ok).toBe(true);
            if (projRes.ok) {
                expect(projRes.value.length).toBeGreaterThan(0);
                handles.push(...projRes.value);
            }
        }
    });
});
