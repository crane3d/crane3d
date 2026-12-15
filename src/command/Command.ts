import _ from "underscore-plus";
import CommandRegistry from "../components/atom/CommandRegistry";
import { Viewport } from "../components/viewport/Viewport";
import { CrossPointDatabase } from "../editor/curves/CrossPointDatabase";
import { PlanarCurveDatabase } from "../editor/curves/PlanarCurveDatabase";
import { EditorSignals } from "../editor/EditorSignals";
import { Agent, DatabaseLike } from "../editor/DatabaseLike";
import LayerManager from "../editor/LayerManager";
import MaterialDatabase from "../editor/MaterialDatabase";
import { SnapManager } from "../editor/snaps/SnapManager";
import { ChangeSelectionExecutor } from "../selection/ChangeSelectionExecutor";
import { HasSelectedAndHovered } from "../selection/SelectionDatabase";
import { CancellableRegistor } from "../util/CancellableRegistor";
import { Helpers } from "../util/Helpers";
import { RenderedSceneBuilder } from "../visual_model/RenderedSceneBuilder";
import { GizmoMaterialDatabase } from "./GizmoMaterials";
import { Scene } from "../editor/Scene";
import { ImporterExporter } from "../editor/ImporterExporter";
import { Outliner } from "../components/outliner/Outliner";
import { getKernel, HandleRef, type RawHandle, type Vec3Like } from "../kernel/index";
import * as visual from "../visual_model/VisualModel";
import { Empty } from "../editor/Empties";

/**
 * Commands have two responsibilities. They are usually a step-by-step interactive workflow for geometrical
 * operations, like creating a cylinder. But they also encapsulate any state change that needs to be atomic,
 * for the purposes of UNDO. Thus, selection changes are also commands.
 * 
 * For the most part, a Command is a user-friendly wrapper around a Factory. The factory actually creates 
 * geometrical objects and adds them to the database. Whereas the Command shows the users a dialog box,
 * interactive gizmos, etc. While the user interacts with the gizmo or dialog fields, the factory is
 * "updated". When the user is finished the factory is "committed".
 * 
 * Commands can be written such that they complete immediately after the user's first interaction
 * (as in the Move command), or they can stick around allowing the user to refine values and finish
 * only when the user clicks "ok" (as in the Fillet command).
 * 
 * A key implementation detail of Commands is that they have "resources". Resources include gizmos, dialogs,
 * and factories. A resource represents something that can be "finished" or "cancelled." Modeling all of
 * these objects as resources makes it easy to clean-up a command when finishing or cancelling. Because
 * most resources deal with Promises, it's important to make sure all exceptions are handled. Normally,
 * `await gizmo.execute()` is most natural, but for more complicated commands, `await this.finished` is
 * an option.
 */

export interface EditorLike {
    db: DatabaseLike,
    curves: PlanarCurveDatabase,
    signals: EditorSignals,
    materials: MaterialDatabase,
    viewports: Iterable<Viewport>,
    outliners: Iterable<Outliner>,
    snaps: SnapManager,
    helpers: Helpers,
    registry: CommandRegistry,
    selection: HasSelectedAndHovered,
    gizmos: GizmoMaterialDatabase,
    changeSelection: ChangeSelectionExecutor,
    layers: LayerManager,
    activeViewport?: Viewport,
    enqueue(command: Command, interrupt?: boolean): Promise<void>,
    crosses: CrossPointDatabase,
    keymaps: AtomKeymap.KeymapManager,
    highlighter: RenderedSceneBuilder,
    scene: Scene,
    importer: ImporterExporter,
}

export default abstract class Command extends CancellableRegistor {
    static get title() { return this.name.replace(/Command/, '') }
    static get identifier() { return _.dasherize(this.title) }

    get title() { return this.constructor.name.replace(/Command/, '') }
    get identifier() { return _.dasherize(this.title) }
    get pretty() { return _.undasherize(this.identifier) }

    remember: boolean = true;
    agent: Agent = 'automatic';

    constructor(protected readonly editor: EditorLike) {
        super();
    }

    abstract execute(): Promise<void>;

    shouldAddToHistory(selectionChanged: boolean) {
        return true;
    }

    protected computeCentroid(items: Iterable<visual.Item | visual.Face | visual.CurveEdge | visual.ControlPoint | Empty>): Vec3Like {
        const rawHandles: RawHandle[] = [];
        let sx = 0, sy = 0, sz = 0, ptCount = 0;
        const kernel = getKernel();
        for (const item of items) {
            if (item instanceof visual.Face) {
                const parentRef = this.editor.db.lookupHandle?.(item.parentItem) ?? (this.editor.db.lookup(item.parentItem) as unknown);
                if (parentRef instanceof HandleRef) {
                    const info = kernel.queries.getFaceInfo(parentRef.raw, item.faceId ?? item.index);
                    if (info.ok) {
                        sx += info.value.centroid[0];
                        sy += info.value.centroid[1];
                        sz += info.value.centroid[2];
                        ptCount++;
                        continue;
                    }
                }
            } else if (item instanceof visual.CurveEdge) {
                const parentRef = this.editor.db.lookupHandle?.(item.parentItem) ?? (this.editor.db.lookup(item.parentItem) as unknown);
                if (parentRef instanceof HandleRef) {
                    const info = kernel.queries.getEdgeInfo(parentRef.raw, item.edgeId ?? item.index);
                    if (info.ok) {
                        sx += info.value.midpoint[0];
                        sy += info.value.midpoint[1];
                        sz += info.value.midpoint[2];
                        ptCount++;
                        continue;
                    }
                }
            } else if (item instanceof visual.ControlPoint) {
                sx += item.position.x;
                sy += item.position.y;
                sz += item.position.z;
                ptCount++;
                continue;
            } else if (item instanceof visual.Item) {
                const ref = this.editor.db.lookupHandle?.(item) ?? (this.editor.db.lookup(item) as unknown);
                if (ref instanceof HandleRef) {
                    rawHandles.push(ref.raw);
                    continue;
                }
            } else if (item instanceof Empty) {
                sx += item.position.x;
                sy += item.position.y;
                sz += item.position.z;
                ptCount++;
                continue;
            }
        }
        if (rawHandles.length > 0) {
            const bboxRes = kernel.queries.getCombinedBoundingBox(rawHandles);
            if (bboxRes.ok) {
                const [cx, cy, cz] = bboxRes.value.center;
                if (ptCount === 0) return { x: cx, y: cy, z: cz };
                sx += cx; sy += cy; sz += cz; ptCount++;
            }
        }
        if (ptCount > 0) {
            return { x: sx / ptCount, y: sy / ptCount, z: sz / ptCount };
        }
        return { x: 0, y: 0, z: 0 };
    }
}

export abstract class CommandLike extends Command {
    remember = false;
}