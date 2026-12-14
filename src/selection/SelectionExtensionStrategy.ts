import { getKernel } from "../kernel";
import { DatabaseLike } from "../editor/DatabaseLike";
import { Intersectable } from "../visual_model/Intersectable";
import * as visual from '../visual_model/VisualModel';

export class SelectionExtensionStrategy {
    constructor(protected readonly db: DatabaseLike) { }

    extendEdge(edge: visual.CurveEdge, hint: ReadonlySet<Intersectable>): visual.CurveEdge[] {
        const parentItem = edge.parentItem;
        const simpleName = parentItem.simpleName;
        const handle = this.db.lookupHandle?.(parentItem);
        if (!handle) return [];

        const kernel = getKernel();
        const edgeInfo = kernel.queries.getEdgeInfo(handle.raw, edge.index);
        if (!edgeInfo.ok || edgeInfo.value.adjacentFaceIds.length === 0) return [];

        let chosenFaceId = edgeInfo.value.adjacentFaceIds[0];
        for (const faceId of edgeInfo.value.adjacentFaceIds) {
            const name = visual.Face.simpleName(simpleName, faceId);
            if (!this.db.hasTopologyItem(name)) continue;
            const views = this.db.lookupTopologyItemById(name).views;
            for (const view of views) {
                if (hint.has(view)) {
                    chosenFaceId = faceId;
                    break;
                }
            }
        }

        const result: visual.CurveEdge[] = [];
        for (const edgeView of parentItem.edges) {
            const info = kernel.queries.getEdgeInfo(handle.raw, edgeView.index);
            if (info.ok && info.value.adjacentFaceIds.includes(chosenFaceId)) {
                result.push(edgeView);
            }
        }
        return result;
    }
}
