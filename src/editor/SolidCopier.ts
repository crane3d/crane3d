import * as gk from '../kernel/kernel';
import { getKernel } from '../kernel';
import { HandleRef } from '../kernel/smlib/handle-ref';

export class SolidCopier {
    private _faces?: Map<bigint, bigint> = undefined;
    get faces(): ReadonlyMap<bigint, bigint> { return this._faces ?? new Map(); }

    pool(solid: gk.Solid | HandleRef, _size: number) {
        return new SolidCopierPool(solid);
    }

    async caching(f: () => Promise<void>) {
        this._faces = new Map();
        try {
            const result = await f();
            return result;
        } finally {
            this._faces = undefined;
        }
    }
}

export class SolidCopierPool {
    constructor(private readonly source: gk.Solid | HandleRef) { }

    async Pop(): Promise<gk.Solid> {
        if (this.source instanceof HandleRef) {
            const kernel = getKernel();
            const cloned = kernel.lifecycle.cloneHandle(this.source.raw);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Solid;
        }
        return this.source;
    }
}