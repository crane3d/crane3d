import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type Vec3Like } from '../../kernel/types';
import { v3, v3AddScaled, v3Clone, v3Dist, v3Norm, v3Sub } from '../../kernel/math';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanFactory } from "../boolean/PossiblyBooleanFactory";

export interface EditCylinderParams {
    radius: number;
    height: number;
}

interface CylinderFactoryLike extends GeometryFactory {
    p0: Vec3Like;
    p1: Vec3Like;
    p2: Vec3Like;
}

export default class CylinderFactory extends GeometryFactory implements CylinderFactoryLike {
    p0!: Vec3Like;
    p1!: Vec3Like;
    p2!: Vec3Like;

    async calculate(): Promise<HandleRef> {
        if (v3Dist(this.p0, this.p1) < 1e-4 || v3Dist(this.p0, this.p2) < 1e-4) {
            throw new ValidationError("Cylinder radius and height must be > 1e-4");
        }
        const kernel = getKernel();
        const queue = getKernelQueue();

        return queue.enqueue(() => {
            const res = kernel.primitives.createCylinderFromPoints({
                baseCenter: toVec3(this.p0),
                radiusPoint: toVec3(this.p1),
                heightPoint: toVec3(this.p2),
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        }, { channelId: 'preview:primitive' });
    }
}

export class EditableCylinderFactory extends GeometryFactory implements CylinderFactoryLike, EditCylinderParams {
    private readonly cylinder = new CylinderFactory(this.db, this.materials, this.signals);

    get height() {
        return v3Dist(this._height, this.p0);
    }
    private _height: Vec3Like = v3();
    set height(h: number) {
        this._height = v3AddScaled(this.p0, this.axis, h);
    }

    get radius() {
        return v3Dist(this._radius, this.p0);
    }
    private _radius: Vec3Like = v3();
    set radius(r: number) {
        this._radius = v3AddScaled(this.p0, this.radialAxis, r);
    }

    axis: Vec3Like = v3(0, 0, 1);
    private radialAxis: Vec3Like = v3(1, 0, 0);

    private _p0!: Vec3Like;
    get p0() { return this._p0 }
    set p0(p0: Vec3Like) { this._p0 = p0 }

    private _p1!: Vec3Like;
    get p1() { return this._p1 }
    set p1(p1: Vec3Like) {
        this._p1 = p1;
        this._radius = v3Clone(p1);
        this.radialAxis = v3Norm(v3Sub(p1, this.p0));
    }

    private _p2!: Vec3Like;
    get p2() { return this._p2 }
    set p2(p2: Vec3Like) {
        this._p2 = p2;
        this._height = v3Clone(p2);
        this.axis = v3Norm(v3Sub(p2, this.p0));
    }

    async calculate() {
        const { cylinder, p0, _radius, _height } = this;
        cylinder.p0 = p0;
        cylinder.p1 = _radius;
        cylinder.p2 = _height;
        return cylinder.calculate();
    }
}

export class PossiblyBooleanCylinderFactory extends PossiblyBooleanFactory<CylinderFactoryLike> implements EditCylinderParams {
    protected bool = new MultiBooleanFactory(this.db, this.materials, this.signals);
    protected fantom = new EditableCylinderFactory(this.db, this.materials, this.signals);

    get p0() { return this.fantom.p0 }
    get p1() { return this.fantom.p1 }
    get p2() { return this.fantom.p2 }

    set p0(base: Vec3Like) { this.fantom.p0 = base }
    set p1(radius: Vec3Like) { this.fantom.p1 = radius }
    set p2(height: Vec3Like) { this.fantom.p2 = height }

    get axis() { return this.fantom.axis }

    get radius() { return this.fantom.radius }
    get height() { return this.fantom.height }

    set radius(radius: number) { this.fantom.radius = radius }
    set height(height: number) { this.fantom.height = height }
}
