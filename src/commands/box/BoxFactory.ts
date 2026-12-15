import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type QuatLike, type Vec3Like } from '../../kernel/types';
import {
    makeBasisMat4,
    type Mat4Like,
    v3,
    v3AddScaled,
    v3ApplyQuat,
    v3Clone,
    v3Cross,
    v3Dist,
    v3Dot,
    v3Norm,
    v3Sub,
    V3_X,
    V3_Y,
    V3_Z,
} from '../../kernel/math';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanFactory } from "../boolean/PossiblyBooleanFactory";
import { CenterRectangleFactory, DiagonalRectangleFactory, ThreePointRectangleFactory } from "../rect/RectangleFactory";

type FourCorners = { p1: Vec3Like, p2: Vec3Like, p3: Vec3Like, p4: Vec3Like };

interface BoxParams {
    p1: Vec3Like;
    p2: Vec3Like;
    p3: Vec3Like;
}

export interface EditBoxParams {
    width: number;
    length: number;
    height: number;
}

async function createBoxHandleFromCorners(corners: FourCorners): Promise<HandleRef> {
    const kernel = getKernel();
    const queue = getKernelQueue();
    return queue.enqueue(() => {
        const res = kernel.primitives.createBoxFromCorners({
            p1: toVec3(corners.p1),
            p2: toVec3(corners.p2),
            p3: toVec3(corners.p3),
            p4: toVec3(corners.p4),
        });
        if (!res.ok) throw new ValidationError(res.error.message);
        return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
    }, { channelId: 'preview:primitive' });
}

abstract class BoxFactory extends GeometryFactory implements BoxParams, EditBoxParams {
    abstract p1: Vec3Like;
    abstract p2: Vec3Like;
    abstract p3: Vec3Like;

    async calculate(): Promise<HandleRef> {
        const corners = this.orthogonal();
        return createBoxHandleFromCorners(corners);
    }

    static heightNormal(p1: Vec3Like, p2: Vec3Like, p3: Vec3Like): Vec3Like {
        const AB = v3Sub(p2, p1);
        const BC = v3Sub(p3, p2);
        return v3Norm(v3Cross(AB, BC));
    }

    protected abstract orthogonal(width?: number, length?: number, height?: number): FourCorners;

    abstract width: number;
    abstract length: number;
    abstract height: number;

    abstract get heightNormal(): Vec3Like;
}

export class ThreePointBoxFactory extends BoxFactory {
    p1!: Vec3Like;
    p2!: Vec3Like;
    p3!: Vec3Like;
    p4!: Vec3Like;

    width!: number;
    length!: number;
    height!: number;

    static reorientHeight(_p1: Vec3Like, _p2: Vec3Like, _p3: Vec3Like, upper: Vec3Like, _width?: number, _length?: number, _height?: number) {
        const p1 = v3Clone(_p1);
        let p2 = v3Clone(_p2);
        let p3 = v3Clone(_p3);

        if (_width !== undefined) {
            p2 = v3AddScaled(p1, v3Norm(v3Sub(p2, p1)), _width);
        }
        if (_length !== undefined) {
            p3 = v3AddScaled(p2, v3Norm(v3Sub(p3, _p2)), _length);
        }

        const heightNormal = this.heightNormal(p1, p2, p3);
        let h = v3Dot(v3Sub(upper, p3), heightNormal);
        if (_height !== undefined) h = Math.sign(h) * _height;

        if (Math.abs(h) < 10e-5) throw new ValidationError("invalid height");

        const p4 = v3AddScaled(p3, heightNormal, h);
        return { p1, p2, p3, p4, h };
    }

    protected orthogonal(width?: number, length?: number, height?: number) {
        const { p1, p2, p3 } = ThreePointRectangleFactory.orthogonal(this.p1, this.p2, this.p3);
        return ThreePointBoxFactory.reorientHeight(p1, p2, p3, this.p4, width, length, height);
    }

    get heightNormal(): Vec3Like {
        return ThreePointBoxFactory.heightNormal(this.p1, this.p2, this.p3);
    }
}

interface DiagonalBoxParams extends BoxParams {
    orientation: QuatLike;
    get heightNormal(): Vec3Like;
}

abstract class DiagonalBoxFactory extends BoxFactory implements DiagonalBoxParams {
    protected orthogonal(width?: number, length?: number, height?: number): FourCorners {
        const { corner1, p2: corner2, p3: upper, normal } = this;
        const { p1, p2, p3 } = DiagonalRectangleFactory.orthogonal(corner1, corner2, normal);

        return ThreePointBoxFactory.reorientHeight(p1, p2, p3, upper, width, length, height);
    }

    abstract get corner1(): Vec3Like;

    get heightNormal(): Vec3Like {
        const { corner1, p2: corner2, normal } = this;
        const { p1, p2, p3 } = DiagonalRectangleFactory.orthogonal(corner1, corner2, normal);

        return BoxFactory.heightNormal(p1, p2, p3);
    }

    basis: Mat4Like = makeBasisMat4(V3_X, V3_Y, V3_Z);

    set orientation(orientation: QuatLike) {
        this._normal = v3ApplyQuat(V3_Z, orientation);
    }

    private _normal: Vec3Like = v3(0, 0, 1);
    get normal(): Vec3Like { return this._normal }
}

export class CornerBoxFactory extends DiagonalBoxFactory {
    private _width?: number;
    private __width!: number;
    get width() { return this._width ?? this.__width }
    set width(width: number) { this._width = width }

    private _length?: number;
    private __length!: number;
    get length() { return this._length ?? this.__length }
    set length(length: number) { this._length = length }

    private _height?: number;
    private __height!: number;
    get height() { return this._height ?? this.__height }
    set height(height: number) { this._height = height }

    p1!: Vec3Like;
    p2!: Vec3Like;

    private _p3!: Vec3Like;
    get p3() { return this._p3 }
    set p3(_p3: Vec3Like) {
        this._p3 = _p3;
        const { corner1, p2: corner2, normal } = this;
        const { p1, p2, p3 } = DiagonalRectangleFactory.orthogonal(corner1, corner2, normal);
        this.__width = v3Dist(p2, p1);
        this.__length = v3Dist(p3, p2);
        const AB = v3Norm(v3Sub(p2, p1));
        const BC = v3Norm(v3Sub(p3, p2));
        const { h } = ThreePointBoxFactory.reorientHeight(p1, p2, p3, _p3);
        this.__height = Math.abs(h);
        this.basis = makeBasisMat4(AB, BC, normal);
    }

    async calculate(): Promise<HandleRef> {
        const { _width, _length, _height } = this;
        const corners = this.orthogonal(_width, _length, _height);
        return createBoxHandleFromCorners(corners);
    }

    get corner1() { return this.p1 }
}

export class CenterBoxFactory extends DiagonalBoxFactory {
    private _width!: number;
    get width() { return this._width }
    private _length!: number;
    get length() { return this._length }
    private _height!: number;
    get height() { return this._height }

    p1!: Vec3Like;
    p2!: Vec3Like;
    p3!: Vec3Like;

    get corner1() {
        return CenterRectangleFactory.corner1(this.p1, this.p2);
    }
}

abstract class PossiblyBooleanBoxFactory<B extends BoxFactory> extends PossiblyBooleanFactory<B> implements BoxParams, EditBoxParams {
    protected bool = new MultiBooleanFactory(this.db, this.materials, this.signals);
    protected abstract fantom: B;

    get p1() { return this.fantom.p1 }
    get p2() { return this.fantom.p2 }
    get p3() { return this.fantom.p3 }

    set p1(p1: Vec3Like) { this.fantom.p1 = p1 }
    set p2(p2: Vec3Like) { this.fantom.p2 = p2 }
    set p3(p3: Vec3Like) { this.fantom.p3 = p3 }

    get width() { return this.fantom.width }
    get height() { return this.fantom.height }
    get length() { return this.fantom.length }

    set width(width: number) { this.fantom.width = width }
    set height(height: number) { this.fantom.height = height }
    set length(length: number) { this.fantom.length = length }
}

export class PossiblyBooleanThreePointBoxFactory extends PossiblyBooleanBoxFactory<ThreePointBoxFactory> {
    protected fantom = new ThreePointBoxFactory(this.db, this.materials, this.signals);

    get p4() { return this.fantom.p4 }
    set p4(p4: Vec3Like) { this.fantom.p4 = p4 }
}

abstract class PossiblyBooleanDiagonalBoxFactory extends PossiblyBooleanBoxFactory<DiagonalBoxFactory> implements DiagonalBoxParams {
    get basis() { return this.fantom.basis }
    get heightNormal() { return this.fantom.heightNormal }

    set orientation(orientation: QuatLike) { this.fantom.orientation = orientation }
}

export class PossiblyBooleanCenterBoxFactory extends PossiblyBooleanDiagonalBoxFactory implements DiagonalBoxParams {
    protected fantom = new CenterBoxFactory(this.db, this.materials, this.signals);
}

export class PossiblyBooleanCornerBoxFactory extends PossiblyBooleanDiagonalBoxFactory implements DiagonalBoxParams {
    protected fantom = new CornerBoxFactory(this.db, this.materials, this.signals);
}