import * as gk from '../kernel/kernel';

export class SolidCopier {
    private _faces?: Map<bigint, bigint> = undefined;
    get faces(): ReadonlyMap<bigint, bigint> { return this._faces ?? new Map() }

    pool(solid: gk.Solid, size: number) {
        const underlying = new gk.SolidPool(solid);
        return new SolidCopierPool(underlying, this._faces);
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

const defaultPoolSize = 10;
const refillAt = 5;
export class SolidCopierPool {
    constructor(private readonly pool: gk.SolidPool, private readonly faceHistory: Map<bigint, bigint> | undefined) {
        this.pool.Alloc_async(defaultPoolSize);
    }

    async Pop(): Promise<gk.Solid> {
        const result = await this.pool.Pop_async();
        if (this.pool.Count() == refillAt) this.pool.Alloc_async(defaultPoolSize);
        const { faceHistory } = this;
        if (faceHistory !== undefined) {
            const { originalFaceIds, copyFaceIds } = result.GetBuffers();
            for (let i = 0, n = originalFaceIds.length; i < n; i++) {
                faceHistory.set(copyFaceIds[i], originalFaceIds[i]);
            }
        }
        return result.GetCopy()!;
    }
}
