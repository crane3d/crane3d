import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3Like } from '../../kernel/index';
import { v3Len } from '../../kernel/math';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, KernelOperationError, NoOpError } from '../../command/GeometryFactory';

export class ExtrudeSurfaceFactory extends GeometryFactory {
    direction!: Vec3Like;

    private _curve!: visual.SpaceInstance<visual.Curve3D>;
    model!: gk.Curve3D;
    private kernelCurveHandle?: HandleRef;

    get curve() { return this._curve }
    set curve(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve = curve;
        const handle = this.db.lookupHandle?.(curve);
        if (handle !== undefined) {
            this.kernelCurveHandle = handle;
            return;
        }
    }

    async calculate() {
        const { direction, kernelCurveHandle } = this;
        if (kernelCurveHandle !== undefined) {
            const dist = v3Len(direction);
            if (dist < 1e-4) throw new NoOpError();
            const kernel = getKernel();
            const surfRef = await getKernelQueue().enqueue(() => {
                const res = kernel.solids.extrude({
                    profileHandle: kernelCurveHandle.raw,
                    direction: [direction.x, direction.y, direction.z],
                    distance: dist,
                    capEnds: false,
                });
                if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return surfRef as unknown as gk.SpaceInstance;
        }
        throw new Error('ExtrudeSurfaceFactory: curve missing SMLib HandleRef');
    }
}
