import * as gk from '../../kernel/kernel';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, PhantomInfo } from '../../command/GeometryFactory';
import { MaterialOverride } from "../../editor/DatabaseLike";
import { MultiBooleanLikeFactory, phantom_red, phantom_green, phantom_blue } from "./BooleanFactory";
import { toArray } from '../../util/Conversion';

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
        let isOverlapping, isSurface;
        if (this.targets.length === 0) {
            isOverlapping = false;
            isSurface = false;
        } else {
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
        }
        return { phantoms, isOverlapping, isSurface };
    }

    async calculate() {
        const { phantoms, isOverlapping, isSurface } = await this.beforeCalculate();
        this._isOverlapping = isOverlapping; this._isSurface = isSurface;

        if (isOverlapping && !this.newBody) {
            this.bool.operationType = this.operationType;
            this.bool.tools = phantoms;
            const result = await this.bool.calculate() as gk.Solid[];
            return result;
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
