import * as gk from '../../kernel/kernel';
import { derive } from "../../command/FactoryBuilder";
import { composeMainName, unit } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';
import { SweepFactory, SweptParams } from "./SweepFactory";

export interface EvolutionParams extends SweptParams {
    mode: Mode;
}

export enum Mode { Parallel = -1, PreserveAngle = 1, Orthogonal = 2, Normal = 4 }

export class EvolutionFactory extends SweepFactory implements EvolutionParams {
    mode = Mode.PreserveAngle;

    protected _spine!: { view: visual.SpaceInstance<visual.Curve3D>, model: gk.Curve3D };
    @derive(visual.Curve3D) get spine(): visual.SpaceInstance<visual.Curve3D> { throw '' }
    set spine(spine: visual.SpaceInstance<visual.Curve3D> | gk.Curve3D) { }

    private _evoNames?: gk.SNameMaker;
    protected override get names(): gk.SNameMaker { return this._evoNames ??= new gk.SNameMaker(composeMainName(gk.CreatorType.CurveEvolutionSolid, this.db.version), gk.ESides.SideNone, 0); }

    protected surface!: gk.Surface;
    protected contours2d: gk.Contour[] = [];

    async calculate() {
        const { _spine: { model: spine }, contours2d, names, thickness1, thickness2, mode, surface } = this;
        const cs = [new gk.SNameMaker(0, gk.ESides.SidePlus, 0)];
        const ns = new gk.SNameMaker(0, gk.ESides.SidePlus, 0);

        const sweptData = new gk.SweptData(surface, contours2d);
        const params = new gk.EvolutionValues();
        params.shellClosed = true;
        params.thickness1 = unit(thickness1);
        params.thickness2 = unit(thickness2);
        switch (mode) {
            case Mode.Parallel:
                params.SetParallel();
                break;
            case Mode.PreserveAngle:
                params.SetKeepingAngle();
                break;
            case Mode.Orthogonal:
                params.SetOrthogonal();
                break;
        }

        return gk.ActionSolid.EvolutionSolid_async(sweptData, spine, params, names, cs, ns);
    }
}
