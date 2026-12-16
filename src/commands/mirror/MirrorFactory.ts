import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type QuatLike, type Vec3Like } from '../../kernel/index';
import { V3_X, V3_Z, quatFromUnitVectors, v3, v3Add, v3AddScaled, v3ApplyQuat, v3Neg, v3Norm } from '../../kernel/math';
import { delegate } from "../../command/FactoryBuilder";
import { GeometryFactory, NoOpError, PhantomInfo, KernelOperationError } from '../../command/GeometryFactory';
import { MultiGeometryFactory } from "../../command/MultiFactory";
import * as visual from '../../visual_model/VisualModel';

export interface MirrorParams {
    shouldCut: boolean;
    shouldUnion: boolean;
    origin: Vec3Like;
    quaternion: QuatLike;
    normal: Vec3Like;
    plane: visual.Face;
    move: number;
}

export interface MirrorFactoryLike extends GeometryFactory, MirrorParams {
}

// NOTE: This class works with more than just solids, whereas the others don't.
export class MirrorFactory extends GeometryFactory implements MirrorParams {
    origin!: Vec3Like;
    normal!: Vec3Like;
    shouldCut = true;
    shouldUnion = false;
    move = 0;

    private _items!: visual.Item[];
    private _models!: gk.Item[];
    get items() { return this._items }
    set items(items: visual.Item[]) {
        this._items = items;
        this._models = items.map(i => this.db.lookup(i));
    }

    set quaternion(orientation: QuatLike) {
        this.normal = v3ApplyQuat(V3_Z, orientation);
    }

    set plane(face: visual.Face) {
        const solidRef = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                this.origin = v3(...info.value.centroid);
                this.normal = v3Norm(v3(...info.value.normalAtCentroid));
            }
        }
    }

    async calculate() {
        const { origin, normal, move, _models: models } = this;
        if (origin === undefined || normal === undefined) throw new NoOpError();

        const offset = v3AddScaled(origin, normal, move);
        const result: gk.Item[] = [];
        for (const model of models) {
            if ((model as unknown) instanceof HandleRef) {
                const ref = model as unknown as HandleRef;
                const kernel = getKernel();
                const mirroredRef = await getKernelQueue().enqueue(() => {
                    const res = kernel.solids.mirrorHandle({
                        handle: ref.raw,
                        planeOrigin: [offset.x, offset.y, offset.z],
                        planeNormal: [normal.x, normal.y, normal.z],
                    });
                    if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                    return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                });
                result.push(mirroredRef as unknown as gk.Item);
                continue;
            }
            throw new Error("SMLib handle required for MirrorFactory");
        }

        return result;
    }
}

export class SymmetryFactory extends GeometryFactory {
    origin: Vec3Like = v3();
    shouldCut = true;
    shouldUnion = false;
    move = 0;

    quaternion: QuatLike = quatFromUnitVectors(V3_Z, V3_X);

    get normal(): Vec3Like {
        return v3ApplyQuat(V3_Z, this.quaternion);
    }
    set normal(normal: Vec3Like) {
        const n = v3Norm(normal);
        this.quaternion = quatFromUnitVectors({ x: 0, y: 0, z: -1 }, n);
    }

    private model!: gk.Solid;
    private _solid!: visual.Solid;
    get solid(): visual.Solid { return this._solid }
    set solid(solid: visual.Solid | gk.Solid) {
        if (solid instanceof visual.Solid) {
            this._solid = solid;
            this.model = this.db.lookup(solid);
        } else {
            this.model = solid;
        }
    }

    set plane(face: visual.Face) {
        const solidRef = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                this.origin = v3(...info.value.centroid);
                const normal = v3Neg(v3Norm(v3(...info.value.normalAtCentroid)));
                this.quaternion = quatFromUnitVectors(V3_Z, normal);
            }
        }
    }

    private get symmetryPlane() {
        const { origin, quaternion, move } = this;
        const offsetOrigin = v3Add(v3ApplyQuat({ x: 0, y: 0, z: move / 2 }, quaternion), origin);
        const keepNormal = v3Norm(v3ApplyQuat(V3_Z, quaternion));
        return { offsetOrigin, keepNormal };
    }

    async calculate() {
        const { shouldCut, shouldUnion, model } = this;
        if ((model as unknown) instanceof HandleRef) {
            const solidRef = model as unknown as HandleRef;
            const { offsetOrigin, keepNormal } = this.symmetryPlane;
            const kernel = getKernel();
            return getKernelQueue().enqueue(() => {
                const res = kernel.solids.symmetryMirrorSolid({
                    handle: solidRef.raw,
                    planeOrigin: [offsetOrigin.x, offsetOrigin.y, offsetOrigin.z],
                    planeNormal: [keepNormal.x, keepNormal.y, keepNormal.z],
                    clipHalfSpace: shouldCut,
                    unionResult: shouldUnion,
                });
                if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                return res.value.map(o => new HandleRef(o.handle, (raw) => { kernel.lifecycle.disposeHandle(raw); }) as unknown as gk.Solid);
            });
        }
        throw new Error("SMLib handle required for SymmetryFactory");
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        return [];
    }

    get shouldHideOriginalItemDuringUpdate(): boolean {
        return this.shouldCut || this.shouldUnion;
    }

    get shouldRemoveOriginalItemOnCommit(): boolean {
        return this.shouldCut || this.shouldUnion;
    }

    async doUpdate(abortEarly: () => boolean) {
        const { solid, model } = this;
        if ((model as unknown) instanceof HandleRef) {
            const solidRef = model as unknown as HandleRef;
            const { offsetOrigin, keepNormal } = this.symmetryPlane;
            const kernel = getKernel();
            try {
                const previewRef = await getKernelQueue().enqueue(() => {
                    const res = kernel.solids.symmetryMirrorSolid({
                        handle: solidRef.raw,
                        planeOrigin: [offsetOrigin.x, offsetOrigin.y, offsetOrigin.z],
                        planeNormal: [keepNormal.x, keepNormal.y, keepNormal.z],
                        clipHalfSpace: this.shouldCut,
                        unionResult: true,
                    });
                    if (!res.ok || res.value.length === 0) throw new KernelOperationError(res.ok ? 'Empty symmetry result' : res.error.message, res.ok ? 'DEGENERATE_GEOMETRY' : res.error.code);
                    for (let i = 1; i < res.value.length; i++) {
                        kernel.lifecycle.disposeHandle(res.value[i].handle);
                    }
                    return new HandleRef(res.value[0].handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                });
                const temp = await this.db.replaceWithTemporaryItem(solid, previewRef as unknown as gk.Solid);
                this.cleanupTemps();
                return this.temps = this.showTemps([temp]);
            } catch {
                this.cleanupTemps();
                return [];
            }
        }

        return [];
    }

    get originalItem() { return this.solid }

    toJSON() {
        return {
            dataType: 'SymmetryFactory',
            params: {
                origin: this.origin,
                move: this.move,
                quaternion: this.quaternion,
                shouldCut: this.shouldCut,
                shouldUnion: this.shouldUnion,
            },
        }
    }

    fromJSON(json: any) {
        this.origin = { x: json.origin.x ?? 0, y: json.origin.y ?? 0, z: json.origin.z ?? 0 };
        this.quaternion = {
            x: json.quaternion.x ?? json.quaternion._x ?? 0,
            y: json.quaternion.y ?? json.quaternion._y ?? 0,
            z: json.quaternion.z ?? json.quaternion._z ?? 0,
            w: json.quaternion.w ?? json.quaternion._w ?? 1,
        };
        this.move = json.move;
        this.shouldCut = json.shouldCut;
        this.shouldUnion = json.shouldUnion;
    }
}

export class MultiSymmetryFactory extends MultiGeometryFactory<SymmetryFactory> implements MirrorParams {
    get items() { return this.solids }
    private _solids!: visual.Solid[];
    get solids() { return this._solids }
    set solids(solids: visual.Solid[]) {
        this._solids = solids;
        const factories = [];
        for (const solid of solids) {
            const factory = new SymmetryFactory(this.db, this.materials, this.signals);
            factory.solid = solid;
            factories.push(factory);
        }
        this.factories = factories;
    }

    @delegate.get normal!: Vec3Like;
    @delegate.get origin!: Vec3Like;

    @delegate move!: number;
    @delegate.default(true) shouldCut!: boolean;
    @delegate.default(false) shouldUnion!: boolean;
    @delegate quaternion!: QuatLike;
    @delegate plane!: visual.Face;

    get shouldHideOriginalItemDuringUpdate() { return this.shouldCut || this.shouldUnion }
    get shouldRemoveOriginalItemOnCommit() { return this.shouldCut || this.shouldUnion }
}
