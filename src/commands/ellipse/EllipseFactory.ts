import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';

async function createEllipseFromPoints(center: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3): Promise<HandleRef> {
    const majorVec = new THREE.Vector3().subVectors(p2, center);
    const majorRadius = majorVec.length();
    if (majorRadius < 1e-6) throw new ValidationError("Ellipse major radius is too small");

    const majorAxis = majorVec.clone().divideScalar(majorRadius);
    const p3Vec = new THREE.Vector3().subVectors(p3, center);
    const normal = new THREE.Vector3().crossVectors(majorAxis, p3Vec);
    if (normal.lengthSq() < 1e-12) {
        normal.set(0, 0, 1);
        if (Math.abs(majorAxis.dot(normal)) > 0.99) normal.set(0, 1, 0);
    } else {
        normal.normalize();
    }
    const minorAxis = new THREE.Vector3().crossVectors(normal, majorAxis).normalize();
    const minorRadius = Math.abs(p3Vec.dot(minorAxis));
    if (minorRadius < 1e-6) throw new ValidationError("Ellipse minor radius is too small");

    const kernel = getKernel();
    return getKernelQueue().enqueue(() => {
        const res = kernel.curves.createEllipse({
            center: [center.x, center.y, center.z],
            normal: [normal.x, normal.y, normal.z],
            majorAxis: [majorAxis.x, majorAxis.y, majorAxis.z],
            majorRadius,
            minorRadius,
        });
        if (!res.ok) throw new ValidationError(res.error.message);
        return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
    });
}

export class CenterEllipseFactory extends GeometryFactory {
    center!: THREE.Vector3;
    p2!: THREE.Vector3;
    p3!: THREE.Vector3;

    async calculate() {
        const { center, p2, p3 } = this;
        return createEllipseFromPoints(center, p2, p3);
    }
}

export class ThreePointEllipseFactory extends GeometryFactory {
    p1!: THREE.Vector3;
    p3!: THREE.Vector3;
    private radial = new THREE.Vector3();
    private _p2!: THREE.Vector3;
    private center!: THREE.Vector3;

    get p2() { return this._p2 }
    set p2(point: THREE.Vector3) {
        const { p1, radial } = this;
        this._p2 = point;
        radial.copy(point).sub(p1).multiplyScalar(0.5);
        this.center = new THREE.Vector3().copy(p1).add(radial);
    }

    async calculate() {
        const { center, p2, p3 } = this;
        return createEllipseFromPoints(center, p2, p3);
    }
}
