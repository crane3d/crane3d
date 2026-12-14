import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { composeMainName, decomposeMainName, vec2vec } from '../../util/Conversion';
import { GeometryFactory, NoOpError } from '../../command/GeometryFactory';
import { MoveParams } from '../translate/TranslateItemFactory';

export interface FilletFaceParams {
    distance: number;
    faces: visual.Face[];
}

export abstract class ModifyFaceFactory extends GeometryFactory {
    protected abstract operationType: gk.ModifyingType;
    direction = new THREE.Vector3();

    private _names?: gk.SNameMaker;
    protected get names(): gk.SNameMaker {
        return this._names ??= new gk.SNameMaker(composeMainName(gk.CreatorType.FaceModifiedSolid, this.db.version), gk.ESides.SideNone, 0);
    }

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
        const { solidModel, facesModel, direction } = this;
        if ((solidModel as unknown) instanceof HandleRef) {
            const solidRef = solidModel as unknown as HandleRef;
            const kernel = getKernel();
            const faceIds = this.faceTopologyIds;
            const opType = this.operationType;

            if (opType === gk.ModifyingType.Purify || opType === gk.ModifyingType.Remove) {
                const resRef = await getKernelQueue().enqueue(() => {
                    const res = kernel.solids.removeFillet({ handle: solidRef.raw, faceIds });
                    if (!res.ok) throw new Error(res.error.message);
                    return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                });
                return resRef as unknown as gk.Solid;
            }

            if (direction.manhattanLength() < 1e-4) {
                throw new NoOpError();
            }

            const resRef = await getKernelQueue().enqueue(() => {
                if (faceIds.length === 0) {
                    const dist = direction.x !== 0 ? direction.x : direction.length();
                    const res = kernel.solids.offsetBrep({ handle: solidRef.raw, distance: dist });
                    if (!res.ok) throw new Error(res.error.message);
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
                    if (!res.ok) throw new Error(res.error.message);
                    currentHandle = res.value.handle;
                    ownedCurrent = true;
                }
                return new HandleRef(currentHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return resRef as unknown as gk.Solid;
        }
        if (direction.manhattanLength() < 10e-4) {
            if (this.operationType === gk.ModifyingType.Action ||
                this.operationType === gk.ModifyingType.Offset ||
                this.operationType === gk.ModifyingType.Fillet) {
                throw new NoOpError();
            }
        }

        const params = new gk.ModifyValues();
        params.way = this.operationType;
        params.direction = vec2vec(direction);
        const result = await gk.ActionDirect.FaceModifiedSolid_async(solidModel, gk.CopyMode.Copy, params, facesModel, this.names);
        return result;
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
    pivot = new THREE.Vector3();
    set move(direction: THREE.Vector3) {
        this.direction = direction;
    }
}

export class FilletFaceFactory extends ModifyFaceFactory implements FilletFaceParams {
    areFilletOrChamferFaces(faces: visual.Face[] | gk.Face[]): boolean {
        const models = this.models(faces);
        return gk.Action.FindFilletFaces(models, 10e-3).length == models.length;
    }

    areFilletFaces(faces: visual.Face[] | gk.Face[]): boolean {
        const models = this.models(faces);
        for (const model of models) {
            const [type] = decomposeMainName(model.GetMainName());
            if (type != gk.CreatorType.FilletSolid) return false;
        }
        return this.areFilletOrChamferFaces(faces);
    }

    private models(faces: visual.Face[] | gk.Face[]): gk.Face[] {
        if (faces.length === 0) return [];
        if (faces[0] instanceof visual.Face) {
            return faces.map(f => this.db.lookupTopologyItem(f as visual.Face));
        } else {
            return faces as gk.Face[];
        }
    }

    operationType = gk.ModifyingType.Fillet;
    set distance(d: number) { this.direction = new THREE.Vector3(d, 0, 0) }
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
    direction = new THREE.Vector3();

    private _names?: gk.SNameMaker;
    protected get names(): gk.SNameMaker {
        return this._names ??= new gk.SNameMaker(composeMainName(gk.CreatorType.FaceModifiedSolid, this.db.version), gk.ESides.SideNone, 0);
    }

    private _solid!: visual.Solid;
    protected solidModel!: gk.Solid;
    get solid() { return this._solid }
    set solid(obj: visual.Solid) {
        this._solid = obj;
        this.solidModel = this.db.lookup(this.solid);
    }

    private _edges = new Array<visual.CurveEdge>();
    protected edgesModel!: gk.CurveEdge[];
    get edges() { return this._edges }
    set edges(edges: visual.CurveEdge[]) {
        this._edges = edges;

        const edgesModel = [];
        for (const edge of edges) {
            const model = this.db.lookupTopologyItem(edge);
            edgesModel.push(model);
        }
        this.edgesModel = edgesModel;
    }

    async calculate() {
        const { solidModel, edgesModel, direction } = this;

        const params = new gk.ModifyValues();
        params.way = gk.ModifyingType.Merger;
        params.direction = new gk.Vector3D(1, 0, 0);
        const result = await gk.ActionDirect.EdgeModifiedSolid_async(solidModel, gk.CopyMode.Copy, params, edgesModel, this.names);
        return result;
    }

    get originalItem() { return this.solid }
}
