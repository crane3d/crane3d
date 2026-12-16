import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3Like } from '../../kernel/index';
import { v3 } from '../../kernel/math';
import { GeometryFactory, ValidationError, KernelOperationError } from '../../command/GeometryFactory';
import * as visual from '../../visual_model/VisualModel';

export interface LoftParams {
    thickness1: number;
    thickness2: number;
    thickness: number;
    closed: boolean;
}

export default class LoftFactory extends GeometryFactory implements LoftParams {
    thickness1 = 0;
    thickness2 = 0;
    closed = false;

    protected _spine: { view?: visual.SpaceInstance<visual.Curve3D>, model?: HandleRef } = {};
    get spine(): visual.SpaceInstance<visual.Curve3D> { return this._spine.view! }
    set spine(spine: visual.SpaceInstance<visual.Curve3D> | gk.Curve3D) {
        if (spine instanceof visual.SpaceInstance) {
            const handle = this.db.lookupHandle?.(spine) ?? (this.db.lookup(spine) as unknown);
            if (handle instanceof HandleRef) {
                this._spine = { view: spine, model: handle };
                const sample = getKernel().curves.sampleCurve({ handle: handle.raw, chordTolerance: 0.05 });
                if (sample.ok && sample.value.isClosed) this.closed = true;
            }
        } else if ((spine as unknown) instanceof HandleRef) {
            const ref = spine as unknown as HandleRef;
            this._spine = { model: ref };
            const sample = getKernel().curves.sampleCurve({ handle: ref.raw, chordTolerance: 0.05 });
            if (sample.ok && sample.value.isClosed) this.closed = true;
        }
    }

    get thickness() { return this.thickness1 }
    set thickness(thickness: number) {
        this.thickness1 = this.thickness2 = thickness;
    }

    private _curveHandles: HandleRef[] = [];
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        const handles: HandleRef[] = [];
        for (const curve of curves) {
            const instance = this.db.lookupHandle?.(curve) ?? (this.db.lookup(curve) as unknown);
            if (instance instanceof HandleRef) {
                handles.push(instance);
            }
        }
        if (handles.length !== curves.length || handles.length === 0) {
            throw new ValidationError("SMLib curve handles required for LoftFactory");
        }
        this._curveHandles = handles;
    }

    get info(): { point: Vec3Like, Z: Vec3Like }[] {
        const kernel = getKernel();
        const points: { point: Vec3Like, Z: Vec3Like }[] = [];
        for (const h of this._curveHandles) {
            const ev = kernel.curves.evaluateCurve({ handle: h.raw, t: 0 });
            if (ev.ok) {
                points.push({
                    point: v3(...ev.value.point),
                    Z: v3(0, 0, 1),
                });
            }
        }
        return points;
    }

    async calculate() {
        if (this._curveHandles.length < 2) {
            throw new ValidationError("At least 2 curves required for LoftFactory");
        }
        const kernel = getKernel();
        const profiles = this._curveHandles.map(h => h.raw);
        const degree = Math.min(3, Math.max(1, profiles.length - 1));
        const resRef = await getKernelQueue().enqueue(() => {
            const res = kernel.solids.loftCurves({ profiles, degree, capEnds: true });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return resRef as unknown as gk.Solid;
    }
}
