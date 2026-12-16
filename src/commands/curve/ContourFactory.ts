import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';

export default class ContourFactory extends GeometryFactory {
    readonly curves = new Array<visual.SpaceInstance<visual.Curve3D>>();

    async calculate() {
        const { curves } = this;
        if (curves.length === 0) throw new Error("not enough curves");

        const handles: HandleRef[] = [];
        for (const curve of curves) {
            const h = this.db.lookupHandle?.(curve);
            if (!h) throw new Error("invalid precondition: curve missing SMLib HandleRef");
            handles.push(h);
        }

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            if (handles.length === 1) {
                const cloned = kernel.lifecycle.cloneHandle(handles[0].raw);
                if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
                return new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
            }
            const res = kernel.curves.joinCurves({
                handles: handles.map(h => h.raw),
                tolerance: 1e-3,
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
        });
    }
}