import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import type { BoundingBox3 } from '../../kernel/types';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, PhantomInfo } from '../../command/GeometryFactory';
import { MaterialOverride } from "../../editor/DatabaseLike";
import { MultiBooleanLikeFactory, phantom_red, phantom_green, phantom_blue } from "./BooleanFactory";
import { toArray } from '../../util/Conversion';

function boxesOverlap(a: BoundingBox3, b: BoundingBox3, eps = 1e-6): boolean {
    return (
        a[0] <= b[3] + eps && a[3] >= b[0] - eps &&
        a[1] <= b[4] + eps && a[4] >= b[1] - eps &&
        a[2] <= b[5] + eps && a[5] >= b[2] - eps
    );
}

export abstract class PossiblyBooleanFactory<GF extends GeometryFactory> extends GeometryFactory {
    protected abstract bool: MultiBooleanLikeFactory;
    protected abstract fantom: GF;

    newBody = false;

    protected _operationType?: gk.OperationType;
    get operationType() { return this._operationType ?? this.defaultOperationType; }
    set operationType(operationType: gk.OperationType) { this._operationType = operationType; }
    get defaultOperationType(): gk.OperationType { return this.isSurface ? gk.OperationType.Union : gk.OperationType.Difference; }

    private _targets: { views: visual.Solid[], models: gk.Solid[] } = { views: [], models: [] };
    get targets() { return this._targets.views }
    set targets(targets: visual.Solid[]) {
        const models = targets.map(t => this.db.lookup(t));
        this._targets = { views: targets, models };
        this.bool.targets = targets;
    }

    protected _isOverlapping = false;
    get isOverlapping() { return this._isOverlapping; }

    protected _isSurface = false;
    get isSurface() { return this._isSurface; }

    private async beforeCalculate(fast = false) {
        const phantoms = toArray(await this.fantom.calculate()) as gk.Solid[];
        let isOverlapping = false;
        let isSurface = false;
        if (this.targets.length === 0) {
            return { phantoms, isOverlapping, isSurface };
        }

        const allHandleRefs =
            phantoms.every(p => (p as unknown) instanceof HandleRef) &&
            this._targets.models.every(m => (m as unknown) instanceof HandleRef);

        if (allHandleRefs) {
            const kernel = getKernel();
            const phantomRefs = phantoms as unknown as HandleRef[];
            const targetRefs = this._targets.models as unknown as HandleRef[];
            isOverlapping = await getKernelQueue().enqueue(() => {
                const possible: Array<{ phantom: HandleRef; model: HandleRef }> = [];
                for (const phantom of phantomRefs) {
                    const b1 = kernel.queries.getBoundingBox(phantom.raw);
                    if (!b1.ok) continue;
                    for (const model of targetRefs) {
                        const b2 = kernel.queries.getBoundingBox(model.raw);
                        if (!b2.ok) continue;
                        if (boxesOverlap(b1.value, b2.value)) {
                            possible.push({ phantom, model });
                        }
                    }
                }
                if (possible.length === 0) return false;
                if (fast) return true;

                for (const { phantom, model } of possible) {
                    const inter = kernel.solids.booleanIntersect({ target: model.raw, tools: [phantom.raw] });
                    if (!inter.ok) continue;
                    try {
                        const props = kernel.queries.computeMassProperties(inter.value.handle);
                        if (props.ok && (props.value.volume > 1e-9 || props.value.surfaceArea > 1e-9)) {
                            return true;
                        }
                    } finally {
                        kernel.lifecycle.disposeHandle(inter.value.handle);
                    }
                }
                return false;
            });
            return { phantoms, isOverlapping, isSurface };
        }

        const possible = [];
        for (const phantom of phantoms) {
            const cube1 = phantom.GetCube();
            for (const model of this._targets.models) {
                const cube2 = model.GetCube();
                if (cube1.Intersect(cube2)) {
                    possible.push({ phantom, model });
                }
            }
        }
        if (possible.length === 0) {
            isOverlapping = false;
            isSurface = false;
        } else {
            const names = new gk.SNameMaker(0, gk.ESides.SideNone, 0);
            const promises = possible.map(({ phantom, model }) => gk.Action.IsSolidsIntersectionFast_async(phantom, model, names));
            const intersections = await Promise.all(promises);
            isOverlapping = intersections.some(x => x);
            isSurface = false;
        }
        return { phantoms, isOverlapping, isSurface };
    }

    async calculate() {
        const { phantoms, isOverlapping, isSurface } = await this.beforeCalculate();
        this._isOverlapping = isOverlapping; this._isSurface = isSurface;

        if (isOverlapping && !this.newBody) {
            this.bool.operationType = this.operationType;
            this.bool.tools = phantoms;
            try {
                const result = await this.bool.calculate() as gk.Solid[];
                return result;
            } finally {
                for (const p of phantoms) {
                    if ((p as unknown) instanceof HandleRef) {
                        (p as unknown as HandleRef).release();
                    }
                }
            }
        } else {
            return phantoms;
        }
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        if (this.targets.length === 0 || this.newBody)
            return [];
        const { phantoms, isOverlapping, isSurface } = await this.beforeCalculate();
        if (this.operationType === gk.OperationType.Union)
            return [];
        if (!isOverlapping)
            return [];

        let material: MaterialOverride;
        if (this.operationType === gk.OperationType.Difference)
            material = phantom_red;
        else if (this.operationType === gk.OperationType.Intersect)
            material = phantom_green;
        else
            material = phantom_blue;

        return phantoms.map(phantom => ({ phantom, material }));
    }

    get originalItem() { return this.targets }

    get shouldRemoveOriginalItemOnCommit() {
        return this.isOverlapping && this.targets.length !== 0 && !this.newBody;
    }
}
