import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Mat4 } from '../../kernel/index';
import { derive } from "../../command/FactoryBuilder";
import { GeometryFactory } from '../../command/GeometryFactory';
import { point2point, unit, vec2vec } from "../../util/Conversion";
import * as visual from "../../visual_model/VisualModel";

const maxItems = 1_000;

export interface ArrayParams {
    dir1: THREE.Vector3;
    step1: number;
    num1: number;

    dir2: THREE.Vector3;
    step2: number;
    num2: number;

    center: THREE.Vector3;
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

    dir1!: THREE.Vector3;
    step1 = 0;
    protected _num1 = 2;
    get num1() { return this._num1 }
    set num1(num1: number) {
        if (num1 < 1) throw new Error("invalid argument");
        this._num1 = Math.trunc(num1);
    }

    dir2!: THREE.Vector3;

    abstract num2: number;
    abstract step2: number;
    protected abstract readonly isPolar: boolean;

    center = new THREE.Vector3();
    isAlongAxis = false;

    protected get params() {
        const { isPolar, dir1, step1, num1, dir2, step2, num2, center, isAlongAxis } = this;
        return new gk.DuplicationMeshValues(isPolar, vec2vec(dir1, 1), unit(step1), num1, vec2vec(dir2, 1), step2, num2, point2point(center), isAlongAxis);
    }

    async calculate() {
        const { _solid, _curve, start } = this;
        const item = _solid?.model ?? _curve?.model
            ?? (_solid?.view !== undefined ? this.db.lookupHandle(_solid.view) : undefined)
            ?? (_curve?.view !== undefined ? this.db.lookupHandle(_curve.view) : undefined);
        if (item === undefined) throw new Error("invalid precondition");

        if ((item as unknown) instanceof HandleRef) {
            const ref = item as unknown as HandleRef;
            const kernel = getKernel();
            const matrices: THREE.Matrix4[] = [];
            const d1 = (this.dir1 ?? new THREE.Vector3(1, 0, 0)).clone().normalize();
            const d2 = (this.dir2 ?? new THREE.Vector3(0, 1, 0)).clone().normalize();

            if (this.isPolar) {
                const axis = d1.lengthSq() > 1e-12 ? d1 : new THREE.Vector3(0, 0, 1);
                const centerScaled = this.center.clone();
                const tNeg = new THREE.Matrix4().makeTranslation(-centerScaled.x, -centerScaled.y, -centerScaled.z);
                const tPos = new THREE.Matrix4().makeTranslation(centerScaled.x, centerScaled.y, centerScaled.z);
                const count = Math.min(maxItems, Math.max(1, this.num2));
                for (let i = 0; i < count; i++) {
                    const angle = this.step2 * i;
                    const rot = new THREE.Matrix4().makeRotationAxis(axis, angle);
                    const m = new THREE.Matrix4().multiplyMatrices(tPos, rot).multiply(tNeg);
                    matrices.push(m);
                }
            } else {
                const s1 = this.step1;
                const s2 = this.step2;
                for (let i = 0; i < this.num1 && matrices.length < maxItems; i++) {
                    for (let j = 0; j < this.num2 && matrices.length < maxItems; j++) {
                        const offset = new THREE.Vector3()
                            .addScaledVector(d1, s1 * i)
                            .addScaledVector(d2, s2 * j);
                        matrices.push(new THREE.Matrix4().makeTranslation(offset.x, offset.y, offset.z));
                    }
                }
            }

            const sliced = matrices.slice(start, maxItems);
            return await getKernelQueue().enqueue(() => {
                const out: HandleRef[] = [];
                for (const m of sliced) {
                    const mat4 = Array.from(m.elements) as unknown as Mat4;
                    const res = kernel.lifecycle.transformHandle(ref.raw, mat4);
                    if (!res.ok) throw new Error(res.error.message);
                    out.push(new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); }));
                }
                return out as unknown as gk.Item[];
            });
        }
        const { params } = this;
        const result = [];
        let matrices = params.GenerateTransformMatrices();
        matrices = matrices.slice(start, maxItems); // NOTE: a bit paranoid about users making a mistake
        let normalize = matrices[0];
        normalize = normalize.Div(new gk.Matrix3D());
        const normalized = item.Duplicate().Cast<gk.Item>(item.IsA());
        normalized.Transform(normalize);
        for (const matrix of matrices) {
            const dup = normalized.Duplicate().Cast<gk.Item>(normalized.IsA());
            dup.Transform(matrix);
            if (dup instanceof gk.Curve3D) result.push(new gk.SpaceInstance(dup));
            else result.push(dup);
        }
        return result;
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

    protected get params() {
        const { isPolar, dir1, step1, num1, dir2, step2, num2, center, isAlongAxis } = this;
        return new gk.DuplicationMeshValues(isPolar, vec2vec(dir1, 1), unit(step1), num1, vec2vec(dir2, 1), unit(step2), Math.max(num2, 1), point2point(center), isAlongAxis);
    }
}
