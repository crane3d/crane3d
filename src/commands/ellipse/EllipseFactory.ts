import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type Vec3Like } from '../../kernel/types';
import { v3Mid } from '../../kernel/math';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';

async function createEllipseFromPoints(center: Vec3Like, p2: Vec3Like, p3: Vec3Like): Promise<HandleRef> {
    const kernel = getKernel();
    return getKernelQueue().enqueue(() => {
        const res = kernel.curves.createEllipseFromPoints({
            center: toVec3(center),
            majorPoint: toVec3(p2),
            minorPoint: toVec3(p3),
        });
        if (!res.ok) throw new ValidationError(res.error.message);
        return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
    });
}

export class CenterEllipseFactory extends GeometryFactory {
    center!: Vec3Like;
    p2!: Vec3Like;
    p3!: Vec3Like;

    async calculate() {
        const { center, p2, p3 } = this;
        return createEllipseFromPoints(center, p2, p3);
    }
}

export class ThreePointEllipseFactory extends GeometryFactory {
    p1!: Vec3Like;
    p3!: Vec3Like;
    private _p2!: Vec3Like;
    private center!: Vec3Like;

    get p2() { return this._p2 }
    set p2(point: Vec3Like) {
        this._p2 = point;
        this.center = v3Mid(this.p1, point);
    }

    async calculate() {
        const { center, p2, p3 } = this;
        return createEllipseFromPoints(center, p2, p3);
    }
}
