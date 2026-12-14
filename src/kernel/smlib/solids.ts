import type { IKernelSolids } from '../interfaces';
import type { KernelResult, RawHandle, SolidOperationOutput, Vec3 } from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibSolids implements IKernelSolids {
    constructor(private readonly binding: SmlibNativeBinding) {}

    extrude(params: {
        readonly profileHandle: RawHandle;
        readonly direction: Vec3;
        readonly distance: number;
        readonly distanceBack?: number;
        readonly draftAngleRad?: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.extrude(params);
    }

    revolve(params: {
        readonly profileHandle: RawHandle;
        readonly axisOrigin: Vec3;
        readonly axisDir: Vec3;
        readonly angleRad: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.revolve(params);
    }

    booleanUnion(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput> {
        return this.binding.booleanUnion(params);
    }

    booleanSubtract(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput> {
        return this.binding.booleanSubtract(params);
    }

    booleanIntersect(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput> {
        return this.binding.booleanIntersect(params);
    }

    cutBrep(params: {
        readonly target: RawHandle;
        readonly cutter?: RawHandle;
        readonly planeOrigin?: Vec3;
        readonly planeNormal?: Vec3;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.cutBrep(params);
    }

    mirrorHandle(params: {
        readonly handle: RawHandle;
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.mirrorHandle(params);
    }
}
