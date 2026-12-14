import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, Vec3 } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { X, Y, Z } from "../../util/Constants";
import { inst2curve, point2point, vec2vec } from "../../util/Conversion";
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
        const { origin, normal, _curves: curves, _curveRefs: curveRefs } = this;
        if (curveRefs.length > 0) {
            const nUnit = normal.clone().normalize();
            const kernel = getKernel();
            return getKernelQueue().enqueue(() => {
                const out: gk.Item[] = [];
                for (const ref of curveRefs) {
                    const sampleRes = kernel.curves.sampleCurve({ handle: ref.raw, chordTolerance: 1e-3 });
                    if (!sampleRes.ok) throw new ValidationError(sampleRes.error.message);
                    const pos = sampleRes.value.positions;
                    const projected: Vec3[] = [];
                    for (let i = 0; i < pos.length; i += 3) {
                        const px = pos[i], py = pos[i + 1], pz = pos[i + 2];
                        const dist = (px - origin.x) * nUnit.x + (py - origin.y) * nUnit.y + (pz - origin.z) * nUnit.z;
                        const pt: Vec3 = [px - dist * nUnit.x, py - dist * nUnit.y, pz - dist * nUnit.z];
                        if (projected.length === 0) {
                            projected.push(pt);
                        } else {
                            const prev = projected[projected.length - 1];
                            const d2 = (pt[0] - prev[0]) ** 2 + (pt[1] - prev[1]) ** 2 + (pt[2] - prev[2]) ** 2;
                            if (d2 > 1e-12) projected.push(pt);
                        }
                    }
                    if (projected.length < 2) throw new ValidationError("Projected curve is degenerate");
                    if (projected.length === 2) {
                        const lineRes = kernel.curves.createLine({ start: projected[0], end: projected[1] });
                        if (!lineRes.ok) throw new ValidationError(lineRes.error.message);
                        out.push(new HandleRef(lineRes.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Item);
                        continue;
                    }
                    const segHandles = [];
                    for (let i = 0; i < projected.length - 1; i++) {
                        const segRes = kernel.curves.createLine({ start: projected[i], end: projected[i + 1] });
                        if (!segRes.ok) {
                            for (const h of segHandles) kernel.lifecycle.disposeHandle(h);
                            throw new ValidationError(segRes.error.message);
                        }
                        segHandles.push(segRes.value);
                    }
                    const joinRes = kernel.curves.joinCurves({ handles: segHandles, tolerance: 1e-4 });
                    for (const h of segHandles) kernel.lifecycle.disposeHandle(h);
                    if (!joinRes.ok) throw new ValidationError(joinRes.error.message);
                    out.push(new HandleRef(joinRes.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Item);
                }
                return out;
            });
        }
        const result = [];
        for (const curve of curves) {
            const placement = new gk.Placement3D(point2point(origin), vec2vec(normal), false);
            const projected = curve.GetProjection(placement);
            if (projected === null)
                throw new ValidationError();
            const planar = new gk.PlaneCurve(placement, projected, true);
            result.push(new gk.SpaceInstance(planar));
        }
        return result;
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
