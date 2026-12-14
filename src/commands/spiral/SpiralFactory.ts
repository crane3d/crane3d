import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory } from '../../command/GeometryFactory';
import { unit } from "../../util/Conversion";
import type * as c3d from '../../kernel/kernel';

export interface SpiralParams {
    p1: THREE.Vector3;
    p2: THREE.Vector3;
    p3: THREE.Vector3;
    radius: number;
    step: number;
    angle: number;
    degrees: number;
}

export class SpiralFactory extends GeometryFactory implements SpiralParams {
    p1!: THREE.Vector3;
    p2!: THREE.Vector3;
    p3 = new THREE.Vector3();
    radius!: number;
    step = 4;

    angle = 0;
    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    async calculate() {
        const { p1, p2, p3, radius, step, angle } = this;
        const axisVec = p2.clone().sub(p1);
        const height = axisVec.length();
        const axisDir = axisVec.lengthSq() > 1e-12 ? axisVec.clone().normalize() : new THREE.Vector3(0, 0, 1);

        const r0 = Math.max(1e-4, Math.abs(radius));
        const radialVec = p3.clone().sub(p1);
        radialVec.addScaledVector(axisDir, -radialVec.dot(axisDir));
        if (radialVec.lengthSq() < 1e-12) {
            const ref = Math.abs(axisDir.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
            radialVec.crossVectors(ref, axisDir).normalize();
        } else {
            radialVec.normalize();
        }
        const startPt = p1.clone().addScaledVector(radialVec, r0);
        const radiusEnd = angle !== 0 ? Math.max(1e-4, r0 + height * Math.tan(angle)) : r0;
        const turns = step > 0 ? step : 1;

        const kernel = getKernel();
        const ref = await getKernelQueue().enqueue(() => {
            const res = kernel.curves.createSpiral({
                origin: [p1.x, p1.y, p1.z],
                axis: [axisDir.x, axisDir.y, axisDir.z],
                startPoint: [startPt.x, startPt.y, startPt.z],
                turns,
                height,
                radiusEnd,
            });
            if (!res.ok) throw new Error(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return ref as unknown as c3d.SpaceInstance;
    }
}
