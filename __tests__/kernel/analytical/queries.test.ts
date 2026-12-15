import { SmlibKernel } from '../../../src/kernel/smlib';
import type { RawHandle } from '../../../src/kernel/types';

describe('SMLib exact geometric queries (T2.4 analytical)', () => {
    let kernel: SmlibKernel;
    const handles: RawHandle[] = [];

    beforeAll(() => {
        kernel = new SmlibKernel();
        const initRes = kernel.lifecycle.init();
        expect(initRes.ok).toBe(true);
    });

    test('infinite snap axes intersect beyond their direction vectors and reject skew or parallel lines', () => {
        const { queries } = kernel;
        expect(queries.intersectLines({ originA: [0, 2, 0], dirA: [1, 0, 0], originB: [-3, 0, 0], dirB: [0, 1, 0] }))
            .toEqual({ ok: true, value: { point: [-3, 2, 0], tA: -3, tB: 2 } });
        expect(queries.intersectLines({ originA: [0, 0, 0], dirA: [1, 0, 0], originB: [0, 0, 1], dirB: [0, 1, 0] }))
            .toEqual({ ok: true, value: null });
        expect(queries.intersectLines({ originA: [0, 0, 0], dirA: [1, 0, 0], originB: [0, 1, 0], dirB: [1, 0, 0] }))
            .toEqual({ ok: true, value: null });
    });

    afterEach(() => {
        for (const h of handles.splice(0, handles.length)) {
            kernel.lifecycle.disposeHandle(h);
        }
    });

    afterAll(() => {
        kernel.lifecycle.disposeAll();
    });

    test('closestPointOnFace: point to planar face of 10x10x10 box (error < 1e-6)', () => {
        const boxRes = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(boxRes.ok).toBe(true);
        if (!boxRes.ok) return;
        handles.push(boxRes.value);

        const meshRes = kernel.tessellation.tessellate(boxRes.value, { quality: 'standard' });
        expect(meshRes.ok).toBe(true);
        if (!meshRes.ok) return;

        // Find the top planar face (centroid z ≈ +5)
        let topFaceId = -1;
        for (const f of meshRes.value.faces) {
            const infoRes = kernel.queries.getFaceInfo(boxRes.value, f.faceId);
            if (infoRes.ok && infoRes.value.centroid[2] > 4.5) {
                topFaceId = f.faceId;
                break;
            }
        }
        expect(topFaceId).toBeGreaterThan(0);

        const qRes = kernel.queries.closestPointOnFace({
            handle: boxRes.value,
            faceId: topFaceId,
            point: [2, -3, 12],
        });
        expect(qRes.ok).toBe(true);
        if (!qRes.ok) return;

        expect(Math.abs(qRes.value.point[0] - 2)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.point[1] - -3)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.point[2] - 5)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.distance - 7)).toBeLessThan(1e-6);
        expect(qRes.value.normal).toBeDefined();
        expect(Math.abs(qRes.value.normal![2] - 1)).toBeLessThan(1e-6);
    });

    test('closestPointOnFace: point to cylindrical face of radius 5 cylinder (error < 1e-6)', () => {
        const cylRes = kernel.primitives.createCylinder({
            origin: [0, 0, 0],
            axis: [0, 0, 1],
            radius: 5,
            height: 10,
        });
        expect(cylRes.ok).toBe(true);
        if (!cylRes.ok) return;
        handles.push(cylRes.value);

        const meshRes = kernel.tessellation.tessellate(cylRes.value, { quality: 'standard' });
        expect(meshRes.ok).toBe(true);
        if (!meshRes.ok) return;

        let cylFaceId = -1;
        for (const f of meshRes.value.faces) {
            const infoRes = kernel.queries.getFaceInfo(cylRes.value, f.faceId);
            if (infoRes.ok && infoRes.value.surfaceType === 'cylinder') {
                cylFaceId = f.faceId;
                break;
            }
        }
        expect(cylFaceId).toBeGreaterThan(0);

        // Query point at (8, 6, 4) -> radial distance from Z axis is 10, closest point is (4, 3, 4), distance = 5
        const qRes = kernel.queries.closestPointOnFace({
            handle: cylRes.value,
            faceId: cylFaceId,
            point: [8, 6, 4],
        });
        expect(qRes.ok).toBe(true);
        if (!qRes.ok) return;

        expect(Math.abs(qRes.value.point[0] - 4)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.point[1] - 3)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.point[2] - 4)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.distance - 5)).toBeLessThan(1e-6);
        expect(qRes.value.normal).toBeDefined();
        expect(Math.abs(qRes.value.normal![0] - 0.8)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.normal![1] - 0.6)).toBeLessThan(1e-6);
    });

    test('closestPointOnCurve: point to circular arc of radius 5 (error < 1e-6)', () => {
        const arcRes = kernel.curves.createArc({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            start: [5, 0, 0],
            angleRad: Math.PI / 2,
        });
        expect(arcRes.ok).toBe(true);
        if (!arcRes.ok) return;
        handles.push(arcRes.value);

        // Point at (10*cos(pi/4), 10*sin(pi/4), 0) -> closest point at radius 5, distance = 5
        const d = 10 * Math.SQRT1_2;
        const expected = 5 * Math.SQRT1_2;
        const qRes = kernel.queries.closestPointOnCurve({
            handle: arcRes.value,
            point: [d, d, 0],
        });
        expect(qRes.ok).toBe(true);
        if (!qRes.ok) return;

        expect(Math.abs(qRes.value.point[0] - expected)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.point[1] - expected)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.point[2] - 0)).toBeLessThan(1e-6);
        expect(Math.abs(qRes.value.distance - 5)).toBeLessThan(1e-6);
        expect(qRes.value.tangent).toBeDefined();
    });

    test('intersectCurves: crossing lines and disjoint lines', () => {
        const l1 = kernel.curves.createLine({ start: [-5, 0, 0], end: [5, 0, 0] });
        const l2 = kernel.curves.createLine({ start: [2, -5, 0], end: [2, 5, 0] });
        const l3 = kernel.curves.createLine({ start: [-5, 3, 1], end: [5, 3, 1] });
        expect(l1.ok && l2.ok && l3.ok).toBe(true);
        if (!l1.ok || !l2.ok || !l3.ok) return;
        handles.push(l1.value, l2.value, l3.value);

        const hit = kernel.queries.intersectCurves({ curveA: l1.value, curveB: l2.value, tolerance: 1e-5 });
        expect(hit.ok).toBe(true);
        if (hit.ok) {
            expect(hit.value.length).toBe(1);
            expect(Math.abs(hit.value[0].point[0] - 2)).toBeLessThan(1e-5);
            expect(Math.abs(hit.value[0].point[1] - 0)).toBeLessThan(1e-5);
            expect(Math.abs(hit.value[0].point[2] - 0)).toBeLessThan(1e-5);
        }

        const miss = kernel.queries.intersectCurves({ curveA: l1.value, curveB: l3.value, tolerance: 1e-5 });
        expect(miss.ok).toBe(true);
        if (miss.ok) {
            expect(miss.value.length).toBe(0);
        }
    });

    test('intersectCurveBrep: line piercing 10x10x10 box yields 2 boundary hits', () => {
        const boxRes = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const lineRes = kernel.curves.createLine({ start: [-10, 0, 0], end: [10, 0, 0] });
        expect(boxRes.ok && lineRes.ok).toBe(true);
        if (!boxRes.ok || !lineRes.ok) return;
        handles.push(boxRes.value, lineRes.value);

        const res = kernel.queries.intersectCurveBrep({
            curveHandle: lineRes.value,
            brepHandle: boxRes.value,
            tolerance: 1e-5,
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;

        expect(res.value.length).toBe(2);
        const xs = res.value.map((p) => p[0]).sort((a, b) => a - b);
        expect(Math.abs(xs[0] - -5)).toBeLessThan(1e-5);
        expect(Math.abs(xs[1] - 5)).toBeLessThan(1e-5);
    });

    test('classifyPointInSolid: inside, outside, and on_boundary for 10x10x10 box', () => {
        const boxRes = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(boxRes.ok).toBe(true);
        if (!boxRes.ok) return;
        handles.push(boxRes.value);

        const inside = kernel.queries.classifyPointInSolid({ handle: boxRes.value, point: [1, -2, 3] });
        expect(inside).toEqual({ ok: true, value: 'inside' });

        const outside = kernel.queries.classifyPointInSolid({ handle: boxRes.value, point: [10, 0, 0] });
        expect(outside).toEqual({ ok: true, value: 'outside' });

        const onFace = kernel.queries.classifyPointInSolid({ handle: boxRes.value, point: [5, 0, 0] });
        expect(onFace).toEqual({ ok: true, value: 'on_boundary' });
    });
});
