import * as THREE from "three";
import { Vector3 } from "three";
import { getKernel, getKernelQueue, HandleRef, Mat4 } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanFactory } from "../boolean/PossiblyBooleanFactory";
import { CenterRectangleFactory, DiagonalRectangleFactory, ThreePointRectangleFactory } from "../rect/RectangleFactory";

type FourCorners = { p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, p4: THREE.Vector3 }

interface BoxParams {
    p1: THREE.Vector3;
    p2: THREE.Vector3;
    p3: THREE.Vector3;
}

export interface EditBoxParams {
    width: number;
    length: number;
    height: number;
}

const AXIS_ALIGN_EPS = 1e-6;

function isAxisAlignedUnit(v: THREE.Vector3): boolean {
    const ax = Math.abs(v.x);
    const ay = Math.abs(v.y);
    const az = Math.abs(v.z);
    const max = Math.max(ax, ay, az);
    const sum = ax + ay + az;
    return max > 1 - AXIS_ALIGN_EPS && sum - max < AXIS_ALIGN_EPS;
}

async function createBoxHandleFromCorners(corners: FourCorners): Promise<HandleRef> {
    const u = new THREE.Vector3().subVectors(corners.p2, corners.p1);
    const v = new THREE.Vector3().subVectors(corners.p3, corners.p2);
    const w = new THREE.Vector3().subVectors(corners.p4, corners.p3);

    const width = u.length();
    const length = v.length();
    const height = w.length();

    if (width < 1e-5 || length < 1e-5 || height < 1e-5) {
        throw new ValidationError("invalid box dimensions");
    }

    const center = new THREE.Vector3()
        .copy(corners.p1)
        .addScaledVector(u, 0.5)
        .addScaledVector(v, 0.5)
        .addScaledVector(w, 0.5);

    const ex = u.clone().divideScalar(width);
    const ey = v.clone().divideScalar(length);
    const ez = w.clone().divideScalar(height);

    const kernel = getKernel();
    const queue = getKernelQueue();

    return queue.enqueue(() => {
        if (isAxisAlignedUnit(ex) && isAxisAlignedUnit(ey) && isAxisAlignedUnit(ez)) {
            const dx = Math.abs(u.x) + Math.abs(v.x) + Math.abs(w.x);
            const dy = Math.abs(u.y) + Math.abs(v.y) + Math.abs(w.y);
            const dz = Math.abs(u.z) + Math.abs(v.z) + Math.abs(w.z);
            const res = kernel.primitives.createBox({
                center: [center.x, center.y, center.z],
                size: [dx, dy, dz],
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        }

        // Oriented box: build centered at origin and apply rigid transform
        const rawRes = kernel.primitives.createBox({
            center: [0, 0, 0],
            size: [width, length, height],
        });
        if (!rawRes.ok) throw new ValidationError(rawRes.error.message);

        const rightHandedZ = new THREE.Vector3().crossVectors(ex, ey);
        if (rightHandedZ.dot(ez) < 0) {
            ez.negate();
        }
        const matrix = new THREE.Matrix4().makeBasis(ex, ey, ez);
        matrix.setPosition(center);

        const xformRes = kernel.lifecycle.transformHandle(
            rawRes.value,
            matrix.elements as unknown as Mat4,
        );
        kernel.lifecycle.disposeHandle(rawRes.value);
        if (!xformRes.ok) throw new ValidationError(xformRes.error.message);
        return new HandleRef(xformRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
    }, { channelId: 'preview:primitive' });
}

abstract class BoxFactory extends GeometryFactory implements BoxParams, EditBoxParams {
    abstract p1: THREE.Vector3;
    abstract p2: THREE.Vector3;
    abstract p3: THREE.Vector3;

    async calculate(): Promise<HandleRef> {
        const corners = this.orthogonal();
        return createBoxHandleFromCorners(corners);
    }

    private static readonly AB = new THREE.Vector3();
    private static readonly BC = new THREE.Vector3();
    private static readonly _heightNormal = new THREE.Vector3();

    static heightNormal(p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3) {
        const { AB, BC, _heightNormal } = this;
        AB.copy(p2).sub(p1);
        BC.copy(p3).sub(p2);
        return _heightNormal.copy(AB).cross(BC).normalize();
    }

    protected abstract orthogonal(width?: number, length?: number, height?: number): FourCorners;

    abstract width: number;
    abstract length: number;
    abstract height: number;

    abstract get heightNormal(): THREE.Vector3;
}

export class ThreePointBoxFactory extends BoxFactory {
    p1!: THREE.Vector3;
    p2!: THREE.Vector3;
    p3!: THREE.Vector3;
    p4!: THREE.Vector3;

    width!: number;
    length!: number;
    height!: number;

    private static readonly height = new THREE.Vector3();
    private static readonly p1 = new THREE.Vector3();
    private static readonly p2 = new THREE.Vector3();
    private static readonly p3 = new THREE.Vector3();

    static reorientHeight(_p1: THREE.Vector3, _p2: THREE.Vector3, _p3: THREE.Vector3, upper: THREE.Vector3, _width?: number, _length?: number, _height?: number) {
        const { height } = this;
        const { p1, p2, p3 } = this;
        p1.copy(_p1); p2.copy(_p2); p3.copy(_p3);

        if (_width !== undefined) {
            p2.sub(p1).normalize().multiplyScalar(_width).add(p1);
        }
        if (_length !== undefined) {
            p3.sub(_p2).normalize().multiplyScalar(_length).add(p2);
        }

        const heightNormal = this.heightNormal(p1, p2, p3);
        let h = height.copy(upper).sub(p3).dot(heightNormal);
        if (_height !== undefined) h = Math.sign(h) * _height;

        if (Math.abs(h) < 10e-5) throw new ValidationError("invalid height");

        const p4 = heightNormal.multiplyScalar(h).add(p3);
        return { p1, p2, p3, p4, h };
    }

    protected orthogonal(width?: number, length?: number, height?: number) {
        const { p1, p2, p3 } = ThreePointRectangleFactory.orthogonal(this.p1, this.p2, this.p3);
        return ThreePointBoxFactory.reorientHeight(p1, p2, p3, this.p4, width, length, height);
    }

    get heightNormal(): THREE.Vector3 {
        return ThreePointBoxFactory.heightNormal(this.p1, this.p2, this.p3);
    }
}

interface DiagonalBoxParams extends BoxParams {
    orientation: THREE.Quaternion;
    get heightNormal(): THREE.Vector3;
}

abstract class DiagonalBoxFactory extends BoxFactory implements DiagonalBoxParams {
    protected orthogonal(width?: number, length?: number, height?: number): FourCorners {
        const { corner1, p2: corner2, p3: upper, normal } = this;
        const { p1, p2, p3 } = DiagonalRectangleFactory.orthogonal(corner1, corner2, normal);

        return ThreePointBoxFactory.reorientHeight(p1, p2, p3, upper, width, length, height);
    }

    abstract get corner1(): THREE.Vector3;

    get heightNormal() {
        const { corner1, p2: corner2, normal } = this;
        const { p1, p2, p3 } = DiagonalRectangleFactory.orthogonal(corner1, corner2, normal);

        return BoxFactory.heightNormal(p1, p2, p3);
    }

    readonly basis = new THREE.Matrix4();

    set orientation(orientation: THREE.Quaternion) {
        this._normal.copy(Z).applyQuaternion(orientation);
    }

    private readonly _normal = new THREE.Vector3();
    get normal() { return this._normal }
}

const Z = new THREE.Vector3(0, 0, 1);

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

    p1!: THREE.Vector3;
    p2!: THREE.Vector3;

    private _p3!: THREE.Vector3;
    get p3() { return this._p3 }
    set p3(_p3: THREE.Vector3) {
        this._p3 = _p3;
        const { corner1, p2: corner2, normal } = this;
        const { p1, p2, p3 } = DiagonalRectangleFactory.orthogonal(corner1, corner2, normal);
        this.__width = p2.distanceTo(p1);
        this.__length = p3.distanceTo(p2);
        const AB = p2.clone().sub(p1).normalize();
        const BC = p3.clone().sub(p2).normalize();
        const { h } = ThreePointBoxFactory.reorientHeight(p1, p2, p3, _p3);
        this.__height = Math.abs(h);
        this.basis.makeBasis(AB, BC, normal);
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

    p1!: Vector3;
    p2!: Vector3;
    p3!: Vector3;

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

    set p1(p1: THREE.Vector3) { this.fantom.p1 = p1 }
    set p2(p2: THREE.Vector3) { this.fantom.p2 = p2 }
    set p3(p3: THREE.Vector3) { this.fantom.p3 = p3 }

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
    set p4(p4: THREE.Vector3) { this.fantom.p4 = p4 }
}

abstract class PossiblyBooleanDiagonalBoxFactory extends PossiblyBooleanBoxFactory<DiagonalBoxFactory> implements DiagonalBoxParams {
    get basis() { return this.fantom.basis }
    get heightNormal() { return this.fantom.heightNormal }

    set orientation(orientation: THREE.Quaternion) { this.fantom.orientation = orientation }
}

export class PossiblyBooleanCenterBoxFactory extends PossiblyBooleanDiagonalBoxFactory implements DiagonalBoxParams {
    protected fantom = new CenterBoxFactory(this.db, this.materials, this.signals);
}

export class PossiblyBooleanCornerBoxFactory extends PossiblyBooleanDiagonalBoxFactory implements DiagonalBoxParams {
    protected fantom = new CornerBoxFactory(this.db, this.materials, this.signals);
}
