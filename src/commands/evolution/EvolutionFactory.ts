import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { derive } from "../../command/FactoryBuilder";
import { ValidationError, KernelOperationError } from '../../command/GeometryFactory';
import * as visual from '../../visual_model/VisualModel';
import { SweepFactory, SweptParams } from "./SweepFactory";

export interface EvolutionParams extends SweptParams {
    mode: Mode;
}

export enum Mode { Parallel = -1, PreserveAngle = 1, Orthogonal = 2, Normal = 4 }

export class EvolutionFactory extends SweepFactory implements EvolutionParams {
    mode = Mode.PreserveAngle;

    protected _spine!: { view: visual.SpaceInstance<visual.Curve3D>, model: gk.Curve3D };
    @derive(visual.Curve3D) get spine(): visual.SpaceInstance<visual.Curve3D> { throw '' }
    set spine(spine: visual.SpaceInstance<visual.Curve3D> | gk.Curve3D) { }

    async calculate() {
        const profileRef = this.kernelProfileHandle;
        const spineRef = (this._spine?.model as unknown) instanceof HandleRef
            ? (this._spine.model as unknown as HandleRef)
            : (this._spine?.view ? this.db.lookupHandle?.(this._spine.view) : undefined);

        if (!profileRef || !spineRef) {
            throw new ValidationError("SMLib profile and spine handles required for EvolutionFactory");
        }
        const kernel = getKernel();
        const resRef = await getKernelQueue().enqueue(() => {
            const res = kernel.solids.curveSweep({
                profileHandles: [profileRef.raw],
                pathHandle: spineRef.raw,
                capEnds: true,
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return resRef as unknown as gk.Solid;
    }
}
