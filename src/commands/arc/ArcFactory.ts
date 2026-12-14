import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';

const Z = new THREE.Vector3(0, 0, 1);

export class CenterPointArcFactory extends GeometryFactory {
    center!: THREE.Vector3;
    p2!: THREE.Vector3;
    p3!: THREE.Vector3;
    orientation = new THREE.Quaternion();

    private readonly Cp2 = new THREE.Vector3();
    private readonly Cp3 = new THREE.Vector3();
    private readonly cross = new THREE.Vector3();
    private readonly normal = new THREE.Vector3();

    private lastQuadrant = 0;
    private sense = false;

    async calculate() {
        const { center, p2, p3, Cp2, Cp3, cross, normal, orientation } = this;
        normal.copy(Z).applyQuaternion(orientation).normalize();

        Cp2.copy(p2).sub(center);
        Cp3.copy(p3).sub(center);

        const dot = Cp2.dot(Cp3);
        cross.crossVectors(Cp2, Cp3);

        let quadrant;
        const crossDotN = cross.dot(normal);
        if (dot > 0) {
            if (crossDotN > 0) quadrant = 3;
            else quadrant = 0;
        } else {
            if (crossDotN > 0) quadrant = 2;
            else quadrant = 1;
        }

        const diff = quadrant - this.lastQuadrant;
        if (diff == -3 || diff == 3) {
            this.sense = crossDotN > 0;
        }
        this.lastQuadrant = quadrant;

        const r2 = Cp2.length();
        const r3 = Cp3.length();
        if (r2 < 1e-6 || r3 < 1e-6) throw new ValidationError("Arc radius is too small");

        let angle = Math.atan2(crossDotN, dot);
        if (this.sense) {
            if (angle <= 0) angle += 2 * Math.PI;
        } else {
            if (angle >= 0) angle -= 2 * Math.PI;
        }

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createArc({
                center: [center.x, center.y, center.z],
                normal: [normal.x, normal.y, normal.z],
                start: [p2.x, p2.y, p2.z],
                angleRad: angle,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }
}

export class ThreePointArcFactory extends GeometryFactory {
    p1!: THREE.Vector3;
    p2!: THREE.Vector3;
    p3!: THREE.Vector3;

    async calculate() {
        const { p1, p2, p3 } = this;
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createArc3Pt({
                p1: [p1.x, p1.y, p1.z],
                p2: [p2.x, p2.y, p2.z],
                p3: [p3.x, p3.y, p3.z],
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }
}
