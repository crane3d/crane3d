import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { vec2vec } from '../../util/Conversion';
import { GeometryFactory } from '../../command/GeometryFactory';

export class ExtrudeSurfaceFactory extends GeometryFactory {
    direction!: THREE.Vector3;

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
        const inst = this.db.lookup(curve);
        const item = inst.GetSpaceItem()!;
        this.model = item.Cast<gk.Curve3D>(item.IsA());
    }

    async calculate() {
        const { model, direction, kernelCurveHandle } = this;
        if (kernelCurveHandle !== undefined) {
            const dist = direction.length();
            if (dist < 1e-9) throw new Error('ExtrudeSurfaceFactory: direction length is zero');
            const kernel = getKernel();
            const surfRef = await getKernelQueue().enqueue(() => {
                const res = kernel.solids.extrude({
                    profileHandle: kernelCurveHandle.raw,
                    direction: [direction.x, direction.y, direction.z],
                    distance: dist,
                    capEnds: false,
                });
                if (!res.ok) throw new Error(res.error.message);
                return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return surfRef as unknown as gk.SpaceInstance;
        }
        const result = gk.ActionSurface.ExtrusionSurface(model, vec2vec(direction), true);
        return new gk.SpaceInstance(result);
    }
}
