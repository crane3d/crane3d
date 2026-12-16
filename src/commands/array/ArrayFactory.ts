import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3Like } from '../../kernel/index';
import { v3, v3LenSq, v3Norm } from '../../kernel/math';
import { derive } from "../../command/FactoryBuilder";
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';
import * as visual from "../../visual_model/VisualModel";

const maxItems = 1_000;

export interface ArrayParams {
    dir1: Vec3Like;
    step1: number;
    num1: number;

    dir2: Vec3Like;
    step2: number;
    num2: number;

    center: Vec3Like;
    isAlongAxis: boolean;
}

export interface RadialArrayParams extends ArrayParams {
    degrees: number;
}

type RectangularArrayMode = 'extent' | 'spacing';

export interface RectangularArrayParams extends ArrayParams {
    mode: RectangularArrayMode;
    distance1: number;
    distance2: number;
}

abstract class AbstractArrayFactory extends GeometryFactory implements ArrayParams {
    protected _solid!: { view?: visual.Solid, model?: gk.Solid };
    protected readonly start: number = 0;

    @derive(visual.Solid) get solid(): visual.Solid { throw '' }
    set solid(solid: visual.Solid | gk.Solid) { }

    protected _curve!: { view?: visual.SpaceInstance<visual.Curve3D>, model?: gk.Curve3D };
    @derive(visual.Curve3D) get curve(): visual.SpaceInstance<visual.Curve3D> { throw '' }
    set curve(curve: visual.SpaceInstance<visual.Curve3D> | gk.Curve3D) { }

    get object() {
        return this.solid ?? this.curve;
    }

    dir1!: Vec3Like;
    step1 = 0;
    protected _num1 = 2;
    get num1() { return this._num1 }
    set num1(num1: number) {
        if (num1 < 1) throw new Error("invalid argument");
        this._num1 = Math.trunc(num1);
    }

    dir2!: Vec3Like;

    abstract num2: number;
    abstract step2: number;
    protected abstract readonly isPolar: boolean;

    center: Vec3Like = v3();
    isAlongAxis = false;

    async calculate() {
        const { _solid, _curve, start } = this;
        const item = _solid?.model ?? _curve?.model
            ?? (_solid?.view !== undefined ? this.db.lookupHandle?.(_solid.view) : undefined)
            ?? (_curve?.view !== undefined ? this.db.lookupHandle?.(_curve.view) : undefined);
        if (item === undefined) throw new Error("invalid precondition");

        if ((item as unknown) instanceof HandleRef) {
            const ref = item as unknown as HandleRef;
            const kernel = getKernel();
            const d1 = v3Norm(this.dir1 ?? { x: 1, y: 0, z: 0 });
            const d2 = v3Norm(this.dir2 ?? { x: 0, y: 1, z: 0 });

            return await getKernelQueue().enqueue(() => {
                if (this.isPolar) {
                    const axis = v3LenSq(d1) > 1e-12 ? d1 : { x: 0, y: 0, z: 1 };
                    const count = Math.min(maxItems, Math.max(1, this.num2));
                    const res = kernel.lifecycle.arrayRadial({
                        handle: ref.raw,
                        center: [this.center.x, this.center.y, this.center.z],
                        axis: [axis.x, axis.y, axis.z],
                        stepAngleRad: this.step2,
                        count,
                        includeSource: true,
                    });
                    if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                    const sliced = res.value.slice(start, maxItems);
                    for (let i = 0; i < start && i < res.value.length; i++) {
                        kernel.lifecycle.disposeHandle(res.value[i]);
                    }
                    return sliced.map(h => new HandleRef(h, (raw) => { kernel.lifecycle.disposeHandle(raw); })) as unknown as gk.Item[];
                } else {
                    const res = kernel.lifecycle.arrayLinear({
                        handle: ref.raw,
                        step1: [d1.x * this.step1, d1.y * this.step1, d1.z * this.step1],
                        count1: this.num1,
                        step2: [d2.x * this.step2, d2.y * this.step2, d2.z * this.step2],
                        count2: this.num2,
                        includeSource: true,
                    });
                    if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                    const sliced = res.value.slice(start, maxItems);
                    for (let i = 0; i < start && i < res.value.length; i++) {
                        kernel.lifecycle.disposeHandle(res.value[i]);
                    }
                    return sliced.map(h => new HandleRef(h, (raw) => { kernel.lifecycle.disposeHandle(raw); })) as unknown as gk.Item[];
                }
            });
        }
        throw new Error("SMLib handle required for ArrayFactory");
    }

    get originalItem() {
        return this.object;
    }
}

export class RadialArrayFactory extends AbstractArrayFactory {
    protected readonly isPolar = true;
    protected override readonly start = 0;

    private _num2 = 0;
    get num2() { return this._num2 }
    set num2(num2: number) {
        num2 = Math.max(1, num2);
        const degrees = this.degrees;
        this._num2 = Math.floor(num2);
        this.degrees = degrees;
    }

    step2 = 2 * Math.PI;
    get degrees() { return this.step2 * this.num2 / Math.PI * 180 }
    set degrees(degrees: number) {
        this.step2 = 2 * Math.PI * (degrees / 360) / this.num2;
    }
}

export class RectangularArrayFactory extends AbstractArrayFactory {
    mode: RectangularArrayMode = 'extent';
    protected readonly isPolar = false;

    private _num2 = 1;
    get num2() { return this._num2 }
    set num2(num2: number) {
        this._num2 = Math.max(1, Math.trunc(num2))
    }

    get num1() { return super.num1 }
    set num1(num1: number) {
        const distance1 = this.distance1;
        super.num1 = num1;
        if (this.mode === 'extent') this.distance1 = distance1;
    }

    step2 = 1;

    get distance2() { return this.num2 === 1 ? this.step2 : this.step2 * (this.num2 - 1) }
    set distance2(distance2: number) {
        this.step2 = this.num2 === 1 ? distance2 : distance2 / (this.num2 - 1);
    }

    get distance1() { return this.num1 === 1 ? this.step1 : this.step1 * (this.num1 - 1) }
    set distance1(distance1: number) {
        this.step1 = this.num1 === 1 ? distance1 : distance1 / (this.num1 - 1);
    }
}