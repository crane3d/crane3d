import * as cmd from "../command/Command";
import { getKernel } from "../kernel";
import { DatabaseLike } from "../editor/DatabaseLike";
import * as visual from '../visual_model/VisualModel';
import { ChangeSelectionModifier } from './ChangeSelectionExecutor';
import { HasSelectedAndHovered } from './SelectionDatabase';
import { SelectionMode } from './SelectionModeSet';


export class SelectionConversionStrategy {
    constructor(
        private readonly selection: HasSelectedAndHovered,
        private readonly db: DatabaseLike
    ) { }

    convert(to: SelectionMode, modifier: ChangeSelectionModifier) {
        const { selection: { selected }, db } = this;
        switch (to) {
            case SelectionMode.CurveEdge:
                for (const view of selected.faces) {
                    this.face2edge(view);
                }
                for (const view of selected.solids) {
                    this.solid2edge(view);
                }
                break;
            case SelectionMode.Face:
                for (const view of selected.edges) {
                    this.edge2face(view);
                }
                for (const view of selected.solids) {
                    this.solid2face(view);
                }
                break;
            case SelectionMode.Solid:
                for (const view of selected.edges) {
                    this.edge2solid(view);
                }
                for (const view of selected.faces) {
                    this.face2solid(view);
                }
        }
    }

    face2solid(view: visual.Face) {
        const { selection: { selected }, db } = this;
        selected.addSolid(view.parentItem);
        selected.removeFace(view);
    }

    edge2solid(view: visual.CurveEdge) {
        const { selection: { selected }, db } = this;
        selected.addSolid(view.parentItem);
        selected.removeEdge(view);
    }

    solid2face(view: visual.Solid) {
        const { selection: { selected }, db } = this;
        for (const faceView of view.faces) {
            selected.addFace(faceView);
        }
        selected.removeSolid(view);
    }

    edge2face(view: visual.CurveEdge) {
        const { selection: { selected }, db } = this;
        const parentView = view.parentItem;
        const parentId = parentView.simpleName;
        const handle = db.lookupHandle?.(parentView);
        if (handle) {
            const edgeInfo = getKernel().queries.getEdgeInfo(handle.raw, view.index);
            if (edgeInfo.ok) {
                for (const faceId of edgeInfo.value.adjacentFaceIds) {
                    const id = visual.Face.simpleName(parentId, faceId);
                    if (!db.hasTopologyItem(id)) continue;
                    const info = db.lookupTopologyItemById(id);
                    const faceView = [...info.views][0] as visual.Face;
                    if (faceView) selected.addFace(faceView);
                }
            }
        }
        selected.removeEdge(view);
    }

    private solid2edge(view: visual.Solid) {
        const { selection: { selected }, db } = this;
        for (const edgeView of view.edges) {
            selected.addEdge(edgeView);
        }
        selected.removeSolid(view);
    }

    private face2edge(view: visual.Face) {
        const { selection: { selected }, db } = this;
        const parentView = view.parentItem;
        const handle = db.lookupHandle?.(parentView);
        if (handle) {
            const kernel = getKernel();
            for (const edgeView of parentView.edges) {
                const edgeInfo = kernel.queries.getEdgeInfo(handle.raw, edgeView.index);
                if (edgeInfo.ok && edgeInfo.value.adjacentFaceIds.includes(view.index)) {
                    selected.addEdge(edgeView);
                }
            }
        }
        selected.removeFace(view);
    }
}
export class ConvertCommand extends cmd.CommandLike {
    constructor(
        editor: cmd.EditorLike,
        private readonly mode: SelectionMode
    ) {
        super(editor);
    }

    async execute(): Promise<void> {
        const { mode } = this;
        this.editor.changeSelection.onConvert(mode, ChangeSelectionModifier.Replace);
    }
}
