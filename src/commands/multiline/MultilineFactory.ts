import * as c3d from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3 } from '../../kernel/index';
import { GeometryFactory } from '../../command/GeometryFactory';
import { curve3d2curve2d, unit } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';

export interface MultilineParams {
    begTipType: c3d.MLTipType;
    endTipType: c3d.MLTipType;
    radius: number;
}

export default class MultilineFactory extends GeometryFactory implements MultilineParams {
    private _curve!: visual.SpaceInstance<visual.Curve3D>;
    private _curveHandle?: HandleRef;
    private model!: c3d.Contour;
    private placement!: c3d.Placement3D;
    private surface?: c3d.Surface;

    set curve(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve = curve;
        const inst = this.db.lookup(curve);
        if ((inst as unknown) instanceof HandleRef) {
            this._curveHandle = inst as unknown as HandleRef;
            return;
        }
        const item = inst.GetSpaceItem()!;
        const curve3d = item.Cast<c3d.Curve3D>(item.IsA());
        const { curve: curve2d, placement, surface } = curve3d2curve2d(curve3d, new c3d.Placement3D())!;
        this.model = new c3d.Contour([curve2d], false);
        this.placement = placement;
        this.surface = surface;
    }

    begTipType = c3d.MLTipType.ArcTip;
    endTipType = c3d.MLTipType.ArcTip;
    radius = 0.1;

    async calculate() {
        if (this._curveHandle) {
            const kernel = getKernel();
            const handle = this._curveHandle.raw;
            const r = Math.max(1e-4, Math.abs(this.radius));

            const ref = await getKernelQueue().enqueue(() => {
                // Sample source curve and build closed offset envelope (mitered + rounded/capped ends)
                const sampled = kernel.curves.sampleCurve({ handle, chordTolerance: 0.01 });
                if (!sampled.ok) throw new Error(sampled.error.message);
                const pos = sampled.value.positions;
                const pts: Vec3[] = [];
                for (let i = 0; i + 2 < pos.length; i += 3) {
                    const p: Vec3 = [pos[i], pos[i + 1], pos[i + 2]];
                    if (pts.length === 0 || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1], p[2] - pts[pts.length - 1][2]) > 1e-6) {
                        pts.push(p);
                    }
                }
                if (pts.length < 2) throw new Error('multiline: curve has fewer than 2 points');

                const normal: Vec3 = [0, 0, 1];
                const leftPts: Vec3[] = [];
                const rightPts: Vec3[] = [];

                const segNormal = (a: Vec3, b: Vec3): [number, number] => {
                    const dx = b[0] - a[0];
                    const dy = b[1] - a[1];
                    const len = Math.hypot(dx, dy) || 1;
                    return [-dy / len, dx / len];
                };

                for (let i = 0; i < pts.length; i++) {
                    const p = pts[i];
                    let nx = 0, ny = 0;
                    let scale = 1;
                    if (i === 0) {
                        [nx, ny] = segNormal(pts[0], pts[1]);
                    } else if (i === pts.length - 1) {
                        [nx, ny] = segNormal(pts[i - 1], pts[i]);
                    } else {
                        const [n1x, n1y] = segNormal(pts[i - 1], pts[i]);
                        const [n2x, n2y] = segNormal(pts[i], pts[i + 1]);
                        const bx = n1x + n2x;
                        const by = n1y + n2y;
                        const blen = Math.hypot(bx, by);
                        if (blen > 1e-6) {
                            nx = bx / blen;
                            ny = by / blen;
                            const dot = nx * n1x + ny * n1y;
                            scale = Math.min(4, 1 / Math.max(0.25, dot));
                        } else {
                            nx = n1x;
                            ny = n1y;
                        }
                    }
                    leftPts.push([p[0] + nx * r * scale, p[1] + ny * r * scale, p[2]]);
                    rightPts.push([p[0] - nx * r * scale, p[1] - ny * r * scale, p[2]]);
                }

                // Build end caps (semicircular arc tip approximation or linear tip)
                const buildTip = (center: Vec3, from: Vec3, to: Vec3): Vec3[] => {
                    const a0 = Math.atan2(from[1] - center[1], from[0] - center[0]);
                    const a1 = Math.atan2(to[1] - center[1], to[0] - center[0]);
                    let diff = a1 - a0;
                    while (diff <= -Math.PI) diff += 2 * Math.PI;
                    while (diff > Math.PI) diff -= 2 * Math.PI;
                    const steps = 8;
                    const arcPts: Vec3[] = [];
                    for (let k = 1; k < steps; k++) {
                        const ang = a0 + (diff * k) / steps;
                        arcPts.push([center[0] + Math.cos(ang) * r, center[1] + Math.sin(ang) * r, center[2]]);
                    }
                    return arcPts;
                };

                const endTipPts = buildTip(pts[pts.length - 1], leftPts[leftPts.length - 1], rightPts[rightPts.length - 1]);
                const begTipPts = buildTip(pts[0], rightPts[0], leftPts[0]);
                const loopPts: Vec3[] = [
                    ...leftPts,
                    ...endTipPts,
                    ...rightPts.slice().reverse(),
                    ...begTipPts,
                ];

                const splineRes = kernel.curves.createInterpolatedSpline({ points: loopPts, closed: true });
                if (!splineRes.ok) {
                    // Fallback to offsetCurve
                    const offRes = kernel.curves.offsetCurve({ handle, distance: r, planeNormal: normal });
                    if (!offRes.ok) throw new Error(offRes.error.message);
                    return new HandleRef(offRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                }
                return new HandleRef(splineRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return ref as unknown as c3d.SpaceInstance;
        }

        const { model, placement, begTipType, endTipType, radius } = this;

        const vertInfo = new c3d.VertexOfMultilineInfo();
        const begTip = new c3d.MLTipParams(begTipType, unit(radius));
        const endTip = new c3d.MLTipParams(endTipType, unit(radius));

        const multiline = new c3d.Multiline(model, vertInfo, [-unit(radius), unit(radius)], begTip, endTip, true, false);

        const begTipCurve = multiline.GetBegTipCurve()!;
        const endTipCurve = multiline.GetEndTipCurve()!;
        const contour1 = multiline.GetCurve(0)!;
        const contour2 = multiline.GetCurve(multiline.GetCurvesCount() - 1)!;
        const outContour = new c3d.Contour([], false);
        outContour.AddCurveWithRuledCheck(begTipCurve, 1e-6);
        outContour.AddCurveWithRuledCheck(contour1, 1e-6);
        outContour.AddCurveWithRuledCheck(endTipCurve, 1e-6);
        outContour.AddCurveWithRuledCheck(contour2, 1e-6);

        return new c3d.SpaceInstance(new c3d.PlaneCurve(placement, outContour, false));
    }

    get originalItem() {
        return this._curve;
    }
}
