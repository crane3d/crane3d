import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanFactory } from "../boolean/PossiblyBooleanFactory";

export interface EditCylinderParams {
    radius: number;
    height: number;
}

interface CylinderFactoryLike extends GeometryFactory {
    p0: THREE.Vector3;
    p1: THREE.Vector3;
    p2: THREE.Vector3;
}

export default class CylinderFactory extends GeometryFactory implements CylinderFactoryLike {
    p0!: THREE.Vector3;
    p1!: THREE.Vector3;
    p2!: THREE.Vector3;

    private readonly Z = new THREE.Vector3();
    private readonly _radius = new THREE.Vector3();

    async calculate(): Promise<HandleRef> {
        const { p0: base, Z, _radius } = this;

        Z.copy(this.p2).sub(this.p0);
        const height = Z.length();
        const radius = _radius.copy(this.p1).sub(this.p0).length();

        if (height < 1e-6 || radius < 1e-6) {
            throw new ValidationError("invalid cylinder dimensions");
        }

        const axis = Z.clone().divideScalar(height);
        const kernel = getKernel();
        const queue = getKernelQueue();

        return queue.enqueue(() => {
            const res = kernel.primitives.createCylinder({
                origin: [base.x, base.y, base.z],
                axis: [axis.x, axis.y, axis.z],
                radius,
                height,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        }, { channelId: 'preview:primitive' });
    }
}

export class EditableCylinderFactory extends GeometryFactory implements CylinderFactoryLike, EditCylinderParams {
    private readonly cylinder = new CylinderFactory(this.db, this.materials, this.signals);

    get height() {
        const { p0, _height } = this;
        return _height.distanceTo(p0);
    }
    private readonly _height = new THREE.Vector3();
    set height(h: number) {
        const { _height, axis, p0 } = this;
        _height.copy(axis).multiplyScalar(h).add(p0);
    }

    get radius() {
        const { p0, _radius } = this;
        return _radius.distanceTo(p0);
    }
    private readonly _radius = new THREE.Vector3();
    set radius(r: number) {
        const { _radius, radialAxis, p0 } = this;
        _radius.copy(radialAxis).multiplyScalar(r).add(p0);
    }

    readonly axis = new THREE.Vector3();
    private radialAxis = new THREE.Vector3();

    private _p0!: THREE.Vector3;
    get p0() { return this._p0 }
    set p0(p0: THREE.Vector3) { this._p0 = p0 }

    private _p1!: THREE.Vector3;
    get p1() { return this._p1 }
    set p1(p1: THREE.Vector3) {
        this._p1 = p1;
        this._radius.copy(p1);
        this.radialAxis.copy(p1).sub(this.p0).normalize();
    }

    private _p2!: THREE.Vector3;
    get p2() { return this._p2 }
    set p2(p2: THREE.Vector3) {
        this._p2 = p2;
        this._height.copy(p2);
        this.axis.copy(p2).sub(this.p0).normalize();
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

    set p0(base: THREE.Vector3) { this.fantom.p0 = base }
    set p1(radius: THREE.Vector3) { this.fantom.p1 = radius }
    set p2(height: THREE.Vector3) { this.fantom.p2 = height }

    get axis() { return this.fantom.axis }

    get radius() { return this.fantom.radius }
    get height() { return this.fantom.height }

    set radius(radius: number) { this.fantom.radius = radius }
    set height(height: number) { this.fantom.height = height }
}
