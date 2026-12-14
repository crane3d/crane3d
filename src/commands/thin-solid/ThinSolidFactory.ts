import * as c3d from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { composeMainName, unit } from '../../util/Conversion';
import { GeometryFactory } from '../../command/GeometryFactory';

export interface ThinSolidParams {
    thickness1: number;
    thickness2: number;
}

export class ThinSolidFactory extends GeometryFactory implements ThinSolidParams {
    private _solid!: visual.Solid;
    protected solidModel!: c3d.Solid;
    get solid() { return this._solid }
    set solid(obj: visual.Solid) {
        this._solid = obj;
        this.solidModel = this.db.lookup(this.solid);
    }

    protected facesModel: c3d.Face[] = [];
    protected openFaceIds: number[] = [];
    set faces(faces: visual.Face[] | c3d.Face[]) {
        if (faces.length === 0) {
            this.facesModel = [];
            this.openFaceIds = [];
        } else if (faces[0] instanceof visual.Face) {
            this.openFaceIds = (faces as visual.Face[]).map(f => f.index);
            if ((this.solidModel as unknown) instanceof HandleRef) {
                this.facesModel = [];
                return;
            }
            const facesModel = [];
            for (const face of faces as visual.Face[]) {
                const model = this.db.lookupTopologyItem(face);
                facesModel.push(model);
            }
            this.facesModel = facesModel;
        } else {
            this.facesModel = faces as c3d.Face[];
        }
    }

    thickness1 = 0;
    thickness2 = 0;

    protected names = new c3d.SNameMaker(composeMainName(c3d.CreatorType.ThinShellCreator, this.db.version), c3d.ESides.SideNone, 0);

    async calculate() {
        if ((this.solidModel as unknown) instanceof HandleRef) {
            const solidRef = this.solidModel as unknown as HandleRef;
            const kernel = getKernel();
            const thickness = this.thickness1 !== 0 ? this.thickness1 : -this.thickness2;
            const openFaceIds = this.openFaceIds;
            const resRef = await getKernelQueue().enqueue(() => {
                const res = kernel.solids.shellSolid({ handle: solidRef.raw, openFaceIds, thickness });
                if (!res.ok) {
                    const err: Error & { code?: string; failingTopologyIds?: number[] } = new Error(res.error.message);
                    err.code = res.error.code;
                    err.failingTopologyIds = res.error.failingTopologyIds;
                    throw err;
                }
                return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return resRef as unknown as c3d.Solid;
        }
        const { solidModel, facesModel, names, thickness1, thickness2 } = this;

        const params = new c3d.SweptValues();
        params.thickness1 = unit(thickness1);
        params.thickness2 = unit(thickness2);
        params.shellClosed = true;
        return c3d.ActionSolid.ThinSolid_async(solidModel, c3d.CopyMode.Copy, facesModel, [], [], params, names, true);
    }

    get originalItem() {
        return this.solid;
    }
}

export class ThickFaceFactory extends GeometryFactory implements ThinSolidParams {
    private readonly thinSolid = new ThinSolidFactory(this.db, this.materials, this.signals);
    set solid(solid: visual.Solid) {
        this.thinSolid.solid = solid;
    }

    set thickness1(thickness1: number) { this.thinSolid.thickness1 = thickness1 }
    set thickness2(thickness2: number) { this.thinSolid.thickness2 = thickness2 }

    set faces(faces: visual.Face[]) {
        const solid = this.db.lookup(this.thinSolid.solid);
        const models = solid.GetFaces();
        const map = new Map<number, c3d.Face>(models.entries());
        for (const face of faces) {
            map.delete(face.index);
        }
        this.thinSolid.faces = [...map.values()];
    }

    calculate() {
        return this.thinSolid.calculate();
    }

}
