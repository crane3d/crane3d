import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type RawHandle, type Vec3 } from '../../kernel/index';
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';
import * as visual from '../../visual_model/VisualModel';

export interface MultilineParams {
    begTipType: gk.MLTipType;
    endTipType: gk.MLTipType;
    radius: number;
}

function normalize3(v: Vec3): Vec3 {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function buildPolylineOffsetPair(
    pts: readonly Vec3[],
    r: number,
    planeNormal: Vec3,
): { leftPts: Vec3[]; rightPts: Vec3[]; begOutward: Vec3; endOutward: Vec3 } {
    const nUnit = normalize3(planeNormal);
    const segLeftNormal = (a: Vec3, b: Vec3): Vec3 => {
        const dir = normalize3([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
        return normalize3(cross3(nUnit, dir));
    };

    const leftPts: Vec3[] = [];
    const rightPts: Vec3[] = [];
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        let nVec: Vec3;
        let scale = 1;
        if (i === 0) {
            nVec = segLeftNormal(pts[0], pts[1]);
        } else if (i === pts.length - 1) {
            nVec = segLeftNormal(pts[i - 1], pts[i]);
        } else {
            const n1 = segLeftNormal(pts[i - 1], pts[i]);
            const n2 = segLeftNormal(pts[i], pts[i + 1]);
            const bx = n1[0] + n2[0];
            const by = n1[1] + n2[1];
            const bz = n1[2] + n2[2];
            const blen = Math.hypot(bx, by, bz);
            if (blen > 1e-6) {
                nVec = [bx / blen, by / blen, bz / blen];
                const dot = nVec[0] * n1[0] + nVec[1] * n1[1] + nVec[2] * n1[2];
                scale = Math.min(4, 1 / Math.max(0.25, dot));
            } else {
                nVec = n1;
            }
        }
        leftPts.push([p[0] + nVec[0] * r * scale, p[1] + nVec[1] * r * scale, p[2] + nVec[2] * r * scale]);
        rightPts.push([p[0] - nVec[0] * r * scale, p[1] - nVec[1] * r * scale, p[2] - nVec[2] * r * scale]);
    }

    const begDir = normalize3([pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]]);
    const endDir = normalize3([
        pts[pts.length - 1][0] - pts[pts.length - 2][0],
        pts[pts.length - 1][1] - pts[pts.length - 2][1],
        pts[pts.length - 1][2] - pts[pts.length - 2][2],
    ]);
    return {
        leftPts,
        rightPts,
        begOutward: [-begDir[0], -begDir[1], -begDir[2]],
        endOutward: endDir,
    };
}

export default class MultilineFactory extends GeometryFactory implements MultilineParams {
    private _curve!: visual.SpaceInstance<visual.Curve3D>;
    private _curveHandle?: HandleRef;
    set curve(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve = curve;
        this._curveHandle = this.db.lookupHandle?.(curve);
    }

    begTipType = gk.MLTipType.ArcTip;
    endTipType = gk.MLTipType.ArcTip;
    radius = 0.1;

    async calculate() {
        if (!this._curveHandle) {
            throw new Error('MultilineFactory: curve missing SMLib HandleRef');
        }

        const kernel = getKernel();
        const handle = this._curveHandle.raw;
        const r = Math.max(1e-4, Math.abs(this.radius));
        const { begTipType, endTipType } = this;

        const ref = await getKernelQueue().enqueue(() => {
            const infoRes = kernel.queries.getCurveCanonicalInfo({ handle });
            const planeNormal: Vec3 = infoRes.ok && infoRes.value.planeNormal
                ? infoRes.value.planeNormal
                : [0, 0, 1];
            const isClosed = infoRes.ok ? infoRes.value.isClosed : false;

            const owned: RawHandle[] = [];
            const disposeOwned = () => {
                for (const h of owned) kernel.lifecycle.disposeHandle(h);
            };

            const buildCap = (
                tipType: gk.MLTipType,
                center: Vec3,
                outwardDir: Vec3,
                pStart: Vec3,
                pEnd: Vec3,
            ): RawHandle | undefined => {
                if (tipType === gk.MLTipType.ArcTip) {
                    const mid: Vec3 = [
                        center[0] + outwardDir[0] * r,
                        center[1] + outwardDir[1] * r,
                        center[2] + outwardDir[2] * r,
                    ];
                    const arcRes = kernel.curves.createArc3Pt({ p1: pStart, p2: mid, p3: pEnd });
                    if (arcRes.ok) {
                        owned.push(arcRes.value);
                        return arcRes.value;
                    }
                }
                const lineRes = kernel.curves.createLine({ start: pStart, end: pEnd });
                if (lineRes.ok) {
                    owned.push(lineRes.value);
                    return lineRes.value;
                }
                return undefined;
            };

            try {
                // Fast path: native SMLib offsetCurve for smooth curves / single segments
                const leftRes = kernel.curves.offsetCurve({ handle, distance: r, planeNormal });
                const rightRes = leftRes.ok
                    ? kernel.curves.offsetCurve({ handle, distance: -r, planeNormal })
                    : undefined;

                if (leftRes.ok) {
                    if (isClosed) {
                        if (rightRes?.ok) kernel.lifecycle.disposeHandle(rightRes.value);
                        return new HandleRef(leftRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                    }
                    if (rightRes?.ok) {
                        owned.push(leftRes.value, rightRes.value);
                        const srcBeg = kernel.queries.evaluateCurveDerivatives({ handle, t: 0, normalized: true });
                        const srcEnd = kernel.queries.evaluateCurveDerivatives({ handle, t: 1, normalized: true });
                        const leftBeg = kernel.curves.evaluateCurve({ handle: leftRes.value, t: 0 });
                        const leftEnd = kernel.curves.evaluateCurve({ handle: leftRes.value, t: 1 });
                        const rightBeg = kernel.curves.evaluateCurve({ handle: rightRes.value, t: 0 });
                        const rightEnd = kernel.curves.evaluateCurve({ handle: rightRes.value, t: 1 });

                        if (srcBeg.ok && srcEnd.ok && leftBeg.ok && leftEnd.ok && rightBeg.ok && rightEnd.ok) {
                            const endOutward: Vec3 = [srcEnd.value.tangent[0], srcEnd.value.tangent[1], srcEnd.value.tangent[2]];
                            const begOutward: Vec3 = [-srcBeg.value.tangent[0], -srcBeg.value.tangent[1], -srcBeg.value.tangent[2]];
                            const endCap = buildCap(endTipType, srcEnd.value.point, endOutward, leftEnd.value.point, rightEnd.value.point);
                            const begCap = buildCap(begTipType, srcBeg.value.point, begOutward, rightBeg.value.point, leftBeg.value.point);

                            const pieces: RawHandle[] = [leftRes.value];
                            if (endCap) pieces.push(endCap);
                            pieces.push(rightRes.value);
                            if (begCap) pieces.push(begCap);

                            const joined = kernel.curves.joinCurves({ handles: pieces, tolerance: 1e-3 });
                            if (joined.ok) {
                                const resultHandle = joined.value;
                                disposeOwned();
                                return new HandleRef(resultHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
                            }
                        }
                        for (const h of owned) {
                            if (h !== leftRes.value) kernel.lifecycle.disposeHandle(h);
                        }
                        return new HandleRef(leftRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                    }
                    return new HandleRef(leftRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                }

                // Native C0 polyline path: query exact control polygon vertices and construct
                // exact offset line segments + analytic arc/line caps joined natively by SMLib.
                const cpRes = kernel.curves.getCurveControlPoints({ handle });
                if (!cpRes.ok || cpRes.value.points.length < 2) {
                    throw new KernelOperationError(leftRes.error.message, leftRes.error.code);
                }

                const pts: Vec3[] = [];
                for (const p of cpRes.value.points) {
                    if (pts.length === 0 || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1], p[2] - pts[pts.length - 1][2]) > 1e-6) {
                        pts.push(p);
                    }
                }
                if (pts.length < 2) throw new Error('MultilineFactory: degenerate polyline');

                const { leftPts, rightPts, begOutward, endOutward } = buildPolylineOffsetPair(pts, r, planeNormal);
                const pieces: RawHandle[] = [];

                for (let i = 0; i < leftPts.length - 1; i++) {
                    const lr = kernel.curves.createLine({ start: leftPts[i], end: leftPts[i + 1] });
                    if (!lr.ok) throw new KernelOperationError(lr.error.message, lr.error.code);
                    owned.push(lr.value);
                    pieces.push(lr.value);
                }

                const endCap = buildCap(endTipType, pts[pts.length - 1], endOutward, leftPts[leftPts.length - 1], rightPts[rightPts.length - 1]);
                if (endCap) pieces.push(endCap);

                for (let i = rightPts.length - 1; i > 0; i--) {
                    const rr = kernel.curves.createLine({ start: rightPts[i], end: rightPts[i - 1] });
                    if (!rr.ok) throw new KernelOperationError(rr.error.message, rr.error.code);
                    owned.push(rr.value);
                    pieces.push(rr.value);
                }

                const begCap = buildCap(begTipType, pts[0], begOutward, rightPts[0], leftPts[0]);
                if (begCap) pieces.push(begCap);

                const joined = kernel.curves.joinCurves({ handles: pieces, tolerance: 1e-3 });
                if (!joined.ok) throw new KernelOperationError(joined.error.message, joined.error.code);
                const resultHandle = joined.value;
                disposeOwned();
                return new HandleRef(resultHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
            } catch (err) {
                disposeOwned();
                throw err;
            }
        });
        return ref as unknown as gk.SpaceInstance;
    }

    get originalItem() {
        return this._curve;
    }
}
