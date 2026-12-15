import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type QuatLike, type Vec3Like } from '../../kernel/types';
import {
    makeBasisMat4,
    type Mat4Like,
    quatIdentity,
    v3Add,
    v3AddScaled,
    v3ApplyQuat,
    v3Clone,
    v3Cross,
    v3Dist,
    v3Dot,
    v3Len,
    v3Manhattan,
    v3Mid,
    v3Norm,
    v3Scale,
    v3Sub,
    V3_X,
    V3_Z,
} from '../../kernel/math';
import { GeometryFactory, NoOpError, ValidationError } from '../../command/GeometryFactory';
import { ConstructionPlane } from "../../editor/snaps/ConstructionPlaneSnap";
import * as visual from "../../visual_model/VisualModel";

export type FourCorners = { p1: Vec3Like, p2: Vec3Like, p3: Vec3Like, p4: Vec3Like };

abstract class RectangleFactory extends GeometryFactory {
    constructionPlane?: ConstructionPlane;
    p1!: Vec3Like;
    p2!: Vec3Like;

    async calculate() {
        const { p1, p2, p3, p4 } = this.orthogonal();
        const u = v3Sub(p2, p1);
        const v = v3Sub(p4, p1);
        const width = v3Len(u);
        const height = v3Len(v);
        if (width < 1e-6 || height < 1e-6) throw new ValidationError("Width and height must be > 0");

        const xAxis = v3Scale(u, 1 / width);
        const normal = v3Norm(v3Cross(xAxis, v));
        const center = v3Mid(p1, p3);

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createRectangle({
                center: toVec3(center),
                normal: toVec3(normal),
                xAxis: toVec3(xAxis),
                width,
                height,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    protected abstract orthogonal(): FourCorners;

    get basis(): Mat4Like {
        const { p1, p2, p3 } = this.orthogonal();
        const AB = v3Norm(v3Sub(p2, p1));
        const AC = v3Norm(v3Sub(p3, p2));
        return makeBasisMat4(AB, AC, v3Norm(v3Cross(AB, AC)));
    }
}

export class ThreePointRectangleFactory extends RectangleFactory {
    p3!: Vec3Like;

    static orthogonal(p1: Vec3Like, p2: Vec3Like, p3: Vec3Like): FourCorners {
        const AB = v3Sub(p2, p1);
        const BC = v3Sub(p3, p2);
        const heightNormal = v3Norm(v3Cross(AB, BC));

        const depthNormal = v3Norm(v3Cross(AB, heightNormal));
        const depth = v3Dot(v3Sub(p3, p2), depthNormal);
        const adjP3 = v3AddScaled(p2, depthNormal, depth);
        const p4 = v3Add(v3Sub(adjP3, p2), p1);

        return { p1: v3Clone(p1), p2: v3Clone(p2), p3: adjP3, p4 };
    }

    protected orthogonal() {
        const { p1, p2, p3 } = this;
        return ThreePointRectangleFactory.orthogonal(p1, p2, p3);
    }
}

export abstract class DiagonalRectangleFactory extends RectangleFactory {
    orientation: QuatLike = quatIdentity();

    static orthogonal(corner1: Vec3Like, corner2: Vec3Like, normal: Vec3Like, up?: Vec3Like): FourCorners {
        const nz = v3Norm(normal);
        const refUp = up ?? (Math.abs(v3Dot(nz, V3_Z)) > 1 - 10e-6 ? V3_X : V3_Z);
        // Orthonormal frame matching THREE.Matrix4.lookAt(origin, normal, up)
        const zAxis = v3Scale(nz, -1);
        const xAxis = v3Norm(v3Cross(refUp, zAxis));
        const yAxis = v3Cross(zAxis, xAxis);

        const c1x = v3Dot(corner1, xAxis), c1y = v3Dot(corner1, yAxis), c1z = v3Dot(corner1, zAxis);
        const c2x = v3Dot(corner2, xAxis), c2y = v3Dot(corner2, yAxis), c2z = v3Dot(corner2, zAxis);

        const toWorld = (lx: number, ly: number, lz: number) => ({
            x: xAxis.x * lx + yAxis.x * ly + zAxis.x * lz,
            y: xAxis.y * lx + yAxis.y * ly + zAxis.y * lz,
            z: xAxis.z * lx + yAxis.z * ly + zAxis.z * lz,
        });

        return {
            p1: v3Clone(corner1),
            p2: toWorld(c1x, c2y, c2z),
            p3: v3Clone(corner2),
            p4: toWorld(c2x, c1y, c1z),
        };
    }

    protected orthogonal(): FourCorners {
        const { corner1, p2, normal } = this;
        if (v3Manhattan(corner1, p2) < 10e-5) throw new NoOpError();
        return DiagonalRectangleFactory.orthogonal(corner1, p2, normal, this.constructionPlane?.x);
    }

    private get normal(): Vec3Like {
        return v3ApplyQuat(V3_Z, this.orientation);
    }

    abstract get corner1(): Vec3Like;
}

export class CornerRectangleFactory extends DiagonalRectangleFactory {
    get corner1() { return this.p1 }
}

export class CenterRectangleFactory extends DiagonalRectangleFactory {
    static corner1(p1: Vec3Like, p2: Vec3Like): Vec3Like {
        const AB = v3Sub(p2, p1);
        return v3Sub(p1, AB);
    }

    get corner1() {
        return CenterRectangleFactory.corner1(this.p1, this.p2);
    }
}

export interface EditRectangleParams {
    width: number;
    length: number;
}

export class EditCornerRectangleFactory extends CornerRectangleFactory implements EditRectangleParams {
    private _width?: number;
    get width() {
        if (this._width !== undefined) return this._width;
        const { p1, p2 } = super.orthogonal();
        return v3Dist(p2, p1);
    }
    set width(width: number) { this._width = width }

    private _length!: number;
    get length() {
        if (this._length !== undefined) return this._length;
        const { p1, p4 } = super.orthogonal();
        return v3Dist(p4, p1);
    }
    set length(length: number) { this._length = length }

    private _rectangle!: visual.SpaceInstance<visual.Curve3D>;
    set rectangle(rectangle: visual.SpaceInstance<visual.Curve3D>) {
        this._rectangle = rectangle;
    }

    protected orthogonal(): FourCorners {
        const { width, length: height } = this;
        if (width === 0 || height === 0) throw new ValidationError("Width and height must be > 0");

        const { p1, p2, p4 } = super.orthogonal();
        const u = v3Scale(v3Norm(v3Sub(p2, p1)), width);
        const v = v3Scale(v3Norm(v3Sub(p4, p1)), height);
        return {
            p1,
            p2: v3Add(p1, u),
            p3: v3Add(p1, v3Add(u, v)),
            p4: v3Add(p1, v),
        };
    }

    get originalItem() {
        return this._rectangle;
    }
}

export class EditCenterRectangleFactory extends CenterRectangleFactory implements EditRectangleParams {
    private _width?: number;
    get width() {
        if (this._width !== undefined) return this._width;
        const { p1, p2 } = super.orthogonal();
        return v3Dist(p2, p1);
    }
    set width(width: number) { this._width = width }

    private _height!: number;
    get length() {
        if (this._height !== undefined) return this._height;
        const { p1, p4 } = super.orthogonal();
        return v3Dist(p4, p1);
    }
    set length(length: number) { this._height = length }

    private _rectangle!: visual.SpaceInstance<visual.Curve3D>;
    set rectangle(rectangle: visual.SpaceInstance<visual.Curve3D>) {
        this._rectangle = rectangle;
    }

    protected orthogonal(): FourCorners {
        const { width, length, p1: center } = this;
        const { p1, p2, p4 } = super.orthogonal();

        const halfU = v3Scale(v3Norm(v3Sub(p2, p1)), width / 2);
        const halfV = v3Scale(v3Norm(v3Sub(p4, p1)), length / 2);
        const c1 = v3Sub(v3Sub(center, halfU), halfV);
        const c3 = v3Add(v3Add(center, halfU), halfV);
        const c2 = v3Add(c1, v3Scale(halfU, 2));
        const c4 = v3Add(c1, v3Scale(halfV, 2));

        return { p1: c1, p2: c2, p3: c3, p4: c4 };
    }

    get originalItem() {
        return this._rectangle;
    }
}

export class EditThreePointRectangleFactory extends ThreePointRectangleFactory implements EditRectangleParams {
    private _width?: number;
    get width() {
        if (this._width !== undefined) return this._width;
        const { p1, p2 } = super.orthogonal();
        return v3Dist(p2, p1);
    }
    set width(width: number) { this._width = width }

    private _length!: number;
    get length() {
        if (this._length !== undefined) return this._length;
        const { p1, p4 } = super.orthogonal();
        return v3Dist(p4, p1);
    }
    set length(length: number) { this._length = length }

    private _rectangle!: visual.SpaceInstance<visual.Curve3D>;
    set rectangle(rectangle: visual.SpaceInstance<visual.Curve3D>) {
        this._rectangle = rectangle;
    }

    protected orthogonal(): FourCorners {
        const { width, length } = this;
        const { p1, p2, p4 } = super.orthogonal();
        const u = v3Scale(v3Norm(v3Sub(p2, p1)), width);
        const v = v3Scale(v3Norm(v3Sub(p4, p1)), length);
        return {
            p1,
            p2: v3Add(p1, u),
            p3: v3Add(p1, v3Add(u, v)),
            p4: v3Add(p1, v),
        };
    }

    get originalItem() {
        return this._rectangle;
    }
}