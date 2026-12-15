import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import type { Vec3Like } from '../../kernel/types';
import { GeometryFactory, PhantomInfo, ValidationError } from '../../command/GeometryFactory';

async function createLineHandle(p1: Vec3Like, p2: Vec3Like): Promise<HandleRef> {
    const kernel = getKernel();
    return getKernelQueue().enqueue(() => {
        const res = kernel.curves.createLine({
            start: [p1.x, p1.y, p1.z],
            end: [p2.x, p2.y, p2.z],
        });
        if (!res.ok) throw new ValidationError(res.error.message);
        return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
    });
}

export default class LineFactory extends GeometryFactory {
    p1!: Vec3Like;
    p2!: Vec3Like;

    async calculate() {
        const { p1, p2 } = this;
        return createLineHandle(p1, p2);
    }
}

export class PhantomLineFactory extends GeometryFactory {
    p1!: Vec3Like;
    p2!: Vec3Like;

    async calculate() {
        return [];
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        const { p1, p2 } = this;
        const phantom = await createLineHandle(p1, p2);
        const material = { line: this.materials.lineDashed() };
        return [
            { phantom: phantom as unknown as any, material }
        ];
    }
}