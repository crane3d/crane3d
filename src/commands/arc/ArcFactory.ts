import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type QuatLike, type Vec3Like } from '../../kernel/types';
import { atan2Rad, quatIdentity, v3ApplyQuat, v3Cross, v3Dot, v3Len, v3Norm, v3Sub, V3_Z } from '../../kernel/math';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';

export class CenterPointArcFactory extends GeometryFactory {
    center!: Vec3Like;
    p2!: Vec3Like;
    p3!: Vec3Like;
    orientation: QuatLike = quatIdentity();

    private lastQuadrant = 0;
    private sense = false;

    async calculate() {
        const { center, p2, p3, orientation } = this;
        const normal = v3Norm(v3ApplyQuat(V3_Z, orientation));

        const Cp2 = v3Sub(p2, center);
        const Cp3 = v3Sub(p3, center);

        const dot = v3Dot(Cp2, Cp3);
        const cross = v3Cross(Cp2, Cp3);

        let quadrant: number;
        const crossDotN = v3Dot(cross, normal);
        if (dot > 0) {
            if (crossDotN > 0) quadrant = 3;
            else quadrant = 0;
        } else {
            if (crossDotN > 0) quadrant = 2;
            else quadrant = 1;
        }

        const diff = quadrant - this.lastQuadrant;
        if (diff === -3 || diff === 3) {
            this.sense = crossDotN > 0;
        }
        this.lastQuadrant = quadrant;

        const r2 = v3Len(Cp2);
        const r3 = v3Len(Cp3);
        if (r2 < 1e-6 || r3 < 1e-6) throw new ValidationError("Arc radius is too small");

        let angle = atan2Rad(crossDotN, dot);
        if (this.sense) {
            if (angle <= 0) angle += 2 * Math.PI;
        } else {
            if (angle >= 0) angle -= 2 * Math.PI;
        }

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createArc({
                center: toVec3(center),
                normal: toVec3(normal),
                start: toVec3(p2),
                angleRad: angle,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }
}

export class ThreePointArcFactory extends GeometryFactory {
    p1!: Vec3Like;
    p2!: Vec3Like;
    p3!: Vec3Like;

    async calculate() {
        const { p1, p2, p3 } = this;
        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createArc3Pt({
                p1: toVec3(p1),
                p2: toVec3(p2),
                p3: toVec3(p3),
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }
}
