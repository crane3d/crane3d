import type { RawHandle } from '../types';

export type HandleDisposer = (handle: RawHandle) => void;

interface RegistryRecord {
    readonly handle: RawHandle;
    readonly disposer: HandleDisposer;
    disposed: boolean;
}

const leakRegistry =
    typeof FinalizationRegistry !== 'undefined'
        ? new FinalizationRegistry<RegistryRecord>((record) => {
            if (!record.disposed) {
                record.disposed = true;
                record.disposer(record.handle);
            }
        })
        : null;

/**
 * Reference-counted wrapper around a generational RawHandle with
 * FinalizationRegistry fallback for unclosed handles.
 */
export class HandleRef {
    readonly raw: RawHandle;
    private refCount = 1;
    private readonly record: RegistryRecord;

    constructor(raw: RawHandle, disposer: HandleDisposer) {
        this.raw = raw;
        this.record = { handle: raw, disposer, disposed: false };
        leakRegistry?.register(this, this.record, this);
    }

    get isDisposed(): boolean {
        return this.record.disposed;
    }

    retain(): this {
        if (this.record.disposed) {
            throw new Error(`Cannot retain disposed handle (${this.raw.id}:${this.raw.generation})`);
        }
        this.refCount += 1;
        return this;
    }

    release(): void {
        if (this.record.disposed) {
            return;
        }
        this.refCount -= 1;
        if (this.refCount <= 0) {
            this.record.disposed = true;
            leakRegistry?.unregister(this);
            this.record.disposer(this.raw);
        }
    }
}
