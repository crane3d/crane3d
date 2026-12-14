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
import { SmlibPrimitives } from './primitives';
import { SmlibQueries } from './queries';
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

class SmlibCurvesStub implements IKernelCurves {
    createLine(): KernelResult<RawHandle> {
        return notYetMigrated('createLine');
    }
    createCircle(): KernelResult<RawHandle> {
        return notYetMigrated('createCircle');
    }
    createArc(): KernelResult<RawHandle> {
        return notYetMigrated('createArc');
    }
    createInterpolatedSpline(): KernelResult<RawHandle> {
        return notYetMigrated('createInterpolatedSpline');
    }
    sampleCurve(): KernelResult<{ readonly positions: Float32Array; readonly length: number; readonly isClosed: boolean }> {
        return notYetMigrated('sampleCurve');
    }
    evaluateCurve(): KernelResult<{ readonly point: readonly [number, number, number]; readonly tangent: readonly [number, number, number] }> {
        return notYetMigrated('evaluateCurve');
    }
}

class SmlibSolidsStub implements IKernelSolids {
    extrude() {
        return notYetMigrated<never>('extrude');
    }
    revolve() {
        return notYetMigrated<never>('revolve');
    }
    booleanUnion() {
        return notYetMigrated<never>('booleanUnion');
    }
    booleanSubtract() {
        return notYetMigrated<never>('booleanSubtract');
    }
    booleanIntersect() {
        return notYetMigrated<never>('booleanIntersect');
    }
    mirrorHandle() {
        return notYetMigrated<never>('mirrorHandle');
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
        this.curves = new SmlibCurvesStub();
        this.solids = new SmlibSolidsStub();
        this.queries = new SmlibQueries(binding);
        this.tessellation = new SmlibTessellation(binding);
        this.io = new SmlibIOStub();
    }
}

export { HandleRef, type HandleDisposer } from './handle-ref';
export { loadSmlibBinding, type SmlibNativeBinding } from './binding';
