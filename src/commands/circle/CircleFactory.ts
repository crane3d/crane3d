import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import * as visual from "../../visual_model/VisualModel";

export enum Mode { Horizontal, Vertical }

export interface EditCircleParams {
    radius: number;
}

const Z = new THREE.Vector3(0, 0, 1);
Object.freeze(Z);

function computeCircumcircle(p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3): { center: THREE.Vector3; normal: THREE.Vector3; radius: number } {
    const a = new THREE.Vector3().subVectors(p2, p1);
    const b = new THREE.Vector3().subVectors(p3, p1);
    const axb = new THREE.Vector3().crossVectors(a, b);
    const axbLenSq = axb.lengthSq();
    if (axbLenSq < 1e-12) throw new ValidationError("Three points are collinear");

    const term1 = new THREE.Vector3().crossVectors(axb, a).multiplyScalar(b.lengthSq());
    const term2 = new THREE.Vector3().crossVectors(b, axb).multiplyScalar(a.lengthSq());
    const offset = term1.add(term2).divideScalar(2 * axbLenSq);
    const center = new THREE.Vector3().copy(p1).add(offset);
    const normal = axb.normalize();
    const radius = center.distanceTo(p1);
    return { center, normal, radius };
}

export class CenterCircleFactory extends GeometryFactory {
    center!: THREE.Vector3;
    point!: THREE.Vector3;
    orientation = new THREE.Quaternion();
    mode = Mode.Horizontal;

    get radius() { return this.point?.distanceTo(this.center) ?? 0 }
    set radius(r: number) { this.point = this.center.clone().add(new THREE.Vector3(r, 0, 0)) }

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
                center: [center.x, center.y, center.z],
                normal: [z.x, z.y, z.z],
                radius,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    private readonly _normal = new THREE.Vector3();
    private get normal() {
        return this._normal.copy(Z).applyQuaternion(this.orientation);
    }

    private static localY = new THREE.Vector3();
    private static localZ = new THREE.Vector3();
    static orientHorizontalOrVertical(p1: THREE.Vector3, p2: THREE.Vector3, n: THREE.Vector3, mode: Mode) {
        const { localY, localZ } = this;

        localY.copy(p1).sub(p2).normalize();
        localZ.copy(n).cross(localY);

        if (mode === Mode.Vertical) {
            return [n, localY, localZ];
        } else {
            return [localY, localZ, n];
        }
    }
}

export class TwoPointCircleFactory extends CenterCircleFactory {
    p1!: THREE.Vector3;
    private radial = new THREE.Vector3();

    set p2(point: THREE.Vector3) {
        const { p1, radial } = this;
        this.point = point;
        radial.copy(point).sub(p1).multiplyScalar(0.5);
        this.center = new THREE.Vector3().copy(p1).add(radial);
    }
}

export class ThreePointCircleFactory extends GeometryFactory {
    p1!: THREE.Vector3;
    p2!: THREE.Vector3;
    p3!: THREE.Vector3;

    async calculate() {
        const { p1, p2, p3 } = this;
        const { center, normal, radius } = computeCircumcircle(p1, p2, p3);
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createCircle({
                center: [center.x, center.y, center.z],
                normal: [normal.x, normal.y, normal.z],
                radius,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    get center() {
        return computeCircumcircle(this.p1, this.p2, this.p3).center;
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

    private _axis = new THREE.Vector3(0, 0, 1);
    get axis() { return this._axis }

    private _center = new THREE.Vector3();
    get center() { return this._center }

    private _circle!: visual.SpaceInstance<visual.Curve3D>;
    set circle(circle: visual.SpaceInstance<visual.Curve3D>) {
        this._circle = circle;
        const bbox = new THREE.Box3().setFromObject(circle);
        bbox.getCenter(this._center);
        const size = new THREE.Vector3();
        bbox.getSize(size);
        this._radius = Math.max(size.x, size.y, size.z) * 0.5;
        if (size.z <= size.x && size.z <= size.y) this._axis.set(0, 0, 1);
        else if (size.y <= size.x && size.y <= size.z) this._axis.set(0, 1, 0);
        else this._axis.set(1, 0, 0);
    }

    async calculate() {
        const { center, axis, radius } = this;
        if (radius <= 0) throw new ValidationError("Circle radius must be > 0");
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createCircle({
                center: [center.x, center.y, center.z],
                normal: [axis.x, axis.y, axis.z],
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