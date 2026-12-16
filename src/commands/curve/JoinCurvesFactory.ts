import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';

export default class JoinCurvesFactory extends GeometryFactory {
    private curves = new Array<visual.SpaceInstance<visual.Curve3D>>();
    private kernelHandles = new Array<HandleRef>();

    push(curve: visual.SpaceInstance<visual.Curve3D> | gk.SpaceInstance | HandleRef) {
        if (curve instanceof visual.SpaceInstance) {
            this.curves.push(curve);
            const h = this.db.lookupHandle?.(curve);
            if (h !== undefined) {
                this.kernelHandles.push(h);
            }
        } else if (curve instanceof HandleRef) {
            this.kernelHandles.push(curve);
        }
    }

    async calculate(): Promise<gk.SpaceInstance[]> {
        if (this.kernelHandles.length < 2) throw new Error("not enough curves");
        const kernel = getKernel();
        const joinedRef = await getKernelQueue().enqueue(() => {
            const res = kernel.curves.joinCurves({
                handles: this.kernelHandles.map(h => h.raw),
                tolerance: 1e-3,
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return [joinedRef as unknown as gk.SpaceInstance];
    }

    get originalItem() { return this.curves; }
}
