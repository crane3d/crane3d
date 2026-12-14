import * as gk from '../../kernel/kernel';
import { composeMainName, unit } from "../../util/Conversion";
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory } from '../../command/GeometryFactory';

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
    private model!: gk.Solid;
    set solid(solid: visual.Solid) {
        this._solid = solid;
        this.model = this.db.lookup(solid);
    }

    private _faces!: visual.Face[];
    private faceModels!: gk.Face[];
    set faces(faces: visual.Face[]) {
        this._faces = faces;
        this.faceModels = faces.map(face => this.db.lookupTopologyItem(face));
        this.solid = faces[0].parentItem;
    }

    private curveEdges!: gk.CurveEdge[];
    private _edges!: visual.CurveEdge[];
    set edges(edges: visual.CurveEdge[]) {
        const curveEdges = [];
        for (const edge of edges) {
            const model = this.db.lookupTopologyItem(edge) as gk.CurveEdge;
            curveEdges.push(model);
        }
        this.curveEdges = curveEdges;
        this._edges = edges;
    }

    async calculate() {
        const { model: solid, faceModels: faces, distance, type, lateralKind } = this;
        let { curveEdges: edges, } = this;

        const offsetParams = new gk.SweptValues();
        offsetParams.shellClosed = false;
        const offsetNames = new gk.SNameMaker(composeMainName(gk.CreatorType.ExtensionShell, this.db.version), gk.ESides.SideNone, 0);
        const offset = await gk.ActionShell.OffsetShell_async(solid, gk.CopyMode.Copy, faces, true, offsetParams, offsetNames, true);

        // if (edges.length === 0) {
            edges = offset.GetShell()!.GetBoundaryEdges()
        // }

        const params = new gk.ExtensionValues();
        params.InitByDistance(type, lateralKind, new gk.Vector3D(0, 0, 0), unit(distance));
        const extensionNames = new gk.SNameMaker(composeMainName(gk.CreatorType.ExtensionShell, this.db.version), gk.ESides.SideNone, 0);
        return gk.ActionShell.ExtensionShell_async(offset, gk.CopyMode.Copy, offset.GetFace(0)!, edges, params, extensionNames);
    }
}
