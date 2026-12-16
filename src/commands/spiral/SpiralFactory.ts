import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type Vec3Like } from '../../kernel/types';
import { degToRad, radToDeg, v3, v3AddScaled, v3Cross, v3Dot, v3Len, v3LenSq, v3Norm, v3Sub } from '../../kernel/math';
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';
import type * as gk from '../../kernel/kernel';

export interface SpiralParams {
    p1: Vec3Like;
    p2: Vec3Like;
    p3: Vec3Like;
    radius: number;
    step: number;
    angle: number;
    degrees: number;
}

export class SpiralFactory extends GeometryFactory implements SpiralParams {
    p1!: Vec3Like;
    p2!: Vec3Like;
    p3: Vec3Like = v3();
    radius!: number;
    step = 4;

    angle = 0;
    get degrees() { return radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = degToRad(degrees);
    }

    async calculate() {
        const { p1, p2, p3, radius, step, angle } = this;
        const axisVec = v3Sub(p2, p1);
        const height = v3Len(axisVec);
        const axisDir = v3LenSq(axisVec) > 1e-12 ? v3Norm(axisVec) : v3(0, 0, 1);

        const r0 = Math.max(1e-4, Math.abs(radius));
        const rawRadial = v3Sub(p3, p1);
        let radialVec = v3AddScaled(rawRadial, axisDir, -v3Dot(rawRadial, axisDir));
        if (v3LenSq(radialVec) < 1e-12) {
            const ref = Math.abs(axisDir.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0);
            radialVec = v3Norm(v3Cross(ref, axisDir));
        } else {
            radialVec = v3Norm(radialVec);
        }
        const startPt = v3AddScaled(p1, radialVec, r0);
        const radiusEnd = angle !== 0 ? Math.max(1e-4, r0 + height * Math.tan(angle)) : r0;
        const turns = step > 0 ? step : 1;

        const kernel = getKernel();
        const ref = await getKernelQueue().enqueue(() => {
            const res = kernel.curves.createSpiral({
                origin: toVec3(p1),
                axis: toVec3(axisDir),
                startPoint: toVec3(startPt),
                turns,
                height,
                radiusEnd,
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return ref as unknown as gk.SpaceInstance;
    }
}
