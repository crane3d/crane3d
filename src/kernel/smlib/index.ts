import type {
    IKernel,
    IKernelCurves,
    IKernelIO,
    IKernelLifecycle,
    IKernelPrimitives,
    IKernelQueries,
    IKernelSolids,
    IKernelTessellation,
} from '../interfaces';
import type { HandleStats, KernelResult, Mat4, NativeCallRecord, ProcessMemoryStats, RawHandle, Vec3 } from '../types';
import { loadSmlibBinding, type SmlibNativeBinding } from './binding';
import { SmlibCurves } from './curves';
import { SmlibIO } from './io';
import { SmlibPrimitives } from './primitives';
import { SmlibQueries } from './queries';
import { SmlibSolids } from './solids';
import { SmlibTessellation } from './tessellation';

function notYetMigrated<T>(operation: string): KernelResult<T> {
    return {
        ok: false,
        error: {
            code: 'NOT_YET_MIGRATED',
            operation,
            message: `${operation} is scheduled for a later migration phase`,
        },
    };
}

class SmlibLifecycle implements IKernelLifecycle {
    constructor(private readonly binding: SmlibNativeBinding) {}

    init(): KernelResult<{ readonly version: string }> {
        return this.binding.initContext();
    }

    disposeHandle(handle: RawHandle): KernelResult<boolean> {
        return this.binding.disposeHandle(handle);
    }

    disposeAll(): KernelResult<void> {
        return this.binding.disposeAll();
    }

    getHandleStats(): KernelResult<HandleStats> {
        return this.binding.getHandleStats();
    }

    getProcessMemoryStats(): KernelResult<ProcessMemoryStats> {
        return this.binding.getProcessMemoryStats();
    }

    getRecentNativeCalls(): KernelResult<NativeCallRecord[]> {
        return this.binding.getRecentNativeCalls();
    }

    cloneHandle(handle: RawHandle): KernelResult<RawHandle> {
        return this.binding.cloneHandle(handle);
    }

    transformHandle(handle: RawHandle, matrix: Mat4): KernelResult<RawHandle> {
        return this.binding.transformHandle(handle, matrix);
    }

    translateHandle(params: { readonly handle: RawHandle; readonly delta: Vec3 }): KernelResult<RawHandle> {
        return this.binding.translateHandle(params);
    }

    rotateHandle(params: { readonly handle: RawHandle; readonly pivot: Vec3; readonly axis: Vec3; readonly angleRad: number }): KernelResult<RawHandle> {
        return this.binding.rotateHandle(params);
    }

    scaleHandle(params: { readonly handle: RawHandle; readonly pivot: Vec3; readonly scale: Vec3 }): KernelResult<RawHandle> {
        return this.binding.scaleHandle(params);
    }

    placeHandle(params: {
        readonly handle: RawHandle;
        readonly fromOrigin: Vec3;
        readonly fromX: Vec3;
        readonly fromZ: Vec3;
        readonly toOrigin: Vec3;
        readonly toX: Vec3;
        readonly toZ: Vec3;
        readonly scale?: number;
        readonly flip?: boolean;
        readonly offset?: number;
        readonly angleRad?: number;
    }): KernelResult<RawHandle> {
        return this.binding.placeHandle(params);
    }

    arrayLinear(params: {
        readonly handle: RawHandle;
        readonly step1: Vec3;
        readonly count1: number;
        readonly step2?: Vec3;
        readonly count2?: number;
        readonly includeSource?: boolean;
    }): KernelResult<RawHandle[]> {
        return this.binding.arrayLinear(params);
    }

    arrayRadial(params: {
        readonly handle: RawHandle;
        readonly center: Vec3;
        readonly axis: Vec3;
        readonly stepAngleRad: number;
        readonly count: number;
        readonly includeSource?: boolean;
    }): KernelResult<RawHandle[]> {
        return this.binding.arrayRadial(params);
    }
}





class SmlibIOStub implements IKernelIO {
    serializeToSmb(): KernelResult<Uint8Array> {
        return notYetMigrated('serializeToSmb');
    }
    deserializeFromSmb(): KernelResult<RawHandle> {
        return notYetMigrated('deserializeFromSmb');
    }
}

export class SmlibKernel implements IKernel {
    readonly backendName = 'smlib';
    readonly lifecycle: IKernelLifecycle;
    readonly primitives: IKernelPrimitives;
    readonly curves: IKernelCurves;
    readonly solids: IKernelSolids;
    readonly queries: IKernelQueries;
    readonly tessellation: IKernelTessellation;
    readonly io: IKernelIO;

    constructor(binding: SmlibNativeBinding = loadSmlibBinding()) {
        this.lifecycle = new SmlibLifecycle(binding);
        this.primitives = new SmlibPrimitives(binding);
        this.curves = new SmlibCurves(binding);
        this.solids = new SmlibSolids(binding);
        this.queries = new SmlibQueries(binding);
        this.tessellation = new SmlibTessellation(binding);
        this.io = new SmlibIO(binding);
    }
}

export { HandleRef, type HandleDisposer } from './handle-ref';
export { loadSmlibBinding, type SmlibNativeBinding } from './binding';
