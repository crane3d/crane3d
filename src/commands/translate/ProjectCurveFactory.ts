import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3 } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { X, Y, Z } from "../../util/Constants";
import { inst2curve } from "../../util/Conversion";
import * as visual from '../../visual_model/VisualModel';
import { BasicScaleFactory, FreestyleScaleFactory } from "./TranslateItemFactory";

/**
 * Scaling a curve to zero is the same as projecting onto a plane. Projecting onto a plane is a special,
 * higher fidelity operation than scaling in the geometry kernel. So it's to be preferred.
 */

export class ProjectCurveFactory extends GeometryFactory {
    origin!: THREE.Vector3;
    normal!: THREE.Vector3;
    private _curves!: gk.Curve3D[];
    private _curveRefs: HandleRef[] = [];
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        const result: gk.Curve3D[] = [];
        const refs: HandleRef[] = [];
        for (const curve of curves) {
            const inst = this.db.lookup(curve);
            if ((inst as unknown) instanceof HandleRef) {
                refs.push(inst as unknown as HandleRef);
            } else {
                result.push(inst2curve(inst)!);
            }
        }
        this._curves = result;
        this._curveRefs = refs;
    }

    async calculate() {
        const { origin, normal, _curveRefs: curveRefs } = this;
        if (curveRefs.length === 0) {
            throw new ValidationError("SMLib curve handles required for ProjectCurveFactory");
        }

        const nUnit = normal.clone().normalize();
        const planeOrigin: Vec3 = [origin.x, origin.y, origin.z];
        const planeNormal: Vec3 = [nUnit.x, nUnit.y, nUnit.z];
        const kernel = getKernel();

        return getKernelQueue().enqueue(() => {
            const out: gk.Item[] = [];
            for (const ref of curveRefs) {
                const projRes = kernel.curves.projectCurveToPlane({
                    handle: ref.raw,
                    planeOrigin,
                    planeNormal,
                });
                if (!projRes.ok) throw new ValidationError(projRes.error.message);
                out.push(new HandleRef(projRes.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Item);
            }
            return out;
        });
    }
}
function partition(items: visual.Item[]): [visual.SpaceInstance<visual.Curve3D>[], visual.Item[]] {
    const curves = items.filter(i => i instanceof visual.SpaceInstance) as visual.SpaceInstance<visual.Curve3D>[];
    const nonCurves = items.filter(i => !(i instanceof visual.SpaceInstance)) as visual.Item[];
    return [curves, nonCurves];
}

export class ProjectingBasicScaleFactory extends BasicScaleFactory {
    private project = new ProjectCurveFactory(this.db, this.materials, this.signals);
    private basic = new BasicScaleFactory(this.db, this.materials, this.signals);

    get items() { return this._items; }
    set items(items: visual.Item[]) {
        super.items = items;
        const [curves, nonCurves] = partition(items);
        this.project.curves = curves;
        this.basic.items = nonCurves;
    }

    async calculate() {
        const { scale, project, pivot, basic } = this;
        const x = scale.x === 0;
        const y = scale.y === 0;
        const z = scale.z === 0;
        if (x || y || z) {
            project.origin = pivot;
            if (x) project.normal = X;
            if (y) project.normal = Y;
            if (z) project.normal = Z;
            const promises = [];
            promises.push(project.calculate());
            if (basic.items.length > 0)
                promises.push(basic.calculate());
            const [curves, rest] = await Promise.all(promises);
            return [...curves, ...(rest ?? [])];
        } else {
            return super.calculate();
        }
    }
}

export class ProjectingFreestyleScaleFactory extends FreestyleScaleFactory {
    private project = new ProjectCurveFactory(this.db, this.materials, this.signals);
    private freestyle = new FreestyleScaleFactory(this.db, this.materials, this.signals);

    get items() { return this._items; }
    set items(items: visual.Item[]) {
        super.items = items;
        const [curves, nonCurves] = partition(items);
        this.project.curves = curves;
        this.freestyle.items = nonCurves;
    }

    async calculate() {
        const { scale, project, pivot, freestyle } = this;
        if (scale.x === 0) {
            project.origin = pivot;
            project.normal = this.ref;
            const promises = [];
            promises.push(project.calculate());
            if (freestyle.items.length > 0)
                promises.push(freestyle.calculate());
            const [curves, rest] = await Promise.all(promises);
            return [...curves, ...(rest ?? [])];
        } else {
            return super.calculate();
        }
    }
}
