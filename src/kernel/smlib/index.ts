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
import type { HandleStats, KernelResult, Mat4, RawHandle } from '../types';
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

    cloneHandle(handle: RawHandle): KernelResult<RawHandle> {
        return this.binding.cloneHandle(handle);
    }

    transformHandle(handle: RawHandle, matrix: Mat4): KernelResult<RawHandle> {
        return this.binding.transformHandle(handle, matrix);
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
