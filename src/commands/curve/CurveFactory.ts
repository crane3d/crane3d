import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, Vec3 } from '../../kernel/index';
import { GeometryFactory, NoOpError, ValidationError } from '../../command/GeometryFactory';
import { DatabaseLike } from "../../editor/DatabaseLike";
import { EditorSignals } from "../../editor/EditorSignals";
import MaterialDatabase from "../../editor/MaterialDatabase";
import { ConstructionPlane } from "../../editor/snaps/ConstructionPlaneSnap";
import { CurveEdgeSnap, EdgePointSnap, FaceCenterPointSnap, FaceSnap, TanTanSnap } from "../../editor/snaps/Snaps";
import { PlaneSnap } from "../../editor/snaps/PlaneSnap";
import { Snap } from "../../editor/snaps/Snap";
import { ContourAndPlacement, curve3d2curve2d, point2point } from "../../util/Conversion";

const curveMinimumPoints = new Map<gk.SpaceType, number>();
curveMinimumPoints.set(gk.SpaceType.Polyline3D, 2);
curveMinimumPoints.set(gk.SpaceType.Hermit3D, 2);
curveMinimumPoints.set(gk.SpaceType.Bezier3D, 2);
curveMinimumPoints.set(gk.SpaceType.Nurbs3D, 4);
curveMinimumPoints.set(gk.SpaceType.CubicSpline3D, 3);

export default class CurveFactory extends GeometryFactory {
    static async projectOntoConstructionSurface(curve: gk.Curve3D, snap: Snap, constructionPlane?: ConstructionPlane): Promise<gk.Curve3D> {
        // if (constructionPlane === undefined) return curve;

        // if (constructionPlane instanceof FaceConstructionPlaneSnap) {
        //     const face = constructionPlane.faceSnap.model;
        //     if (!face.IsPlanar()) {
        //         const surface = face.GetSurface().GetSurface();
        //         const projecteds = await gk.ActionSurfaceCurve.CurveProjection_async(surface, curve, null, false, false);
        //         curve = projecteds[0];
        //         return curve;
        //     }
        //     return curve;
        // } else {
        //     return curve;
        // }
        if (curve.IsStraight(true)) {
            if (snap instanceof PlaneSnap || snap instanceof FaceSnap || snap instanceof FaceCenterPointSnap) {
                return this.projectOntoPlaneSnap(curve, snap) || this.projectOntoConstructionPlane(curve, constructionPlane);
            } else if (snap instanceof CurveEdgeSnap) {
                return this.projectOntoCurveEdgeSnap(curve, snap) || this.projectOntoConstructionPlane(curve, constructionPlane);
            } else if (snap instanceof EdgePointSnap) {
                return this.projectOntoCurveEdgeSnap(curve, snap.edgeSnap) || this.projectOntoConstructionPlane(curve, constructionPlane);
            } else {
                return this.projectOntoConstructionPlane(curve, constructionPlane);
            }
        } else {
            return curve;
        }
    }

    private static projectOntoCurveEdgeSnap(curve: gk.Curve3D, snap: CurveEdgeSnap) {
        const planeSnaps = snap.planes;
        for (const snap of planeSnaps) {
            const result = this.projectOntoPlaneSnap(curve, snap);
            if (result !== undefined) return result;
        }
    }

    private static projectOntoPlaneSnap(curve: gk.Curve3D, snap: PlaneSnap | FaceSnap | FaceCenterPointSnap) {
        let planarized: ContourAndPlacement | undefined;
        const hint = snap.placement;
        if (hint !== undefined) planarized = curve3d2curve2d(curve, hint, true);
        if (planarized !== undefined) {
            const { curve: curve2d, placement } = planarized;
            return new gk.PlaneCurve(placement, curve2d, false);
        }
    }

    private static projectOntoConstructionPlane(curve: gk.Curve3D, constructionPlane?: ConstructionPlane) {
        if (constructionPlane !== undefined) {
            let planarized = curve3d2curve2d(curve, constructionPlane.placement);
            if (planarized === undefined) return curve;
            const { curve: curve2d, placement } = planarized;
            return new gk.PlaneCurve(placement, curve2d, false);
        } else {
            return curve;
        }
    }

    constructionPlane?: ConstructionPlane;

    readonly points = new Array<THREE.Vector3>();
    type = gk.SpaceType.Hermit3D;
    closed = false;
    style = 0;

    get startPoint() { return this.points[0] }
    get otherPoints() { return this.points.slice(1) }

    async calculate() {
        const { points, type } = this;

        if (!this.hasEnoughPoints) throw new ValidationError(`${points.length} points is too few points for ${gk.SpaceType[type]}`);
        // The preview cursor starts exactly on the most recently picked point.
        if ((points.length === 2 || type === gk.SpaceType.Polyline3D)
            && this.last.manhattanDistanceTo(points[points.length - 2]) < 10e-6) throw new NoOpError();

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            if (points.length === 2) {
                const res = kernel.curves.createLine({
                    start: [points[0].x, points[0].y, points[0].z],
                    end: [points[1].x, points[1].y, points[1].z],
                });
                if (!res.ok) throw new ValidationError(res.error.message);
                return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            }

            if (type === gk.SpaceType.Polyline3D) {
                const segHandles = [];
                const total = this.closed ? points.length : points.length - 1;
                for (let i = 0; i < total; i++) {
                    const a = points[i];
                    const b = points[(i + 1) % points.length];
                    const segRes = kernel.curves.createLine({
                        start: [a.x, a.y, a.z],
                        end: [b.x, b.y, b.z],
                    });
                    if (!segRes.ok) {
                        for (const h of segHandles) kernel.lifecycle.disposeHandle(h);
                        throw new ValidationError(segRes.error.message);
                    }
                    segHandles.push(segRes.value);
                }
                const joinRes = kernel.curves.joinCurves({ handles: segHandles, tolerance: 1e-4 });
                for (const h of segHandles) kernel.lifecycle.disposeHandle(h);
                if (!joinRes.ok) throw new ValidationError(joinRes.error.message);
                return new HandleRef(joinRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            }

            const pts: Vec3[] = points.map(p => [p.x, p.y, p.z] as Vec3);
            const res = kernel.curves.createInterpolatedSpline({
                points: pts,
                closed: this.closed,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    get hasEnoughPoints() {
        const { type, points: { length } } = this;

        if (length === 0) return false;
        if (length === 1) return false;
        if (length < curveMinimumPoints.get(type)!) return false;
        return true;
    }

    wouldBeClosed(p: THREE.Vector3) {
        return this.points.length >= 2 && p.manhattanDistanceTo(this.startPoint) < 10e-6;
    }

    set last(point: THREE.Vector3) {
        this.points[this.points.length - 1] = point;
        if (this.wouldBeClosed(point)) this.closed = closed;
    }

    get last() {
        return this.points[this.points.length - 1];
    }

    push(point: THREE.Vector3) {
        this.points.push(point);
    }

    temp?: THREE.Vector3;
    private _snap!: Snap;
    get snap() { return this._snap }
    set snap(snap: Snap) {
        this._snap = snap;
        const points = this.points;
        if (points.length > 2) {
            this.temp = undefined;
            return;
        }
        if (snap instanceof TanTanSnap) {
            if (this.temp === undefined) this.temp = points[points.length - 2];
            points[points.length - 2] = snap.point1;
        } else if (this.temp !== undefined) {
            points[this.points.length - 2] = this.temp;
            this.temp = undefined;
        }
    }
}

export class CurveWithPreviewFactory extends GeometryFactory {
    readonly underlying = new CurveFactory(this.db, this.materials, this.signals);
    readonly preview = new CurveFactory(this.db, this.materials, this.signals);

    constructor(
        protected readonly db: DatabaseLike,
        protected readonly materials: MaterialDatabase,
        protected readonly signals: EditorSignals
    ) {
        super(db, materials, signals);
        this.preview.style = 1;
        this.preview.push(new THREE.Vector3());
    }

    set constructionPlane(constructionPlane: ConstructionPlane | undefined) {
        this.underlying.constructionPlane = constructionPlane;
        this.preview.constructionPlane = constructionPlane;
    }

    set type(t: gk.SpaceType) {
        this.underlying.type = t;
        this.preview.type = t;
    }

    undo() {
        const { underlying, preview } = this;

        const last = preview.points.pop()!;
        preview.points.pop();
        preview.points.push(last);

        underlying.points.pop();
    }

    get canBeClosed() {
        return this.underlying.points.length >= 3;
    }

    get startPoint() { return this.underlying.startPoint }
    get otherPoints() { return this.underlying.otherPoints }

    wouldBeClosed(p: THREE.Vector3) {
        return this.underlying.wouldBeClosed(p);
    }

    set closed(c: boolean) {
        this.underlying.closed = c;
    }

    push(p: THREE.Vector3) {
        this.underlying.points.push(p);
        this.preview.last = p;
        this.preview.push(p.clone());
        this.preview.temp = undefined;
    }

    set snap(snap: Snap) {
        this.underlying.snap = snap;
    }

    async doUpdate() {
        const promises = [this.preview.update(), this.underlying.update()];
        await Promise.all(promises);
        return Promise.resolve([]);
    }

    doCommit() {
        return this.underlying.commit();
    }

    doCancel() {
        this.underlying.cancel();
        this.preview.cancel();
    }
}
