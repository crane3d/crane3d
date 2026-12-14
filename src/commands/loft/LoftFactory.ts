import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { composeMainName, curve3d2curve2d, inst2curve, point2point, unit, vec2vec } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';

export interface LoftParams {
    thickness1: number;
    thickness2: number;
    thickness: number;
    closed: boolean;
}

export default class LoftFactory extends GeometryFactory implements LoftParams {
    private models!: { contour: gk.Contour, placement: gk.Placement3D }[];
    thickness1 = 0;
    thickness2 = 0;
    closed = false;

    protected _spine: { view?: visual.SpaceInstance<visual.Curve3D>, model?: gk.Curve3D } = {};
    get spine(): visual.SpaceInstance<visual.Curve3D> { return this._spine.view! }
    set spine(spine: visual.SpaceInstance<visual.Curve3D> | gk.Curve3D) { 
        if (spine instanceof gk.Curve3D) this._spine = { model: spine };
         else {
            this._spine = { view: spine, model: inst2curve(this.db.lookup(spine)) };
        }
        if (this._spine.model!.IsClosed()) this.closed = true;
    }

    get thickness() { return this.thickness1 }
    set thickness(thickness: number) {
        this.thickness1 = this.thickness2 = thickness;
    }
    
    private _curveHandles: HandleRef[] = [];
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        const handles: HandleRef[] = [];
        for (const curve of curves) {
            const instance = this.db.lookup(curve);
            if ((instance as unknown) instanceof HandleRef) {
                handles.push(instance as unknown as HandleRef);
            }
        }
        if (handles.length === curves.length && handles.length > 0) {
            this._curveHandles = handles;
            this.models = [];
            return;
        }
        const models = [];
        for (const curve of curves) {
            const instance = this.db.lookup(curve);
            const curve3d = inst2curve(instance)!;
            const planar = curve3d2curve2d(curve3d, new gk.Placement3D());
            if (planar === undefined) throw new ValidationError("Curve cannot be converted to planar");
            const contour = new gk.Contour([planar.curve], true);
            models.push({ contour, placement: planar.placement });
        }
        this.models = models;
    }

    get info(): { point: THREE.Vector3, Z: THREE.Vector3 }[] {
        const points = [];
        for (const { contour, placement } of this.models) {
            const center = contour.GetWeightCentre();
            const point = placement.GetPointFrom(center.x, center.y, 0, gk.LocalSystemType3D.CartesianSystem);
            points.push({ point: point2point(point), Z: vec2vec(placement.GetAxisZ(), 1) });
        }
        return points;
    }

    private _names?: gk.SNameMaker;
    private get names(): gk.SNameMaker {
        if (!this._names) this._names = new gk.SNameMaker(composeMainName(gk.CreatorType.CurveLoftedSolid, this.db.version), gk.ESides.SideNone, 0);
        return this._names;
    }

    async calculate() {
        if (this._curveHandles.length >= 2) {
            const kernel = getKernel();
            const profiles = this._curveHandles.map(h => h.raw);
            const degree = Math.min(3, Math.max(1, profiles.length - 1));
            const resRef = await getKernelQueue().enqueue(() => {
                const res = kernel.solids.loftCurves({ profiles, degree, capEnds: true });
                if (!res.ok) throw new Error(res.error.message);
                return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return resRef as unknown as gk.Solid;
        }
        const { thickness1, thickness2, models, names, _spine: { model: spine }, closed } = this;

        const ns = [];
        for (const { contour } of models) {
            const maker = new gk.SNameMaker(0, gk.ESides.SidePlus, 0);
            ns.push(maker);
        }
        const params = new gk.LoftedValues();
        params.thickness1 = unit(thickness1);
        params.thickness2 = unit(thickness2);
        params.shellClosed = true;
        params.closed = closed;
        const placements = models.map(m => m.placement);
        const contours = models.map(m => m.contour);
        const solid = gk.ActionSolid.LoftedSolid(placements, contours, spine ?? null, params, [], names, ns);
        return solid;
    }
}
