import * as gk from '../../kernel/kernel';
import { HandleRef } from '../../kernel/index';
import * as visual from "../../visual_model/VisualModel";
import { DatabaseLike } from "../DatabaseLike";
import { CurveMemento, MementoOriginator } from '../History';
import { Transaction } from './ContourManager';
import { PointOnCurve } from './CrossPointDatabase';

export class PlanarCurveDatabase implements MementoOriginator<CurveMemento> {
    private readonly curve2info = new Map<gk.SimpleName, CurveInfo>();
    private readonly placements = new Set<gk.Placement3D>();
    private readonly kernelCurveHandles = new Map<gk.SimpleName, HandleRef>();

    constructor(
        private readonly db: DatabaseLike,
    ) { }

    getKernelCurveHandles(): HandleRef[] {
        return [...this.kernelCurveHandles.values()];
    }

    async add(newCurve: visual.SpaceInstance<visual.Curve3D>): Promise<void> {
        const handle = this.db.lookupHandle?.(newCurve);
        if (handle) {
            this.kernelCurveHandles.set(newCurve.simpleName, handle);
            return;
        }
        const inst = this.db.lookup(newCurve);
        if ((inst as unknown) instanceof HandleRef) {
            this.kernelCurveHandles.set(newCurve.simpleName, inst as unknown as HandleRef);
        }
    }

    private async removeInfo(curve: gk.SimpleName): Promise<CurveInfo | undefined> {
        this.kernelCurveHandles.delete(curve);
        const info = this.curve2info.get(curve);
        if (info === undefined) return;
        this.curve2info.delete(curve);
        return info;
    }

    cascade(curve: visual.SpaceInstance<visual.Curve3D>, transaction: Transaction = { dirty: new Set(), deleted: new Set(), added: new Set() }) {
        transaction.deleted.add(curve.simpleName);
        return transaction;
    }

    async commit(data: Transaction): Promise<void> {
        for (const id of data.deleted) {
            await this.removeInfo(id);
        }
        for (const id of data.dirty) {
            if (data.deleted.has(id)) continue;
            await this.removeInfo(id);
            const item = this.db.lookupItemById(id);
            if (item?.view instanceof visual.SpaceInstance) {
                await this.add(item.view as visual.SpaceInstance<visual.Curve3D>);
            }
        }
        for (const id of data.added) {
            if (data.deleted.has(id) || data.dirty.has(id)) continue;
            const item = this.db.lookupItemById(id);
            if (item?.view instanceof visual.SpaceInstance) {
                await this.add(item.view as visual.SpaceInstance<visual.Curve3D>);
            }
        }
    }

    async remove(curve: visual.SpaceInstance<visual.Curve3D>): Promise<void> {
        this.kernelCurveHandles.delete(curve.simpleName);
        await this.removeInfo(curve.simpleName);
    }

    lookup(instance: visual.SpaceInstance<visual.Curve3D> | gk.SimpleName): Readonly<CurveInfo> {
        const simpleName = instance instanceof visual.SpaceInstance ? instance.simpleName : instance;
        return this.curve2info.get(simpleName)!;
    }

    findWithSamePlacement(_placement: gk.Placement3D): gk.Curve[] {
        return [];
    }

    saveToMemento(): CurveMemento {
        return new CurveMemento(
            new Map(this.curve2info),
            new Set(this.placements),
        );
    }

    restoreFromMemento(m: CurveMemento) {
        (this.curve2info as PlanarCurveDatabase['curve2info']) = new Map(m.curve2info);
        (this.placements as PlanarCurveDatabase['placements']) = new Set(m.placements);
    }

    clear() {
        this.curve2info.clear();
        this.placements.clear();
        this.kernelCurveHandles.clear();
    }

    validate() {
        for (const [id] of this.curve2info) {
            console.assert(this.db.lookupItemById(id) !== undefined, "curve is in database", id);
        }
    }

    debug() { }
}

export class CurveInfo {
    readonly touched = new Set<gk.SimpleName>();
    fragments = new Array<Promise<gk.SimpleName>>();
    readonly joints = new Joints();
    constructor(readonly planarCurve: gk.Curve, readonly placement: gk.Placement3D) { }
}

export class Joint {
    constructor(
        readonly on1: PointOnCurve,
        readonly on2: PointOnCurve
    ) { }
}

class Joints {
    constructor(public start?: Joint, public stop?: Joint) { }
}

export type Curve2dId = bigint;
export type Trim = { trimmed: gk.Curve, start: number, stop: number };
