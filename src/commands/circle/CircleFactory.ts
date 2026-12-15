import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { fromVec3, toVec3, type QuatLike, type Vec3Like } from '../../kernel/types';
import { quatIdentity, v3, v3Add, v3ApplyQuat, v3Cross, v3Dist, v3Mid, v3Norm, v3Sub, V3_Z } from '../../kernel/math';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import * as visual from "../../visual_model/VisualModel";

export enum Mode { Horizontal, Vertical }

export interface EditCircleParams {
    radius: number;
}

export class CenterCircleFactory extends GeometryFactory {
    center!: Vec3Like;
    point!: Vec3Like;
    orientation: QuatLike = quatIdentity();
    mode = Mode.Horizontal;

    get radius() { return this.point && this.center ? v3Dist(this.point, this.center) : 0 }
    set radius(r: number) { this.point = v3Add(this.center, v3(r, 0, 0)) }

    toggleMode() {
        this.mode = this.mode === Mode.Vertical ? Mode.Horizontal : Mode.Vertical;
    }

    async calculate() {
        const { mode, center, radius, point, normal } = this;
        if (radius < 1e-6) throw new ValidationError("Circle radius must be > 0");

        const [, , z] = CenterCircleFactory.orientHorizontalOrVertical(point, center, normal, mode);
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createCircle({
                center: toVec3(center),
                normal: toVec3(z),
                radius,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    private get normal(): Vec3Like {
        return v3ApplyQuat(V3_Z, this.orientation);
    }

    static orientHorizontalOrVertical(p1: Vec3Like, p2: Vec3Like, n: Vec3Like, mode: Mode): [Vec3Like, Vec3Like, Vec3Like] {
        const localY = v3Norm(v3Sub(p1, p2));
        const localZ = v3Cross(n, localY);

        if (mode === Mode.Vertical) {
            return [n, localY, localZ];
        } else {
            return [localY, localZ, n];
        }
    }
}

export class TwoPointCircleFactory extends CenterCircleFactory {
    p1!: Vec3Like;

    set p2(point: Vec3Like) {
        this.point = point;
        this.center = v3Mid(this.p1, point);
    }
}

export class ThreePointCircleFactory extends GeometryFactory {
    p1!: Vec3Like;
    p2!: Vec3Like;
    p3!: Vec3Like;
    private _cachedCenter: Vec3Like = v3();

    async calculate() {
        const { p1, p2, p3 } = this;
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createCircle3Pt({
                p1: toVec3(p1),
                p2: toVec3(p2),
                p3: toVec3(p3),
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            const info = kernel.queries.getCurveCanonicalInfo({ handle: res.value });
            if (info.ok && info.value.center) {
                this._cachedCenter = fromVec3(info.value.center);
            }
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    get center(): Vec3Like {
        const kernel = getKernel();
        const res = kernel.curves.createCircle3Pt({
            p1: toVec3(this.p1),
            p2: toVec3(this.p2),
            p3: toVec3(this.p3),
        });
        if (!res.ok) return this._cachedCenter;
        try {
            const info = kernel.queries.getCurveCanonicalInfo({ handle: res.value });
            if (info.ok && info.value.center) {
                this._cachedCenter = fromVec3(info.value.center);
            }
        } finally {
            kernel.lifecycle.disposeHandle(res.value);
        }
        return this._cachedCenter;
    }
}

export class EditCircleFactory extends GeometryFactory implements EditCircleParams {
    private _radius = 1;
    get radius() {
        return this._radius;
    }

    set radius(radius: number) {
        this._radius = radius;
    }

    private _axis: Vec3Like = v3(0, 0, 1);
    get axis() { return this._axis }

    private _center: Vec3Like = v3();
    get center() { return this._center }

    private _circle!: visual.SpaceInstance<visual.Curve3D>;
    set circle(circle: visual.SpaceInstance<visual.Curve3D>) {
        this._circle = circle;
        const model = this.db.lookup(circle);
        const kernel = getKernel();
        if (model instanceof HandleRef) {
            const info = kernel.queries.getCurveCanonicalInfo({ handle: model.raw });
            if (info.ok && info.value.center && info.value.normal && info.value.radius !== undefined) {
                this._center = fromVec3(info.value.center);
                this._axis = fromVec3(info.value.normal);
                this._radius = info.value.radius;
                return;
            }
            const bboxRes = kernel.queries.getCombinedBoundingBox([model.raw]);
            if (bboxRes.ok) {
                this._center = fromVec3(bboxRes.value.center);
                const [sx, sy, sz] = bboxRes.value.size;
                this._radius = Math.max(sx, sy, sz) * 0.5;
                if (sz <= sx && sz <= sy) this._axis = v3(0, 0, 1);
                else if (sy <= sx && sy <= sz) this._axis = v3(0, 1, 0);
                else this._axis = v3(1, 0, 0);
            }
        }
    }

    async calculate() {
        const { center, axis, radius } = this;
        if (radius <= 0) throw new ValidationError("Circle radius must be > 0");
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createCircle({
                center: toVec3(center),
                normal: toVec3(axis),
                radius,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    get originalItem() {
        return this._circle;
    }
}