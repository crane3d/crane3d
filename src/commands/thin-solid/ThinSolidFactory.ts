import * as gk from '../../kernel/kernel';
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
    protected solidModel!: gk.Solid;
    get solid() { return this._solid }
    set solid(obj: visual.Solid) {
        this._solid = obj;
        this.solidModel = this.db.lookup(this.solid);
    }

    protected facesModel: gk.Face[] = [];
    protected openFaceIds: number[] = [];
    set faces(faces: visual.Face[] | gk.Face[]) {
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
            this.facesModel = faces as gk.Face[];
        }
    }

    thickness1 = 0;
    thickness2 = 0;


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
            return resRef as unknown as gk.Solid;
        }
        throw new Error('ThinSolidFactory: solid missing SMLib HandleRef');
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
        const excluded = new Set(faces.map(f => f.index));
        const kept: visual.Face[] = [];
        for (const f of this.thinSolid.solid.faces) {
            if (!excluded.has(f.index)) kept.push(f);
        }
        this.thinSolid.faces = kept;
    }

    calculate() {
        return this.thinSolid.calculate();
    }

}