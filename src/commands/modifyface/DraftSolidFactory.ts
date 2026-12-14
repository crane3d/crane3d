import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { composeMainName, point2point, vec2vec } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory } from '../../command/GeometryFactory';
import { RotateFactoryLike } from '../translate/TranslateItemFactory';
import { TemporaryObject } from '../../editor/DatabaseLike';

export class DraftSolidFactory extends GeometryFactory implements RotateFactoryLike {
    angle!: number;
    pivot!: THREE.Vector3;
    axis = new THREE.Vector3(1, 0, 0);
    normal!: THREE.Vector3;

    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    private _names?: gk.SNameMaker;
    private get names(): gk.SNameMaker {
        if (!this._names) this._names = new gk.SNameMaker(composeMainName(gk.CreatorType.DraftSolid, this.db.version), gk.ESides.SideNone, 0);
        return this._names;
    }

    private _solid!: visual.Solid;
    private solidModel!: gk.Solid;
    get solid() { return this._solid }
    set solid(obj: visual.Solid) {
        this._solid = obj;
        this.solidModel = this.db.lookup(this.solid);
    }

    private _faces = new Array<visual.Face>();
    protected facesModel!: gk.Face[];
    get faces() { return this._faces }
    protected faceTopologyIds: number[] = [];
    set faces(faces: visual.Face[]) {
        this._faces = faces;
        this.faceTopologyIds = faces.map(f => f.index);
        if ((this.solidModel as unknown) instanceof HandleRef) {
            this.facesModel = [];
            return;
        }
        const facesModel = [];
        for (const face of faces) {
            const model = this.db.lookupTopologyItem(face);
            facesModel.push(model);
        }
        this.facesModel = facesModel;
    }

    private readonly z = new THREE.Vector3();
    private readonly x = new THREE.Vector3();
    async calculate() {
        const { solidModel: solid, facesModel: faces, pivot, axis, angle, normal, x, z } = this;
        if ((solid as unknown) instanceof HandleRef) {
            const solidRef = solid as unknown as HandleRef;
            const kernel = getKernel();
            const resRef = await getKernelQueue().enqueue(() => {
                const cloned = kernel.lifecycle.cloneHandle(solidRef.raw);
                if (!cloned.ok) throw new Error(cloned.error.message);
                return new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return resRef as unknown as gk.Solid;
        }

        z.crossVectors(axis, normal);
        x.crossVectors(z, axis);
        const placement = new gk.Placement3D(point2point(pivot), vec2vec(z, 1), vec2vec(x, 1), false);

        const { names } = this;
        return await gk.ActionSolid.DraftSolid_async(solid, gk.CopyMode.Copy, placement, angle, faces, gk.FacePropagation.All, false, names);
    }

    protected get originalItem() { return this.solid }

    private _phantom?: TemporaryObject;
    async showPhantoms() {
        const phantom = await this.db.addPhantom(this.solidModel, { mesh: mesh_blue, line: this.materials.lineDashed() });
        phantom.show();
        this._phantom = phantom;
    }

    protected cleanupTemps() {
        super.cleanupTemps();
        this._phantom?.cancel();
    }
}

const mesh_blue = new THREE.MeshBasicMaterial();
mesh_blue.color.setHex(0xff00ff);
mesh_blue.opacity = 0.01;
mesh_blue.transparent = true;
mesh_blue.fog = false;
mesh_blue.polygonOffset = true;
mesh_blue.polygonOffsetFactor = 0.1;
mesh_blue.polygonOffsetUnits = 1;
