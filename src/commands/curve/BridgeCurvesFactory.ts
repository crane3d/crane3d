import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3 } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, NoOpError, ValidationError } from '../../command/GeometryFactory';

export interface BridgeCurvesParams {
    t1: number;
    t2: number;
    sense1: boolean;
    sense2: boolean;
    tension1: number;
    tension2: number;
    type: gk.ConnectingType;
    mating1: gk.MatingType;
    mating2: gk.MatingType;
}

function buildHermiteBridge(
    handle1: HandleRef,
    t1: number,
    flip1: boolean,
    scale1: number,
    handle2: HandleRef,
    t2: number,
    flip2: boolean,
    scale2: number,
): HandleRef {
    const kernel = getKernel();
    const ev1 = kernel.curves.evaluateCurve({ handle: handle1.raw, t: Math.max(0, Math.min(1, t1)) });
    const ev2 = kernel.curves.evaluateCurve({ handle: handle2.raw, t: Math.max(0, Math.min(1, t2)) });
    if (!ev1.ok || !ev2.ok) throw new ValidationError('Failed to evaluate curves for bridge');

    const p0 = new THREE.Vector3(...ev1.value.point);
    const p1 = new THREE.Vector3(...ev2.value.point);
    const dist = p0.distanceTo(p1);
    if (dist < 1e-6) throw new NoOpError();

    const m0 = new THREE.Vector3(...ev1.value.tangent).normalize().multiplyScalar((flip1 ? -1 : 1) * dist * scale1);
    const m1 = new THREE.Vector3(...ev2.value.tangent).normalize().multiplyScalar((flip2 ? -1 : 1) * dist * scale2);

    const steps = 24;
    const pts: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;
        const x = h00 * p0.x + h10 * m0.x + h01 * p1.x + h11 * m1.x;
        const y = h00 * p0.y + h10 * m0.y + h01 * p1.y + h11 * m1.y;
        const z = h00 * p0.z + h10 * m0.z + h01 * p1.z + h11 * m1.z;
        pts.push([x, y, z]);
    }

    const res = kernel.curves.createInterpolatedSpline({ points: pts, closed: false });
    if (!res.ok) throw new ValidationError(res.error.message);
    return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
}

abstract class AbstractBridgeCurvesFactory extends GeometryFactory {
    protected _curve1!: visual.SpaceInstance<visual.Curve3D>;
    protected _curve2!: visual.SpaceInstance<visual.Curve3D>;

    protected handle1?: HandleRef;
    protected handle2?: HandleRef;

    get curve1() { return this._curve1; }
    set curve1(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve1 = curve;
        this.handle1 = this.db.lookupHandle?.(curve);
    }

    get curve2() { return this._curve2; }
    set curve2(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve2 = curve;
        this.handle2 = this.db.lookupHandle?.(curve);
    }

    t1 = 0;
    t2 = 0;
}

export class BridgeCurvesFactory extends AbstractBridgeCurvesFactory {
    sense1 = false;
    sense2 = false;

    async calculate() {
        const { handle1, handle2, t1, t2, sense1, sense2 } = this;
        if (!handle1 || !handle2) throw new ValidationError('Curves missing SMLib HandleRef');
        if (handle1 === handle2 && Math.abs(t1 - t2) < 1e-6) throw new NoOpError();

        return getKernelQueue().enqueue(() =>
            buildHermiteBridge(handle1, t1, sense1, 1.0, handle2, t2, sense2, 1.0) as unknown as gk.SpaceInstance,
        );
    }
}

export class ConnectingSplineFactory extends AbstractBridgeCurvesFactory {
    mating1: gk.MatingType = gk.MatingType.Tangent;
    mating2: gk.MatingType = gk.MatingType.Tangent;
    tension1 = 0;
    tension2 = 0;

    async calculate() {
        const { handle1, handle2, t1, t2, tension1, tension2 } = this;
        if (!handle1 || !handle2) throw new ValidationError('Curves missing SMLib HandleRef');
        if (handle1 === handle2 && Math.abs(t1 - t2) < 1e-6) throw new NoOpError();

        const s1 = Math.max(0.1, 1 + tension1);
        const s2 = Math.max(0.1, 1 + tension2);
        return getKernelQueue().enqueue(() =>
            buildHermiteBridge(handle1, t1, false, s1, handle2, t2, false, s2) as unknown as gk.SpaceInstance,
        );
    }
}

export default class BridgeOrSplineFactory extends GeometryFactory implements BridgeCurvesParams {
    private bridge = new BridgeCurvesFactory(this.db, this.materials, this.signals);
    private spline = new ConnectingSplineFactory(this.db, this.materials, this.signals);

    get curve1() { return this.bridge.curve1; }
    set curve1(curve1: visual.SpaceInstance<visual.Curve3D>) { this.bridge.curve1 = curve1; this.spline.curve1 = curve1; }

    get curve2() { return this.bridge.curve2; }
    set curve2(curve2: visual.SpaceInstance<visual.Curve3D>) { this.bridge.curve2 = curve2; this.spline.curve2 = curve2; }

    get t1() { return this.bridge.t1; }
    set t1(t1: number) { this.bridge.t1 = t1; this.spline.t1 = t1; }

    get t2() { return this.bridge.t2; }
    set t2(t2: number) { this.bridge.t2 = t2; this.spline.t2 = t2; }

    get sense1() { return this.bridge.sense1; }
    set sense1(sense1: boolean) { this.bridge.sense1 = sense1; }

    get sense2() { return this.bridge.sense2; }
    set sense2(sense2: boolean) { this.bridge.sense2 = sense2; }

    get tension1() { return this.spline.tension1; }
    set tension1(tension1: number) { this.spline.tension1 = tension1; }

    get tension2() { return this.spline.tension2; }
    set tension2(tension2: number) { this.spline.tension2 = tension2; }

    get mating1() { return this.spline.mating1; }
    set mating1(mating1: gk.MatingType) { this.spline.mating1 = mating1; }

    get mating2() { return this.spline.mating2; }
    set mating2(mating2: gk.MatingType) { this.spline.mating2 = mating2; }

    type = gk.ConnectingType.Bridge;

    calculate() {
        switch (this.type) {
            case gk.ConnectingType.Bridge:
                return this.bridge.calculate();
            case gk.ConnectingType.Spline:
                return this.spline.calculate();
            default:
                throw new Error("Unsupported connecting type");
        }
    }
}