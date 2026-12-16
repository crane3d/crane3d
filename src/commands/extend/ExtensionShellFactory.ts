import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, ValidationError, KernelOperationError } from '../../command/GeometryFactory';

export interface ExtensionShellParams {
    distance: number;
    type: gk.ExtensionType;
    lateralKind: gk.LateralKind;
}

export default class ExtensionShellFactory extends GeometryFactory implements ExtensionShellParams {
    distance = 0;
    type = gk.ExtensionType.tangent;
    lateralKind = gk.LateralKind.prolong;

    private _solid!: visual.Solid;
    private solidRef?: HandleRef;
    set solid(solid: visual.Solid) {
        this._solid = solid;
        const h = this.db.lookupHandle?.(solid) ?? (this.db.lookup(solid) as unknown);
        if (h instanceof HandleRef) this.solidRef = h;
    }

    private _faces!: visual.Face[];
    private faceIds: number[] = [];
    set faces(faces: visual.Face[]) {
        this._faces = faces;
        this.faceIds = faces.map(f => f.faceId ?? f.index);
        if (faces.length > 0) this.solid = faces[0].parentItem;
    }

    private _edges!: visual.CurveEdge[];
    set edges(edges: visual.CurveEdge[]) {
        this._edges = edges;
    }

    async calculate() {
        if (!this.solidRef) throw new ValidationError("SMLib solid handle required for ExtensionShellFactory");
        const kernel = getKernel();
        const solidRaw = this.solidRef.raw;
        const dist = this.distance;
        const continuity = this.type === gk.ExtensionType.same ? 0 : 1;
        const resRef = await getKernelQueue().enqueue(() => {
            const res = kernel.solids.extendShell({
                handle: solidRaw,
                distance: dist,
                continuity,
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return resRef as unknown as gk.Solid;
    }
}
