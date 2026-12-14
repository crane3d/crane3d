import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { delegate } from '../../command/FactoryBuilder';
import { GeometryFactory, PhantomInfo } from '../../command/GeometryFactory';
import { MaterialOverride } from "../../editor/DatabaseLike";
import { composeMainName, inst2curve, toArray, unit } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';
import { MultiBooleanFactory, phantom_blue, phantom_green, phantom_red } from '../boolean/BooleanFactory';
import { PossiblyBooleanFactory } from '../boolean/PossiblyBooleanFactory';
import { SweptParams } from "./SweepFactory";

export interface PipeParams extends SweptParams {
    sectionSize: number;
    vertexCount: number;
    angle: number;
    degrees: number;
}

export class PipeFactory extends GeometryFactory implements PipeParams {
    sectionSize = 0.1;
    thickness1 = 0;
    thickness2 = 0;
    set thickness(thickness: number) {
        this.thickness1 = this.thickness2 = Math.max(0, thickness);
    }

    angle = 0;
    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    private _vertexCount = 0;
    get vertexCount() { return this._vertexCount }
    set vertexCount(count: number) {
        count = Math.floor(Math.max(0, count));
        switch (count) {
            case 2: count = 3; break;
        }
        this._vertexCount = count;
    }

    protected _spine!: { view: visual.SpaceInstance<visual.Curve3D>; model: gk.Curve3D; };
    get spine(): visual.SpaceInstance<visual.Curve3D> { return this._spine.view; }
    private _spineHandle?: HandleRef;
    private _kernelOrigin = new THREE.Vector3();
    private _kernelDir = new THREE.Vector3(0, 0, 1);
    set spine(spine: visual.SpaceInstance<visual.Curve3D> | gk.Curve3D) {
        const lookedUp = spine instanceof visual.SpaceInstance ? this.db.lookup(spine) : spine;
        if ((lookedUp as unknown) instanceof HandleRef) {
            const ref = lookedUp as unknown as HandleRef;
            this._spineHandle = ref;
            this._spine = { view: (spine instanceof visual.SpaceInstance ? spine : undefined) as any, model: lookedUp as any };
            const ev = getKernel().curves.evaluateCurve({ handle: ref.raw, t: 0 });
            if (ev.ok) {
                this._kernelOrigin.set(ev.value.point[0], ev.value.point[1], ev.value.point[2]);
                this._kernelDir.set(ev.value.tangent[0], ev.value.tangent[1], ev.value.tangent[2]).normalize();
            }
            return;
        }
        throw new Error("SMLib spine handle required for PipeFactory");
    }

    get origin() { return this._kernelOrigin.clone() }
    get direction() { return this._kernelDir.clone() }

    async calculate() {
        if (!this._spineHandle) {
            throw new Error("SMLib spine handle required for PipeFactory");
        }
        const kernel = getKernel();
        const pathHandle = this._spineHandle.raw;
        const radius = Math.max(1e-4, Math.abs(this.sectionSize));
        const resRef = await getKernelQueue().enqueue(() => {
            const res = kernel.solids.pipeSweep({ pathHandle, radius, capEnds: true });
            if (!res.ok) throw new Error(res.error.message);
            return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return resRef as unknown as gk.Solid;
    }
}

export class PossiblyBooleanPipeFactory extends PossiblyBooleanFactory<PipeFactory> implements PipeParams {
    readonly fantom = new PipeFactory(this.db, this.materials, this.signals);
    protected bool = new MultiBooleanFactory(this.db, this.materials, this.signals);
    readonly factories = [this.fantom];

    @delegate.default(0.1) sectionSize!: number;
    @delegate.default(0) thickness1!: number;
    @delegate.default(0) thickness2!: number;
    @delegate.default(0) angle!: number;

    @delegate.get vertexCount!: number;
    @delegate.get degrees!: number;
    @delegate.get thickness!: number;

    @delegate spine!: visual.SpaceInstance<visual.Curve3D>;

    @delegate.get origin!: THREE.Vector3;
    @delegate.get direction!: THREE.Vector3;

    // NOTE: the following functions don't check for intersection, and therefore are faster in some particularly
    // nasty cases
    
    async calculatePhantoms(): Promise<PhantomInfo[]> {
        if (this.targets.length === 0 || this.newBody) return [];

        let material: MaterialOverride;
        if (this.operationType === gk.OperationType.Difference)
            material = phantom_red;
        else if (this.operationType === gk.OperationType.Intersect)
            material = phantom_green;
        else
            material = phantom_blue;

        const phantoms = toArray(await this.fantom.calculate()) as gk.Solid[];
        return phantoms.map(phantom => ({ phantom, material }));
    }

    async calculate() {
        const phantoms = toArray(await this.fantom.calculate()) as gk.Solid[];
        if (this.targets.length === 0 || this.newBody) return phantoms;
        this._isOverlapping = true; this._isSurface = false;

        if (!this.newBody) {
            this.bool.operationType = this.operationType;
            this.bool.tools = phantoms;
            const result = await this.bool.calculate() as gk.Solid[];
            return result;
        } else {
            return phantoms;
        }
    }
}