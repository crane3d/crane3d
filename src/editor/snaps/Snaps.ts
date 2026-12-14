import { Y, Z } from "../../util/Constants";
import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel } from '../../kernel';
import { HandleRef } from '../../kernel/smlib/handle-ref';
import * as visual from '../../visual_model/VisualModel';
import { CrossPoint } from "../curves/CrossPointDatabase";
import { AxisSnap, NormalAxisSnap, PointAxisSnap } from "./AxisSnap";
import { createKernelPlacement, PlaneSnap } from "./PlaneSnap";
import { PointSnap } from "./PointSnap";
import { ChoosableSnap, RaycastableSnap, OrRestriction, Restriction, Snap, SnapProjection } from "./Snap";

export class CircleCenterPointSnap extends PointSnap {
    constructor(center: THREE.Vector3, z: THREE.Vector3, private readonly view: visual.CurveEdge) {
        super("Center", center, z.clone().normalize());
    }

    get helper() { return this.view.slice('line') }
}

export class CircleCurveCenterPointSnap extends PointSnap {
    constructor(center: THREE.Vector3, z: THREE.Vector3, readonly curveSnap: CurveSnap) {
        super("Center", center, z.clone().normalize());
    }
}

export class CircularNurbsCenterPointSnap extends PointSnap {
    constructor(center: THREE.Vector3, z: THREE.Vector3, private readonly view: visual.CurveEdge) {
        super("Center", center, z);
    }

    get helper() { return this.view.slice('line') }
}

export class CrossPointSnap extends PointSnap {
    constructor(readonly cross: CrossPoint, readonly curve1: CurveSnap, readonly curve2: CurveSnap) {
        super("Intersection", cross.position);
    }

    additionalSnapsFor(point: THREE.Vector3) {
        let result: RaycastableSnap[] = [];
        result = result.concat(this.curve1.additionalSnapsFor(point));
        result = result.concat(this.curve2.additionalSnapsFor(point));
        return result;
    }
}

export class AxisAxisCrossPointSnap extends PointSnap {
    private readonly _helper = new THREE.Group();
    get helper() { return this._helper }

    constructor(readonly cross: CrossPoint, axis1: AxisSnap, axis2: AxisSnap) {
        super("Intersection", cross.position);
        this._helper.add(axis1.helper.clone());
        this._helper.add(axis2.helper.clone());
    }
}

export class CurvePointSnap extends PointSnap {
    constructor(readonly name: string | undefined, position: THREE.Vector3, readonly curveSnap: CurveSnap, protected readonly _t: number) {
        super(name, position);
    }

    t(_: any) { return this._t }

    get view() { return this.curveSnap.view }
    get model() { return this.curveSnap.model }

    additionalSnapsFor(point: THREE.Vector3) {
        return this.curveSnap.additionalSnapsFor(point);
    }

    override restrictionFor(point: THREE.Vector3): Restriction | undefined {
        return this.curveSnap.restrictionFor(point);
    }

    override additionalSnapsGivenPreviousSnap(point: THREE.Vector3, lastPickedSnap: Snap): Snap[] {
        return this.curveSnap.additionalSnapsGivenPreviousSnap(point, lastPickedSnap);
    }
}


export class AxisCurveCrossPointSnap extends CurvePointSnap {
    constructor(readonly cross: CrossPoint, private readonly axis: AxisSnap, readonly curve: CurveSnap) {
        super("Intersection", cross.position, curve, cross.on2.t);
    }

    get helper() { return this.axis.helper }

    additionalSnapsFor(point: THREE.Vector3) {
        return this.curve.additionalSnapsFor(point);
    }
}

export class CurveEndPointSnap extends CurvePointSnap {
    get tangentSnap(): PointAxisSnap {
        const { _t, curveSnap: { model } } = this;
        if (model instanceof HandleRef) {
            const evalRes = getKernel().curves.evaluateCurve({ handle: model.raw, t: _t });
            const tangent = evalRes.ok
                ? new THREE.Vector3(evalRes.value.tangent[0], evalRes.value.tangent[1], evalRes.value.tangent[2]).normalize()
                : new THREE.Vector3(1, 0, 0);
            return new PointAxisSnap("Tangent", tangent, this.position);
        }
        return new PointAxisSnap("Tangent", new THREE.Vector3(1, 0, 0), this.position);
    }
}

export class EdgePointSnap extends PointSnap {
    constructor(name: string, position: THREE.Vector3, tangent: THREE.Vector3, readonly edgeSnap: CurveEdgeSnap) {
        super(name, position, tangent);
    }

    override get helper() { return this.edgeSnap.helper }

    override restrictionFor(point: THREE.Vector3) {
        return this.edgeSnap.restrictionFor(point);
    }
}

export class FaceCenterPointSnap extends PointSnap {
    constructor(position: THREE.Vector3, normal: THREE.Vector3, readonly faceSnap: FaceSnap) {
        super("Center", position, normal);
    }

    additionalSnapsFor(point: THREE.Vector3) {
        const normalSnap = new NormalAxisSnap(this.normal, point);
        return [normalSnap];
    }

    get normalSnap(): PointAxisSnap {
        return this.faceSnap.additionalSnapsFor(this.position)[0];
    }

    get placement() {
        return this.faceSnap.placement;
    }
}

export class CurveEdgeSnap extends Snap {
    readonly name = "Edge";

    constructor(readonly view: visual.CurveEdge, private readonly model: gk.CurveEdge | HandleRef) {
        super();
    }

    override get helper() { return this.view.slice('line') }

    t(point: THREE.Vector3) {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: this.model.raw,
                edgeId: this.view.index,
                point: [point.x, point.y, point.z],
            });
            return res.ok ? res.value.parameterU : 0;
        }
        return 0;
    }

    project(point: THREE.Vector3) {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: this.model.raw,
                edgeId: this.view.index,
                point: [point.x, point.y, point.z],
            });
            if (res.ok) {
                const position = new THREE.Vector3(res.value.point[0], res.value.point[1], res.value.point[2]);
                const tan = res.value.tangent
                    ? new THREE.Vector3(res.value.tangent[0], res.value.tangent[1], res.value.tangent[2]).normalize()
                    : Z.clone();
                const orientation = new THREE.Quaternion().setFromUnitVectors(Z, tan);
                return { position, orientation };
            }
        }
        return { position: point.clone(), orientation: new THREE.Quaternion() };
    }

    isValid(pt: THREE.Vector3): boolean {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: this.model.raw,
                edgeId: this.view.index,
                point: [pt.x, pt.y, pt.z],
            });
            return res.ok && res.value.distance < 10e-4;
        }
        return false;
    }

    restrictionFor(_point: THREE.Vector3): Restriction | undefined {
        const planar = this.planes;
        if (planar.length === 0) return undefined;
        else if (planar.length === 1) return planar[0];
        else return new OrRestriction(planar);
    }

    get planes() {
        const planar: PlaneSnap[] = [];
        if (this.model instanceof HandleRef) {
            const kernel = getKernel();
            const edgeInfo = kernel.queries.getEdgeInfo(this.model.raw, this.view.index);
            if (edgeInfo.ok) {
                for (const fid of edgeInfo.value.adjacentFaceIds) {
                    const faceInfo = kernel.queries.getFaceInfo(this.model.raw, fid);
                    if (faceInfo.ok && faceInfo.value.isPlanar && faceInfo.value.planeNormal && faceInfo.value.planeOrigin) {
                        const n = new THREE.Vector3(
                            faceInfo.value.planeNormal[0],
                            faceInfo.value.planeNormal[1],
                            faceInfo.value.planeNormal[2],
                        ).normalize();
                        const p = new THREE.Vector3(
                            faceInfo.value.planeOrigin[0],
                            faceInfo.value.planeOrigin[1],
                            faceInfo.value.planeOrigin[2],
                        );
                        planar.push(new PlaneSnap(n, p));
                    }
                }
            }
        }
        return planar;
    }
}

const zero = new THREE.Vector3();

interface PlanarFrame {
    origin: THREE.Vector3;
    u: THREE.Vector3;
    v: THREE.Vector3;
    normal: THREE.Vector3;
}

interface Circle2D {
    cx: number;
    cy: number;
    r: number;
}

function extractPlanarCurveData(handle: HandleRef): {
    frame: PlanarFrame;
    points3d: THREE.Vector3[];
    points2d: THREE.Vector2[];
    isClosed: boolean;
    circle?: Circle2D;
} | undefined {
    const sampleRes = getKernel().curves.sampleCurve({ handle: handle.raw, chordTolerance: 0.01 });
    if (!sampleRes.ok) return undefined;
    const pos = sampleRes.value.positions;
    const count = Math.floor(pos.length / 3);
    if (count < 3) return undefined;

    const points3d: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
        points3d.push(new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    }

    const origin = points3d[0].clone();
    let u: THREE.Vector3 | undefined;
    let normal: THREE.Vector3 | undefined;

    for (let i = 1; i < points3d.length; i++) {
        const d = points3d[i].clone().sub(origin);
        if (d.lengthSq() > 1e-8) {
            if (!u) {
                u = d.normalize();
            } else {
                const cross = new THREE.Vector3().crossVectors(u, d);
                if (cross.lengthSq() > 1e-8) {
                    normal = cross.normalize();
                    break;
                }
            }
        }
    }
    if (!u || !normal) return undefined;

    // Verify all points are coplanar
    for (const p of points3d) {
        if (Math.abs(p.clone().sub(origin).dot(normal)) > 1e-2) {
            return undefined;
        }
    }
    const v = new THREE.Vector3().crossVectors(normal, u).normalize();
    const frame: PlanarFrame = { origin, u, v, normal };

    const points2d = points3d.map(p => {
        const rel = p.clone().sub(origin);
        return new THREE.Vector2(rel.dot(u!), rel.dot(v));
    });

    let circle: Circle2D | undefined;
    if (sampleRes.value.isClosed && points2d.length >= 6) {
        // Fit circle from 3 well-spaced points
        const p0 = points2d[0];
        const p1 = points2d[Math.floor(points2d.length / 3)];
        const p2 = points2d[Math.floor((2 * points2d.length) / 3)];
        const det = 2 * (p0.x * (p1.y - p2.y) + p1.x * (p2.y - p0.y) + p2.x * (p0.y - p1.y));
        if (Math.abs(det) > 1e-8) {
            const p0s = p0.lengthSq();
            const p1s = p1.lengthSq();
            const p2s = p2.lengthSq();
            const cx = (p0s * (p1.y - p2.y) + p1s * (p2.y - p0.y) + p2s * (p0.y - p1.y)) / det;
            const cy = (p0s * (p2.x - p1.x) + p1s * (p0.x - p2.x) + p2s * (p1.x - p0.x)) / det;
            const r = Math.hypot(p0.x - cx, p0.y - cy);
            if (r > 1e-5) {
                let maxErr = 0;
                for (const p of points2d) {
                    const err = Math.abs(Math.hypot(p.x - cx, p.y - cy) - r);
                    if (err > maxErr) maxErr = err;
                }
                if (maxErr < Math.max(1e-2, r * 1e-2)) {
                    circle = { cx, cy, r };
                }
            }
        }
    }

    return { frame, points3d, points2d, isClosed: sampleRes.value.isClosed, circle };
}

function projectToFrame2D(p: THREE.Vector3, frame: PlanarFrame): THREE.Vector2 {
    const rel = p.clone().sub(frame.origin);
    return new THREE.Vector2(rel.dot(frame.u), rel.dot(frame.v));
}

function unprojectFromFrame2D(x: number, y: number, frame: PlanarFrame): THREE.Vector3 {
    return frame.origin.clone().addScaledVector(frame.u, x).addScaledVector(frame.v, y);
}

export class CurveSnap extends Snap {
    readonly name = "Curve";

    constructor(readonly view: visual.SpaceInstance<visual.Curve3D>, readonly model: gk.Curve3D | HandleRef) {
        super();
    }

    t(point: THREE.Vector3) {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: this.model.raw,
                point: [point.x, point.y, point.z],
            });
            return res.ok ? res.value.parameterU : 0;
        }
        return 0;
    }

    project(point: THREE.Vector3) {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: this.model.raw,
                point: [point.x, point.y, point.z],
            });
            if (res.ok) {
                const position = new THREE.Vector3(res.value.point[0], res.value.point[1], res.value.point[2]);
                const tan = res.value.tangent
                    ? new THREE.Vector3(res.value.tangent[0], res.value.tangent[1], res.value.tangent[2]).normalize()
                    : Z.clone();
                const orientation = new THREE.Quaternion().setFromUnitVectors(Z, tan);
                return { position, orientation };
            }
        }
        return { position: point.clone(), orientation: new THREE.Quaternion() };
    }

    isValid(pt: THREE.Vector3): boolean {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: this.model.raw,
                point: [pt.x, pt.y, pt.z],
            });
            return res.ok && res.value.distance < 10e-4;
        }
        return false;
    }

    additionalSnapsFor(point: THREE.Vector3) {
        const { model } = this;
        const kernel = getKernel();
        let tangent = new THREE.Vector3(1, 0, 0);
        const normal = new THREE.Vector3();
        const binormal = new THREE.Vector3();

        if (model instanceof HandleRef) {
            const res = kernel.queries.closestPointOnCurve({
                handle: model.raw,
                point: [point.x, point.y, point.z],
            });
            if (res.ok && res.value.tangent) {
                tangent = new THREE.Vector3(res.value.tangent[0], res.value.tangent[1], res.value.tangent[2]).normalize();
            }

            // Estimate curvature normal via finite difference of tangent if curved
            if (res.ok) {
                const u = res.value.parameterU;
                const eps = 1e-3;
                const tPlus = kernel.curves.evaluateCurve({ handle: model.raw, t: Math.min(1, u + eps) });
                const tMinus = kernel.curves.evaluateCurve({ handle: model.raw, t: Math.max(0, u - eps) });
                if (tPlus.ok && tMinus.ok) {
                    const tp = new THREE.Vector3(tPlus.value.tangent[0], tPlus.value.tangent[1], tPlus.value.tangent[2]).normalize();
                    const tm = new THREE.Vector3(tMinus.value.tangent[0], tMinus.value.tangent[1], tMinus.value.tangent[2]).normalize();
                    const dT = tp.sub(tm);
                    dT.addScaledVector(tangent, -dT.dot(tangent));
                    if (dT.length() > 1e-5) {
                        normal.copy(dT).normalize();
                        binormal.copy(tangent).cross(normal).normalize();
                    }
                }
            }
        }

        if (normal.manhattanDistanceTo(zero) < 10e-6) {
            normal.copy(tangent).cross(Z);
            if (normal.manhattanDistanceTo(zero) < 10e-6)
                normal.copy(tangent).cross(Y);
            normal.normalize();
        }
        if (binormal.manhattanDistanceTo(zero) < 10e-6) {
            binormal.copy(normal).cross(tangent);
            binormal.normalize();
        }

        const normalSnap = new PointAxisSnap("Normal", normal, point);
        const binormalSnap = new PointAxisSnap("Binormal", binormal, point);
        const tangentSnap = new PointAxisSnap("Tangent", tangent, point);
        return [normalSnap, binormalSnap, tangentSnap];
    }

    override additionalSnapsGivenPreviousSnap(last: THREE.Vector3, lastPickedSnap: Snap) {
        const { model } = this;
        if (!(model instanceof HandleRef)) return [];

        const data = extractPlanarCurveData(model);
        if (!data) return [];
        const { frame, circle } = data;

        // Check last point lies on curve's plane
        if (Math.abs(last.clone().sub(frame.origin).dot(frame.normal)) > 1e-2) return [];

        const result: PointSnap[] = [];
        const last2d = projectToFrame2D(last, frame);

        // 1. Point-to-curve tangent snaps
        if (circle) {
            const dx = last2d.x - circle.cx;
            const dy = last2d.y - circle.cy;
            const dist = Math.hypot(dx, dy);
            if (dist > circle.r + 1e-4) {
                const baseAngle = Math.atan2(dy, dx);
                const alpha = Math.acos(Math.min(1, Math.max(-1, circle.r / dist)));
                for (const sign of [1, -1]) {
                    const a = baseAngle + sign * alpha;
                    const tx = circle.cx + circle.r * Math.cos(a);
                    const ty = circle.cy + circle.r * Math.sin(a);
                    result.push(new PointSnap("Tangent", unprojectFromFrame2D(tx, ty, frame)));
                }
            }
        } else {
            // General planar curve point-to-curve tangent search via sampled cross-product sign changes
            const kernel = getKernel();
            const N = 64;
            let prevCross: number | undefined;
            let prevT = 0;
            for (let i = 0; i <= N; i++) {
                const t = i / N;
                const ev = kernel.curves.evaluateCurve({ handle: model.raw, t });
                if (!ev.ok) continue;
                const p3 = new THREE.Vector3(...ev.value.point);
                const t3 = new THREE.Vector3(...ev.value.tangent);
                const p2 = projectToFrame2D(p3, frame);
                const tan2 = new THREE.Vector2(t3.dot(frame.u), t3.dot(frame.v));
                const dir2 = p2.clone().sub(last2d);
                if (dir2.lengthSq() < 1e-8 || tan2.lengthSq() < 1e-8) continue;
                const cross = dir2.x * tan2.y - dir2.y * tan2.x;
                if (prevCross !== undefined && prevCross * cross <= 0) {
                    let lo = prevT;
                    let hi = t;
                    let fLo = prevCross;
                    for (let iter = 0; iter < 16; iter++) {
                        const mid = 0.5 * (lo + hi);
                        const evM = kernel.curves.evaluateCurve({ handle: model.raw, t: mid });
                        if (!evM.ok) break;
                        const pm = projectToFrame2D(new THREE.Vector3(...evM.value.point), frame);
                        const tm = new THREE.Vector2(
                            new THREE.Vector3(...evM.value.tangent).dot(frame.u),
                            new THREE.Vector3(...evM.value.tangent).dot(frame.v),
                        );
                        const dm = pm.clone().sub(last2d);
                        const fM = dm.x * tm.y - dm.y * tm.x;
                        if (fLo * fM <= 0) {
                            hi = mid;
                        } else {
                            lo = mid;
                            fLo = fM;
                        }
                    }
                    const evFinal = kernel.curves.evaluateCurve({ handle: model.raw, t: 0.5 * (lo + hi) });
                    if (evFinal.ok) {
                        const pt = new THREE.Vector3(...evFinal.value.point);
                        if (pt.distanceTo(last) > 1e-3) {
                            result.push(new PointSnap("Tangent", pt));
                        }
                    }
                }
                prevCross = cross;
                prevT = t;
            }
        }

        // 2. Mutual Tan/Tan snaps between two coplanar curves
        if (lastPickedSnap instanceof CurvePointSnap) lastPickedSnap = lastPickedSnap.curveSnap;
        if (lastPickedSnap instanceof CurveSnap && lastPickedSnap.model instanceof HandleRef && lastPickedSnap.model !== model) {
            const lastData = extractPlanarCurveData(lastPickedSnap.model);
            if (!lastData) return result;
            const sameNormal = Math.abs(frame.normal.dot(lastData.frame.normal)) > 1 - 1e-4;
            const coplanar = Math.abs(lastData.frame.origin.clone().sub(frame.origin).dot(frame.normal)) < 1e-2;
            if (!sameNormal || !coplanar) return result;

            if (circle && lastData.circle) {
                const c1_3d = unprojectFromFrame2D(lastData.circle.cx, lastData.circle.cy, lastData.frame);
                const c1_2d = projectToFrame2D(c1_3d, frame);
                const r1 = lastData.circle.r;
                const c2_2d = new THREE.Vector2(circle.cx, circle.cy);
                const r2 = circle.r;

                const dx = c2_2d.x - c1_2d.x;
                const dy = c2_2d.y - c1_2d.y;
                const d = Math.hypot(dx, dy);
                if (d > 1e-5) {
                    const base = Math.atan2(dy, dx);
                    // External tangents (k = +1) and internal tangents (k = -1)
                    for (const k of [1, -1]) {
                        const cosPhi = (r1 - k * r2) / d;
                        if (Math.abs(cosPhi) <= 1 - 1e-6) {
                            const phi = Math.acos(cosPhi);
                            for (const sign of [1, -1]) {
                                const theta1 = base + sign * phi;
                                const theta2 = k === 1 ? theta1 : theta1 + Math.PI;
                                const p1 = unprojectFromFrame2D(
                                    c1_2d.x + r1 * Math.cos(theta1),
                                    c1_2d.y + r1 * Math.sin(theta1),
                                    frame,
                                );
                                const p2 = unprojectFromFrame2D(
                                    c2_2d.x + r2 * Math.cos(theta2),
                                    c2_2d.y + r2 * Math.sin(theta2),
                                    frame,
                                );
                                result.push(new TanTanSnap(p1, p2));
                            }
                        }
                    }
                }
            }
        }

        return result;
    }

    override restrictionFor(point: THREE.Vector3): Restriction | undefined {
        const { model } = this;
        if (model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnCurve({
                handle: model.raw,
                point: [point.x, point.y, point.z],
            });
            const tangent = res.ok && res.value.tangent
                ? new THREE.Vector3(res.value.tangent[0], res.value.tangent[1], res.value.tangent[2]).normalize()
                : Z.clone();
            return new PlaneSnap(tangent, point);
        }
        return new PlaneSnap(Z.clone(), point);
    }
}

export class TanTanSnap extends PointSnap {
    constructor(readonly point1: THREE.Vector3, readonly point2: THREE.Vector3) {
        super("Tan/Tan", point2);
    }
}

export class FaceSnap extends Snap implements ChoosableSnap {
    readonly name = "Face";

    constructor(readonly view: visual.Face, private readonly model: gk.Face | HandleRef) {
        super();
    }

    private getFaceBoundingBox(): THREE.Box3 | null {
        if ((this.view as any).boundingBox instanceof THREE.Box3) {
            return (this.view as any).boundingBox;
        }
        const geom = (this.view as any).geometry;
        if (!geom) return null;
        if (!geom.boundingBox) {
            geom.computeBoundingBox();
        }
        return geom.boundingBox;
    }

    private readonly mat = new THREE.Matrix4();
    project(point: THREE.Vector3) {
        const { model, mat } = this;
        if (model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnFace({
                handle: model.raw,
                faceId: this.view.index,
                point: [point.x, point.y, point.z],
            });
            if (res.ok) {
                const position = new THREE.Vector3(res.value.point[0], res.value.point[1], res.value.point[2]);
                const bbox = this.getFaceBoundingBox();
                if (bbox) {
                    bbox.clampPoint(position, position);
                }
                const normal = res.value.normal
                    ? new THREE.Vector3(res.value.normal[0], res.value.normal[1], res.value.normal[2]).normalize()
                    : new THREE.Vector3(0, 0, 1);
                mat.lookAt(new THREE.Vector3(), normal, new THREE.Vector3(0, 0, 1));
                const orientation = new THREE.Quaternion().setFromRotationMatrix(mat);
                return { position, orientation };
            }
        }
        return { position: point.clone(), orientation: new THREE.Quaternion() };
    }

    isValid(point: THREE.Vector3): boolean {
        const { model } = this;
        if (model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnFace({
                handle: model.raw,
                faceId: this.view.index,
                point: [point.x, point.y, point.z],
            });
            if (!res.ok || res.value.distance >= 10e-4) return false;
            const bbox = this.getFaceBoundingBox();
            if (bbox) {
                const projected = new THREE.Vector3(res.value.point[0], res.value.point[1], res.value.point[2]);
                if (bbox.distanceToPoint(projected) >= 10e-4) return false;
            }
            return true;
        }
        return false;
    }

    restrictionFor(point: THREE.Vector3) {
        if (this.model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnFace({
                handle: this.model.raw,
                faceId: this.view.index,
                point: [point.x, point.y, point.z],
            });
            const normal = res.ok && res.value.normal
                ? new THREE.Vector3(res.value.normal[0], res.value.normal[1], res.value.normal[2]).normalize()
                : Z.clone();
            return new PlaneSnap(normal, point);
        }
        return new PlaneSnap(Z.clone(), point);
    }

    additionalSnapsFor(point: THREE.Vector3) {
        const { model } = this;
        if (model instanceof HandleRef) {
            const res = getKernel().queries.closestPointOnFace({
                handle: model.raw,
                faceId: this.view.index,
                point: [point.x, point.y, point.z],
            });
            const normal = res.ok && res.value.normal
                ? new THREE.Vector3(res.value.normal[0], res.value.normal[1], res.value.normal[2]).normalize()
                : Z.clone();
            return [new NormalAxisSnap(normal, point)];
        }
        return [new NormalAxisSnap(Z.clone(), point)];
    }

    private readonly n = new THREE.Vector3();
    intersect(raycaster: THREE.Raycaster, info?: { position: THREE.Vector3, orientation: THREE.Quaternion }): SnapProjection | undefined {
        if (info === undefined) return;
        const { n } = this;
        const orientation = info.orientation;
        n.set(0, 0, 1).applyQuaternion(orientation);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, info.position);
        const position = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
        if (position === null) return;
        return { position, orientation };
    }

    get placement(): any {
        if (this.model instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(this.model.raw, this.view.index);
            if (!info.ok || !info.value.isPlanar || !info.value.planeOrigin || !info.value.planeNormal) {
                return undefined;
            }
            return createKernelPlacement(
                new THREE.Vector3(info.value.planeOrigin[0], info.value.planeOrigin[1], info.value.planeOrigin[2]),
                new THREE.Vector3(info.value.planeNormal[0], info.value.planeNormal[1], info.value.planeNormal[2]),
            );
        }
        return undefined;
    }
}
