import * as gk from '../../kernel/kernel';
import * as visual from '../../visual_model/VisualModel';
import { vec2vec } from '../../util/Conversion';
import { GeometryFactory } from '../../command/GeometryFactory';

export class ExtrudeSurfaceFactory extends GeometryFactory {
    direction!: THREE.Vector3;

    private _curve!: visual.SpaceInstance<visual.Curve3D>;
    model!: gk.Curve3D;

    get curve() { return this._curve }
    set curve(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve = curve;
        const inst = this.db.lookup(curve);
        const item = inst.GetSpaceItem()!;
        this.model = item.Cast<gk.Curve3D>(item.IsA());
    }

    async calculate() {
        const { model, direction } = this;
        const result = gk.ActionSurface.ExtrusionSurface(model, vec2vec(direction), true);
        return new gk.SpaceInstance(result);
    }
}
