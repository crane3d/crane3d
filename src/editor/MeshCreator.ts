import * as gk from '../kernel/kernel';
import { getKernel, IKernel, KernelMeshData, RawHandle, TessellationOptions, TessellationQuality } from '../kernel/index';
import { SolidCopier } from './SolidCopier';

export interface MeshLike {
    faces: gk.MeshBuffer[];
    edges: gk.EdgeBuffer[];
}

export interface MeshCreator {
    create(obj: gk.Item, stepData: gk.StepData, formNote: gk.FormNote, outlinesOnly: boolean, includeMetadata: boolean): Promise<MeshLike>;
}

export interface CachingMeshCreator extends MeshCreator {
    caching(f: () => Promise<void>): Promise<void>;
}

export class SyncMeshCreator implements MeshCreator {
    async create(): Promise<MeshLike> {
        return { faces: [], edges: [] };
    }
}

export class BasicMeshCreator implements MeshCreator {
    async create(): Promise<MeshLike> {
        return { faces: [], edges: [] };
    }
}

export class ParallelMeshCreator implements MeshCreator {
    async create(): Promise<MeshLike> {
        return { faces: [], edges: [] };
    }
}

export class DontCacheMeshCreator implements CachingMeshCreator {
    constructor(private readonly underlying: MeshCreator) { }
    caching(f: () => Promise<void>) { return f(); }
    create(obj: gk.Item, stepData: gk.StepData, formNote: gk.FormNote, outlinesOnly: boolean, includeMetadata: boolean): Promise<MeshLike> {
        return this.underlying.create(obj, stepData, formNote, outlinesOnly, includeMetadata);
    }
}

export class ObjectPickerMeshCreator implements CachingMeshCreator {
    constructor(_fallback: MeshCreator, _copier: SolidCopier) { }
    caching(f: () => Promise<void>) { return f(); }
    async create(): Promise<MeshLike> {
        return { faces: [], edges: [] };
    }
}

export interface KernelMeshCreator {
    createKernelMesh(handle: RawHandle, quality?: TessellationQuality, options?: Partial<TessellationOptions>): KernelMeshData;
    clear(): void;
    readonly size: number;
}

/**
 * Serial LRU-cached tessellation creator backed by the active SMLib IKernel.
 * Cache key: `${handle.id}:${handle.generation}:${quality}` (plus optional tolerance overrides).
 */
export class CachedSerialMeshCreator implements KernelMeshCreator {
    private readonly cache = new Map<string, KernelMeshData>();

    constructor(
        private readonly maxEntries: number = 512,
        private readonly kernelProvider: () => IKernel = getKernel,
    ) { }

    get size(): number {
        return this.cache.size;
    }

    clear(): void {
        this.cache.clear();
    }

    private makeKey(handle: RawHandle, options: TessellationOptions): string {
        const base = `${handle.id}:${handle.generation}:${options.quality}`;
        if (
            options.chordHeightTolerance === undefined &&
            options.normalAngleDegrees === undefined &&
            options.maxEdgeLength === undefined &&
            options.maxAspectRatio === undefined
        ) {
            return base;
        }
        return `${base}:${options.chordHeightTolerance ?? ''}:${options.normalAngleDegrees ?? ''}:${options.maxEdgeLength ?? ''}:${options.maxAspectRatio ?? ''}`;
    }

    createKernelMesh(
        handle: RawHandle,
        quality: TessellationQuality = 'standard',
        options?: Partial<TessellationOptions>,
    ): KernelMeshData {
        const tessOpts: TessellationOptions = {
            quality,
            chordHeightTolerance: options?.chordHeightTolerance,
            normalAngleDegrees: options?.normalAngleDegrees,
            maxEdgeLength: options?.maxEdgeLength,
            maxAspectRatio: options?.maxAspectRatio,
        };
        const key = this.makeKey(handle, tessOpts);
        const existing = this.cache.get(key);
        if (existing !== undefined) {
            // Refresh LRU recency
            this.cache.delete(key);
            this.cache.set(key, existing);
            return existing;
        }

        const result = this.kernelProvider().tessellation.tessellate(handle, tessOpts);
        if (!result.ok) {
            throw Object.assign(
                new Error(`Tessellation failed (${result.error.code}): ${result.error.message}`),
                { isKernelError: true, code: result.error.code },
            );
        }

        if (this.cache.size >= this.maxEntries) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey !== undefined) {
                this.cache.delete(oldestKey);
            }
        }
        this.cache.set(key, result.value);
        return result.value;
    }
}

export class DoCacheMeshCreator extends DontCacheMeshCreator { constructor(creator?: any, _copier?: any) { super(creator); } }
