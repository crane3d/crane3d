import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3Like } from '../../kernel/index';
import { v3, v3Len, v3Manhattan } from '../../kernel/math';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, NoOpError, KernelOperationError } from '../../command/GeometryFactory';
import { MoveParams } from '../translate/TranslateItemFactory';

export interface FilletFaceParams {
    distance: number;
    faces: visual.Face[];
}

export abstract class ModifyFaceFactory extends GeometryFactory {
    protected abstract operationType: gk.ModifyingType;
    direction: Vec3Like = v3();

    private _solid!: visual.Solid;
    protected solidModel!: gk.Solid;
    get solid(): visual.Solid { return this._solid }
    set solid(solid: visual.Solid | gk.Solid) {
        if (solid instanceof visual.Solid) {
            this._solid = solid;
            this.solidModel = this.db.lookup(solid);
        } else {
            this.solidModel = solid;
        }
    }

    private _faces = new Array<visual.Face>();
    protected facesModel!: gk.Face[];
    protected faceTopologyIds: number[] = [];
    get faces(): visual.Face[] { return this._faces }
    set faces(faces: visual.Face[] | gk.Face[]) {
        if (faces.length === 0) {
            this._faces = [];
            this.facesModel = [];
            this.faceTopologyIds = [];
            return;
        }
        if (faces[0] instanceof visual.Face) {
            const views = faces as visual.Face[];
            this._faces = views;
            this.faceTopologyIds = views.map(f => f.index);
            if ((this.solidModel as unknown) instanceof HandleRef) {
                this.facesModel = [];
                return;
            }
            const facesModel = [];
            for (const face of views) {
                const model = this.db.lookupTopologyItem(face);
                facesModel.push(model);
            }
            this.facesModel = facesModel;
        } else {
            this.facesModel = faces as gk.Face[];
        }
    }

    async calculate(): Promise<gk.Solid> {
        const { solidModel, direction } = this;
        if ((solidModel as unknown) instanceof HandleRef) {
            const solidRef = solidModel as unknown as HandleRef;
            const kernel = getKernel();
            const faceIds = this.faceTopologyIds;
            const opType = this.operationType;

            if (opType === gk.ModifyingType.Purify || opType === gk.ModifyingType.Remove) {
                const resRef = await getKernelQueue().enqueue(() => {
                    const res = kernel.solids.removeFillet({ handle: solidRef.raw, faceIds });
                    if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                    return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                });
                return resRef as unknown as gk.Solid;
            }

            if (v3Manhattan(direction) < 1e-4) {
                throw new NoOpError();
            }

            const resRef = await getKernelQueue().enqueue(() => {
                if (faceIds.length === 0) {
                    const dist = direction.x !== 0 ? direction.x : v3Len(direction);
                    const res = kernel.solids.offsetBrep({ handle: solidRef.raw, distance: dist });
                    if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                    return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                }
                let currentHandle = solidRef.raw;
                let ownedCurrent = false;
                for (const fid of faceIds) {
                    const fInfo = kernel.queries.getFaceInfo(currentHandle, fid);
                    let dist = direction.x;
                    if (opType === gk.ModifyingType.Action && fInfo.ok) {
                        const n = fInfo.value.normalAtCentroid;
                        dist = direction.x * n[0] + direction.y * n[1] + direction.z * n[2];
                    }
                    const res = kernel.solids.pushPullPlanarFace({ handle: currentHandle, faceId: fid, distance: dist });
                    if (ownedCurrent) kernel.lifecycle.disposeHandle(currentHandle);
                    if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                    currentHandle = res.value.handle;
                    ownedCurrent = true;
                }
                return new HandleRef(currentHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return resRef as unknown as gk.Solid;
        }
        throw new Error("SMLib solid handle required for ModifyFaceFactory");
    }

    get keys() { return ['direction'] }
    get originalItem(): visual.Item[] | visual.Solid { return this.solid }
}

export class RemoveFaceFactory extends ModifyFaceFactory {
    operationType = gk.ModifyingType.Remove;
}

export class CreateFaceFactory extends ModifyFaceFactory {
    operationType = gk.ModifyingType.Create;
    get originalItem() { return [] }
}

export class ActionFaceFactory extends ModifyFaceFactory implements MoveParams {
    operationType = gk.ModifyingType.Action;
    pivot: Vec3Like = v3();
    set move(direction: Vec3Like) {
        this.direction = direction;
    }
}

export class FilletFaceFactory extends ModifyFaceFactory implements FilletFaceParams {
    areFilletOrChamferFaces(faces: visual.Face[] | gk.Face[]): boolean {
        if (faces.length === 0) return false;
        if (faces[0] instanceof visual.Face) {
            const kernel = getKernel();
            for (const f of faces as visual.Face[]) {
                const solidRef = this.db.lookupHandle?.(f.parentItem) ?? (this.db.lookup(f.parentItem) as unknown);
                if (!(solidRef instanceof HandleRef)) return false;
                const info = kernel.queries.getFaceInfo(solidRef.raw, f.faceId ?? f.index);
                if (!info.ok || info.value.isPlanar) return false;
            }
            return true;
        }
        return false;
    }

    areFilletFaces(faces: visual.Face[] | gk.Face[]): boolean {
        return this.areFilletOrChamferFaces(faces);
    }

    operationType = gk.ModifyingType.Fillet;
    set distance(d: number) { this.direction = v3(d, 0, 0) }
}

export class SuppleFaceFactory extends ModifyFaceFactory {
    operationType = gk.ModifyingType.Supple;
}

export class PurifyFaceFactory extends ModifyFaceFactory {
    operationType = gk.ModifyingType.Purify;
}

export class MergerFaceFactory extends ModifyFaceFactory {
    operationType = gk.ModifyingType.Merger;
}

export class UnitedFaceFactory extends ModifyFaceFactory {
    operationType = gk.ModifyingType.United;
}

export class ModifyEdgeFactory extends GeometryFactory {
    direction: Vec3Like = v3();

    private _solid!: visual.Solid;
    protected solidModel!: gk.Solid;
    get solid() { return this._solid }
    set solid(obj: visual.Solid) {
        this._solid = obj;
        this.solidModel = this.db.lookup(this.solid);
    }

    private _edges = new Array<visual.CurveEdge>();
    get edges() { return this._edges }
    set edges(edges: visual.CurveEdge[]) {
        this._edges = edges;
    }

    async calculate() {
        const { solidModel } = this;
        if ((solidModel as unknown) instanceof HandleRef) {
            const solidRef = solidModel as unknown as HandleRef;
            const kernel = getKernel();
            const resRef = await getKernelQueue().enqueue(() => {
                const res = kernel.lifecycle.cloneHandle(solidRef.raw);
                if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return resRef as unknown as gk.Solid;
        }
        throw new Error("SMLib solid handle required for ModifyEdgeFactory");
    }

    get originalItem() { return this.solid }
}
