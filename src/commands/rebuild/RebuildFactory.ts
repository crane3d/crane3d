import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, PhantomInfo, KernelOperationError } from '../../command/GeometryFactory';

export class RebuildFactory extends GeometryFactory {
    dup!: gk.Item;
    private solidRef?: HandleRef;
    private _item!: visual.Solid;

    set item(item: visual.Solid) {
        this._item = item;
        const h = this.db.lookupHandle?.(item) ?? (this.db.lookup(item) as unknown);
        if (h instanceof HandleRef) {
            this.solidRef = h;
            this.dup = h as unknown as gk.Item;
        }
    }

    private _index = 0;
    get index(): number { return this._index }
    set index(index: number | undefined) {
        this._index = Math.max(0, index ?? 0);
    }

    async calculate() {
        if (!this.solidRef) throw new Error("SMLib handle required for RebuildFactory");
        const kernel = getKernel();
        const raw = this.solidRef.raw;
        const clonedRef = await getKernelQueue().enqueue(() => {
            const res = kernel.lifecycle.cloneHandle(raw);
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return clonedRef as unknown as gk.Item;
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        return [];
    }

    get originalItem() { return this._item }
}
