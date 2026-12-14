import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { delegate, derive } from "../../command/FactoryBuilder";
import { NoOpError } from '../../command/GeometryFactory';
import { MultiGeometryFactory, MultiplyableFactory } from "../../command/MultiFactory";
import { composeMainName, unit } from "../../util/Conversion";
import * as visual from '../../visual_model/VisualModel';
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanFactory } from "../boolean/PossiblyBooleanFactory";
import { SweepFactory, SweptParams } from "../evolution/SweepFactory";

export interface ExtrudeParams extends SweptParams {
    distance1: number;
    distance2: number;
    race1: number;
    race2: number;
}

abstract class AbstractExtrudeFactory extends SweepFactory implements ExtrudeParams {
    distance1 = 0;
    distance2 = 0;
    race1 = 0;
    race2 = 0;

    isOverlapping = false;
    isSurface = false;
    overlapEpsilon = 0;


    protected _operationType?: gk.OperationType;
    get operationType() { return this._operationType ?? this.defaultOperationType }
    set operationType(operationType: gk.OperationType) { this._operationType = operationType }
    get defaultOperationType() { return gk.OperationType.Difference }

    private _target!: { view?: visual.Solid, model?: gk.Solid };
    @derive(visual.Solid) get target(): visual.Solid { throw '' }
    set target(target: visual.Solid | gk.Solid) { }

    set tool(tool: visual.Solid | gk.Solid) { }

    async calculate() {
        const { contours2d, curves3d, surface, direction, distance1, thickness1, thickness2 } = this;
        let { race1, race2, distance2, } = this;

        if (distance1 === 0 && distance2 === 0) throw new NoOpError();

        if (this.kernelProfileHandle !== undefined) {
            const profileRef = this.kernelProfileHandle;
            const faceId = this.kernelFaceId;
            const kernel = getKernel();
            const targetModel = this._target?.model as unknown;
            const opType = this.operationType;
            const solidRef = await getKernelQueue().enqueue(() => {
                if (
                    targetModel instanceof HandleRef &&
                    faceId !== undefined &&
                    targetModel === profileRef &&
                    distance2 === 0 &&
                    race1 === 0 &&
                    this._faceNormal !== undefined &&
                    direction.dot(this._faceNormal) > 0.999
                ) {
                    const ppRes = kernel.solids.pushPullPlanarFace({
                        handle: targetModel.raw,
                        faceId,
                        distance: distance1,
                    });
                    if (!ppRes.ok) throw new Error(ppRes.error.message);
                    return new HandleRef(ppRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                }
                let effectiveDistanceBack = distance2;
                if (this.overlapEpsilon > 0 && distance2 === 0 && distance1 !== 0) {
                    effectiveDistanceBack = distance1 > 0 ? this.overlapEpsilon : -this.overlapEpsilon;
                }
                const extRes = kernel.solids.extrude({
                    profileHandle: profileRef.raw,
                    faceId,
                    direction: [direction.x, direction.y, direction.z],
                    distance: distance1,
                    distanceBack: effectiveDistanceBack,
                    draftAngleRad: race1,
                    capEnds: true,
                });
                if (!extRes.ok) throw new Error(extRes.error.message);
                const extHandle = extRes.value.handle;
                if (targetModel instanceof HandleRef) {
                    const boolRes = opType === gk.OperationType.Union
                        ? kernel.solids.booleanUnion({ target: targetModel.raw, tools: [extHandle] })
                        : opType === gk.OperationType.Intersect
                            ? kernel.solids.booleanIntersect({ target: targetModel.raw, tools: [extHandle] })
                            : kernel.solids.booleanSubtract({ target: targetModel.raw, tools: [extHandle] });
                    kernel.lifecycle.disposeHandle(extHandle);
                    if (!boolRes.ok) throw new Error(boolRes.error.message);
                    return new HandleRef(boolRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                }
                return new HandleRef(extHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return solidRef as unknown as gk.Solid;
        }

        throw new Error('ExtrudeFactory: profile missing SMLib HandleRef');
    }

    get direction(): THREE.Vector3 {
        return new THREE.Vector3(0, 0, 1);
    }

    get originalItem() {
        return this._target.view;
    }
}

export class CurveExtrudeFactory extends AbstractExtrudeFactory {
    get curves(): visual.SpaceInstance<visual.Curve3D>[] { return super.curves }
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        const firstHandle = curves.length > 0 ? this.db.lookupHandle?.(curves[0]) : undefined;
        if (firstHandle !== undefined) {
            super.curves = curves;
            this._direction = new THREE.Vector3(0, 0, 1);
            return;
        }
        super.curves = curves;
        this._direction = new THREE.Vector3(0, 0, 1);
    }

    private _direction!: THREE.Vector3;
    get direction(): THREE.Vector3 { return this._direction }
    set direction(direction: THREE.Vector3) { this._direction = direction }
}

export class FaceExtrudeFactory extends AbstractExtrudeFactory {
    private _normal!: THREE.Vector3;
    override get face() { return super.face }
    override set face(face: visual.Face) {
        super.face = face;
        if (this.kernelProfileHandle !== undefined) {
            this._normal = this._faceNormal ?? new THREE.Vector3(0, 0, 1);
            return;
        }
        this._normal = new THREE.Vector3(0, 0, 1);
    }

    get defaultOperationType() {
        return this.distance1 > 0 ? gk.OperationType.Union : gk.OperationType.Difference;
    }

    get normal(): THREE.Vector3 { return this._normal }
    get center(): THREE.Vector3 { return this._center }
    get direction(): THREE.Vector3 { return this._normal }
    set direction(direction: THREE.Vector3) { this._normal = direction }
}

export class RegionExtrudeFactory extends AbstractExtrudeFactory {
    override get regions() { return super.regions }
    override set regions(regions: visual.PlaneInstance<visual.Region>[]) {
        super.regions = regions;
        if (this.kernelProfileHandle !== undefined) {
            const infoRes = getKernel().queries.getFaceInfo(this.kernelProfileHandle.raw, 1);
            if (infoRes.ok) {
                const n = infoRes.value.normalAtCentroid;
                this._direction = new THREE.Vector3(n[0], n[1], n[2]).normalize();
            } else {
                this._direction = new THREE.Vector3(0, 0, 1);
            }
            return;
        }
        this._direction = new THREE.Vector3(0, 0, 1);
    }

    get defaultOperationType() {
        return this.isSurface ? gk.OperationType.Union : gk.OperationType.Difference
    }

    private _direction!: THREE.Vector3;
    get direction(): THREE.Vector3 { return this._direction }
    set direction(direction: THREE.Vector3) { this._direction = direction }
}

export class PossiblyBooleanExtrudeFactory extends PossiblyBooleanFactory<AbstractExtrudeFactory | MultiExtrudeFactory> implements ExtrudeParams, MultiplyableFactory {
    readonly factories = [this.fantom];

    constructor(readonly bool: MultiBooleanFactory, readonly fantom: AbstractExtrudeFactory | MultiExtrudeFactory) {
        super(bool['db'], bool['materials'], bool['signals']);
    }

    get thickness() { return this.thickness1 }
    set thickness(d: number) {
        this.thickness1 = d;
        this.thickness2 = d;
    }

    @delegate.default(0) distance1!: number;
    @delegate.default(0) distance2!: number;
    @delegate.default(0) race1!: number;
    @delegate.default(0) race2!: number;
    @delegate.default(0) thickness1!: number;
    @delegate.default(0) thickness2!: number;

    @delegate.get center!: THREE.Vector3;
    @delegate.get direction!: THREE.Vector3;

    get defaultOperationType() { return this.fantom.defaultOperationType }

    override async calculate() {
        const useOverlap = this.fantom instanceof FaceExtrudeFactory && !this.newBody && this.targets.length > 0;
        if (useOverlap) (this.fantom as FaceExtrudeFactory).overlapEpsilon = 1e-3;
        try {
            return await super.calculate();
        } finally {
            if (useOverlap) (this.fantom as FaceExtrudeFactory).overlapEpsilon = 0;
        }
    }
}

export class PossiblyBooleanFaceExtrudeFactory extends PossiblyBooleanExtrudeFactory {
    private parentItem!: visual.Solid;
    set face(face: visual.Face) {
        this.parentItem = face.parentItem;
    }
    override get targets(): visual.Solid[] {
        return super.targets;
    }
    override set targets(targets: visual.Solid[]) {
        super.targets = [this.parentItem, ...targets];
    }
}

export class MultiBooleanExtrudeFactory extends MultiGeometryFactory<PossiblyBooleanExtrudeFactory> implements ExtrudeParams {
    constructor(readonly factories: PossiblyBooleanExtrudeFactory[]) {
        super(factories[0]['db'], factories[0]['materials'], factories[0]['signals']);
        if (factories.length === 0) throw new Error('invalid precondition');
    }

    get thickness() { return this.thickness1 }
    set thickness(d: number) {
        this.thickness1 = d;
        this.thickness2 = d;
    }

    @delegate targets!: visual.Solid[];
    @delegate.default(0) distance1!: number;
    @delegate.default(0) distance2!: number;
    @delegate.default(0) race1!: number;
    @delegate.default(0) race2!: number;
    @delegate.default(0) thickness1!: number;
    @delegate.default(0) thickness2!: number;

    @delegate newBody!: boolean;
    @delegate operationType!: gk.OperationType;
    @delegate.some get shouldRemoveOriginalItemOnCommit() { return true }
    @delegate.get isOverlapping!: boolean;

    @delegate.get center!: THREE.Vector3;
    @delegate.get direction!: THREE.Vector3;
}

export class MultiExtrudeFactory extends MultiGeometryFactory<AbstractExtrudeFactory> implements ExtrudeParams {
    constructor(readonly factories: AbstractExtrudeFactory[]) {
        super(factories[0]['db'], factories[0]['materials'], factories[0]['signals']);
        if (factories.length === 0) throw new Error('invalid precondition');
    }

    get thickness() { return this.thickness1 }
    set thickness(d: number) {
        this.thickness1 = d;
        this.thickness2 = d;
    }

    @delegate.default(0) distance1!: number;
    @delegate.default(0) distance2!: number;
    @delegate.default(0) race1!: number;
    @delegate.default(0) race2!: number;
    @delegate.default(0) thickness1!: number;
    @delegate.default(0) thickness2!: number;

    @delegate.get center!: THREE.Vector3;
    @delegate.get direction!: THREE.Vector3;

    get defaultOperationType() { return this.factories[0].defaultOperationType }
}
