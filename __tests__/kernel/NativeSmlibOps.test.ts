import { getKernel, type RawHandle } from '../../src/kernel/index';

describe('Native SMLib Phase A–B precision regression suite', () => {
    const kernel = getKernel();
    const disposables: RawHandle[] = [];

    function track(h: RawHandle): RawHandle {
        disposables.push(h);
        return h;
    }

    afterEach(() => {
        while (disposables.length > 0) {
            const h = disposables.pop()!;
            kernel.lifecycle.disposeHandle(h);
        }
    });

    test('extractEdgeCurve preserves exact circular edge from cylinder BRep', () => {
        const cyl = kernel.primitives.createCylinder({
            origin: [0, 0, 0],
            axis: [0, 0, 1],
            radius: 2.5,
            height: 6,
        });
        expect(cyl.ok).toBe(true);
        if (!cyl.ok) return;
        track(cyl.value);

        const tess = kernel.tessellation.tessellate(cyl.value, { chordTolerance: 0.05 });
        expect(tess.ok).toBe(true);
        if (!tess.ok) return;

        let foundExactCircle = false;
        for (const edge of tess.value.edges) {
            const extracted = kernel.curves.extractEdgeCurve({ handle: cyl.value, edgeId: edge.edgeId });
            if (!extracted.ok) continue;
            track(extracted.value);

            const info = kernel.queries.getCurveCanonicalInfo({ handle: extracted.value });
            expect(info.ok).toBe(true);
            if (info.ok && info.value.curveType === 'circle') {
                expect(info.value.radius).toBeCloseTo(2.5, 4);
                expect(info.value.isClosed).toBe(true);
                expect(info.value.length).toBeCloseTo(2 * Math.PI * 2.5, 3);
                foundExactCircle = true;
                break;
            }
        }
        expect(foundExactCircle).toBe(true);
    });

    test('trimCurve and splitCurve preserve exact length and continuity', () => {
        const arc = kernel.curves.createCircle({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            radius: 4.0,
        });
        expect(arc.ok).toBe(true);
        if (!arc.ok) return;
        track(arc.value);

        const trimmed = kernel.curves.trimCurve({ handle: arc.value, tStart: 0, tEnd: 0.5, normalized: true });
        expect(trimmed.ok).toBe(true);
        if (!trimmed.ok) return;
        track(trimmed.value);

        const trimInfo = kernel.queries.getCurveCanonicalInfo({ handle: trimmed.value });
        expect(trimInfo.ok).toBe(true);
        if (trimInfo.ok) {
            expect(trimInfo.value.length).toBeCloseTo(Math.PI * 4.0, 2);
        }

        const split = kernel.curves.splitCurve({ handle: trimmed.value, t: 0.5, normalized: true });
        expect(split.ok).toBe(true);
        if (!split.ok) return;
        track(split.value[0]);
        track(split.value[1]);

        const i1 = kernel.queries.getCurveCanonicalInfo({ handle: split.value[0] });
        const i2 = kernel.queries.getCurveCanonicalInfo({ handle: split.value[1] });
        expect(i1.ok && i2.ok).toBe(true);
        if (i1.ok && i2.ok) {
            expect(i1.value.length + i2.value.length).toBeCloseTo(Math.PI * 4.0, 2);
        }
    });

    test('blendCurves creates exact G1 Hermite cubic NURBS with analytic derivatives', () => {
        const blend = kernel.curves.blendCurves({
            p1: [0, 0, 0],
            t1: [1, 0, 0],
            p2: [4, 3, 0],
            t2: [0, 1, 0],
            tension1: 1.0,
            tension2: 1.0,
        });
        expect(blend.ok).toBe(true);
        if (!blend.ok) return;
        track(blend.value);

        const d0 = kernel.queries.evaluateCurveDerivatives({ handle: blend.value, t: 0, normalized: true });
        const dMid = kernel.queries.evaluateCurveDerivatives({ handle: blend.value, t: 0.5, normalized: true });
        const d1 = kernel.queries.evaluateCurveDerivatives({ handle: blend.value, t: 1, normalized: true });
        expect(d0.ok && dMid.ok && d1.ok).toBe(true);
        if (d0.ok && dMid.ok && d1.ok) {
            expect(d0.value.point[0]).toBeCloseTo(0, 4);
            expect(d0.value.tangent[0]).toBeCloseTo(1, 3);
            expect(d1.value.point[0]).toBeCloseTo(4, 4);
            expect(d1.value.point[1]).toBeCloseTo(3, 4);
            expect(d1.value.tangent[1]).toBeCloseTo(1, 3);
            expect(dMid.value.curvature).toBeGreaterThan(0.05);
        }
    });

    test('filletCurves creates native tangent fillet arc and trimmed legs', () => {
        const l1 = kernel.curves.createLine({ start: [0, 0, 0], end: [5, 0, 0] });
        const l2 = kernel.curves.createLine({ start: [5, 0, 0], end: [5, 5, 0] });
        expect(l1.ok && l2.ok).toBe(true);
        if (!l1.ok || !l2.ok) return;
        track(l1.value);
        track(l2.value);

        const fillet = kernel.curves.filletCurves({
            curve1: l1.value,
            curve2: l2.value,
            radius: 1.0,
            trim: true,
            join: false,
        });
        expect(fillet.ok).toBe(true);
        if (!fillet.ok) return;
        track(fillet.value.filletHandle);
        if (fillet.value.trimmedHandle1) track(fillet.value.trimmedHandle1);
        if (fillet.value.trimmedHandle2) track(fillet.value.trimmedHandle2);

        const arcInfo = kernel.queries.getCurveCanonicalInfo({ handle: fillet.value.filletHandle });
        expect(arcInfo.ok).toBe(true);
        if (arcInfo.ok) {
            expect(arcInfo.value.length).toBeCloseTo(Math.PI / 2, 2);
        }
    });

    test('projectCurveToPlane projects 3D spline onto XY plane with zero Z residual', () => {
        const sp = kernel.curves.createInterpolatedSpline({
            points: [[0, 0, 3], [2, 1.5, 5], [4, 0, 2]],
            closed: false,
        });
        expect(sp.ok).toBe(true);
        if (!sp.ok) return;
        track(sp.value);

        const proj = kernel.curves.projectCurveToPlane({
            handle: sp.value,
            planeOrigin: [0, 0, 0],
            planeNormal: [0, 0, 1],
        });
        expect(proj.ok).toBe(true);
        if (!proj.ok) return;
        track(proj.value);

        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
            const ev = kernel.curves.evaluateCurve({ handle: proj.value, t });
            expect(ev.ok).toBe(true);
            if (ev.ok) {
                expect(ev.value.point[2]).toBeCloseTo(0, 5);
            }
        }
    });

    test('getCurveControlPoints and editCurveControlPoints mutate native NURBS polygon', () => {
        const sp = kernel.curves.createInterpolatedSpline({
            points: [[0, 0, 0], [2, 0, 0], [4, 0, 0]],
            closed: false,
        });
        expect(sp.ok).toBe(true);
        if (!sp.ok) return;
        track(sp.value);

        const cps = kernel.curves.getCurveControlPoints({ handle: sp.value });
        expect(cps.ok).toBe(true);
        if (!cps.ok) return;
        expect(cps.value.points.length).toBeGreaterThanOrEqual(3);

        const shifted = cps.value.points.map(([x, y, z]) => [x, y + 2.0, z] as const);
        const edited = kernel.curves.editCurveControlPoints({ handle: sp.value, points: shifted });
        expect(edited.ok).toBe(true);
        if (!edited.ok) return;
        track(edited.value);

        const mid = kernel.curves.evaluateCurve({ handle: edited.value, t: 0.5 });
        expect(mid.ok).toBe(true);
        if (mid.ok) {
            expect(mid.value.point[1]).toBeCloseTo(2.0, 3);
        }
    });

    test('cutBrep plane cut produces watertight manifold half-solid with exact volume', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [4, 4, 4] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;
        track(box.value);

        const cut = kernel.solids.cutBrep({
            target: box.value,
            planeOrigin: [0, 0, 0],
            planeNormal: [1, 0, 0],
            removeCutPortions: true,
        });
        expect(cut.ok).toBe(true);
        if (!cut.ok) return;
        track(cut.value.handle);

        const mp = kernel.queries.computeMassProperties(cut.value.handle);
        expect(mp.ok).toBe(true);
        if (mp.ok) {
            expect(mp.value.volume).toBeCloseTo(32.0, 2);
            expect(mp.value.isManifold).toBe(true);
        }
    });

    test('draftFaces tilts planar side face natively and remains manifold', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 2], size: [4, 4, 4] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;
        track(box.value);

        const tess = kernel.tessellation.tessellate(box.value, { chordTolerance: 0.05 });
        expect(tess.ok).toBe(true);
        if (!tess.ok) return;

        let sideFaceId: number | undefined;
        for (const face of tess.value.faces) {
            const fi = kernel.queries.getFaceInfo(box.value, face.faceId);
            if (fi.ok && fi.value.planeNormal && Math.abs(fi.value.planeNormal[0] - 1) < 1e-3) {
                sideFaceId = face.faceId;
                break;
            }
        }
        expect(sideFaceId).toBeDefined();

        const drafted = kernel.solids.draftFaces({
            handle: box.value,
            faceIds: [sideFaceId!],
            neutralOrigin: [0, 0, 0],
            pullDirection: [0, 0, 1],
            angleRad: (15 * Math.PI) / 180,
        });
        expect(drafted.ok).toBe(true);
        if (!drafted.ok) return;
        track(drafted.value.handle);

        const mp = kernel.queries.computeMassProperties(drafted.value.handle);
        expect(mp.ok).toBe(true);
        if (mp.ok) {
            expect(mp.value.isManifold).toBe(true);
            expect(mp.value.volume).toBeLessThan(64.0);
            expect(mp.value.volume).toBeGreaterThan(40.0);
        }
    });

    test('extendShell extends open planar sheet surface area natively', () => {
        const rect = kernel.curves.createRectangle({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            xAxis: [1, 0, 0],
            width: 2,
            height: 2,
        });
        expect(rect.ok).toBe(true);
        if (!rect.ok) return;
        track(rect.value);

        const sheet = kernel.solids.createPlanarRegion({
            planeOrigin: [0, 0, 0],
            planeNormal: [0, 0, 1],
            outerLoopCurves: [rect.value],
        });
        expect(sheet.ok).toBe(true);
        if (!sheet.ok) return;
        track(sheet.value.handle);

        const beforeMp = kernel.queries.computeMassProperties(sheet.value.handle);
        const extended = kernel.solids.extendShell({ handle: sheet.value.handle, distance: 2.0, continuity: 1 });
        expect(extended.ok).toBe(true);
        if (!extended.ok) return;
        track(extended.value.handle);

        const afterMp = kernel.queries.computeMassProperties(extended.value.handle);
        expect(beforeMp.ok && afterMp.ok).toBe(true);
        if (beforeMp.ok && afterMp.ok) {
            expect(afterMp.value.surfaceArea).toBeGreaterThan(beforeMp.value.surfaceArea * 2);
        }
    });

    test('getProcessMemoryStats and getRecentNativeCalls expose live diagnostics', () => {
        const memRes = kernel.lifecycle.getProcessMemoryStats();
        expect(memRes.ok).toBe(true);
        if (memRes.ok) {
            expect(memRes.value.rssBytes).toBeGreaterThan(0);
            expect(memRes.value.virtualBytes).toBeGreaterThanOrEqual(0);
        }

        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [1, 1, 1] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;
        track(box.value);

        const mesh = kernel.tessellation.tessellate(box.value, { quality: 'preview' });
        expect(mesh.ok).toBe(true);

        const callsRes = kernel.lifecycle.getRecentNativeCalls();
        expect(callsRes.ok).toBe(true);
        if (callsRes.ok) {
            expect(callsRes.value.length).toBeGreaterThanOrEqual(2);
            expect(callsRes.value.length).toBeLessThanOrEqual(64);
            const names = callsRes.value.map((r) => r.opName);
            expect(names).toContain('createBox');
            expect(names).toContain('tessellate');
            const lastCall = callsRes.value[callsRes.value.length - 1];
            expect(lastCall.opName).toBe('tessellate');
            expect(lastCall.statusCode).toBe(1);
            expect(lastCall.primaryHandleId).toBe(box.value.id);
            expect(lastCall.durationUs).toBeGreaterThanOrEqual(0);
        }
    });
});
