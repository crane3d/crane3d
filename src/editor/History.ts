import * as THREE from "three";
import { ProxyCamera } from '../components/viewport/ProxyCamera';
import * as gk from '../kernel/kernel';
import { getKernel } from '../kernel';
import { HandleRef } from '../kernel/index';
import { RefCounter } from '../util/Util';
import * as visual from "../visual_model/VisualModel";
import ContourManager from './curves/ContourManager';
import { CrossableCurve, CrossPoint } from './curves/CrossPointDatabase';
import { CurveInfo } from "./curves/PlanarCurveDatabase";
import { ControlPointData, TopologyData } from "./DatabaseLike";
import { EditorSignals } from './EditorSignals';
import { Empty, EmptyId, EmptyInfo } from "./Empties";
import { Images } from "./Images";
import { GroupId } from "./Groups";
import { NodeKey, NodeTransform } from "./Nodes";
import { EmptyJSON } from "./serialization/Crane3DDocument";
import { PointSnap } from "./snaps/PointSnap";
import { DisablableType } from "./TypeManager";

export class Memento {
    constructor(
        readonly version: number,
        readonly db: GeometryMemento,
        readonly empties: EmptyMemento,
        readonly scene: SceneMemento,
        readonly materials: MaterialMemento,
        readonly selection: SelectionMemento,
        readonly snaps: SnapMemento,
        readonly crosses: CrossPointMemento,
        readonly curves: CurveMemento,
    ) { }

    dispose() {
        this.db.dispose();
        this.empties.dispose();
    }
}

export class GeometryMemento {
    constructor(
        readonly geometryModel: ReadonlyMap<gk.SimpleName, { view: visual.Item, model: gk.Item }>,
        readonly version2id: ReadonlyMap<gk.SimpleName, gk.SimpleName>,
        readonly id2version: ReadonlyMap<gk.SimpleName, gk.SimpleName>,
        readonly topologyModel: ReadonlyMap<string, TopologyData>,
        readonly controlPointModel: ReadonlyMap<string, ControlPointData>,
        readonly automatics: ReadonlySet<gk.SimpleName>,
        readonly handleModel: ReadonlyMap<gk.SimpleName, HandleRef> = new Map(),
        private readonly onReleaseView?: (view: visual.Item) => void,
    ) { }

    private _disposed = false;
    dispose() {
        if (this._disposed) return;
        this._disposed = true;
        for (const handle of this.handleModel.values()) {
            handle.release();
        }
        if (this.onReleaseView !== undefined) {
            for (const { view } of this.geometryModel.values()) {
                this.onReleaseView(view);
            }
        }
    }

    serializeWithVersions() {
        const kernel = getKernel();
        const payloads: Buffer[] = [];
        const versions: gk.SimpleName[] = [];
        for (const [id, { model }] of this.geometryModel) {
            const ref: unknown = model;
            if (this.automatics.has(id) || !(ref instanceof HandleRef) || ref.isDisposed || ref.raw.kind === 'curve') continue;
            const res = kernel.io.serializeToSmb(ref.raw);
            if (res.ok) {
                versions.push(id);
                payloads.push(Buffer.from(res.value.buffer, res.value.byteOffset, res.value.byteLength));
            }
        }
        const header = Buffer.alloc(12);
        header.write('CRDB', 0, 'ascii');
        header.writeUInt32LE(2, 4);
        header.writeUInt32LE(payloads.length, 8);
        const chunks: Buffer[] = [header];
        for (const payload of payloads) {
            const lenBuf = Buffer.alloc(4);
            lenBuf.writeUInt32LE(payload.byteLength, 0);
            chunks.push(lenBuf, payload);
        }
        return { buffer: Buffer.concat(chunks), versions };
    }

    async serialize(): Promise<Buffer> {
        return this.serializeWithVersions().buffer;
    }
}

export class NodeMemento {
    constructor(
        readonly node2material: ReadonlyMap<NodeKey, number>,
        readonly hidden: ReadonlySet<NodeKey>,
        readonly invisible: ReadonlySet<NodeKey>,
        readonly unselectable: ReadonlySet<NodeKey>,
        readonly node2name: ReadonlyMap<NodeKey, string>,
        readonly node2transform: ReadonlyMap<NodeKey, NodeTransform>,
    ) { }
}

export class GroupMemento {
    constructor(
        readonly counter: number,
        readonly member2parent: ReadonlyMap<NodeKey, GroupId>,
        readonly group2children: ReadonlyMap<GroupId, ReadonlySet<NodeKey>>,
    ) { }
}

export class SceneMemento {
    constructor(
        readonly cwd: GroupId,
        readonly nodes: NodeMemento,
        readonly groups: GroupMemento,
    ) { }
}

export class EmptyMemento {
    constructor(
        readonly counter: number,
        readonly id2info: ReadonlyMap<EmptyId, Readonly<EmptyInfo>>,
        readonly id2empty: ReadonlyMap<EmptyId, Empty>,
        private readonly onReleaseEmpty?: (empty: Empty) => void,
    ) { }

    private _disposed = false;
    dispose() {
        if (this._disposed) return;
        this._disposed = true;
        if (this.onReleaseEmpty !== undefined) {
            for (const empty of this.id2empty.values()) {
                this.onReleaseEmpty(empty);
            }
        }
    }
}

export class MaterialMemento {
    constructor(
        readonly counter: number,
        readonly materials: ReadonlyMap<number, { name: string, material: THREE.Material & { color: THREE.Color } }>
    ) { }
}

// FIXME: make ReadonlyRefCounter

export class SelectionMemento {
    constructor(
        readonly selectedSolidIds: ReadonlySet<gk.SimpleName>,
        readonly parentsWithSelectedChildren: RefCounter<gk.SimpleName>,
        readonly selectedEdgeIds: ReadonlySet<string>,
        readonly selectedFaceIds: ReadonlySet<string>,
        readonly selectedCurveIds: ReadonlySet<gk.SimpleName>,
        readonly selectedRegionIds: ReadonlySet<gk.SimpleName>,
        readonly selectedControlPointIds: ReadonlySet<string>,
        readonly selectedGroupIds: ReadonlySet<GroupId>,
        readonly selectedEmptyIds: ReadonlySet<EmptyId>,
    ) { }
}

export class CameraMemento {
    constructor(
        readonly mode: ProxyCamera["mode"],
        readonly position: Readonly<THREE.Vector3>,
        readonly quaternion: Readonly<THREE.Quaternion>,
        readonly zoom: number
    ) { }
}

export class ConstructionPlaneMemento {
    constructor(
        readonly n: Readonly<THREE.Vector3>,
        readonly o: Readonly<THREE.Vector3>
    ) { }
}

export class ViewportMemento {
    constructor(
        readonly camera: CameraMemento,
        readonly target: Readonly<THREE.Vector3>,
        readonly isXRay: boolean,
        readonly constructionPlane: ConstructionPlaneMemento,
    ) { }
}

export class SnapMemento {
    constructor(
        readonly id2snaps: ReadonlyMap<DisablableType, ReadonlyMap<gk.SimpleName, ReadonlySet<PointSnap>>>,
        readonly hidden: ReadonlyMap<gk.SimpleName, ReadonlySet<PointSnap>>
    ) { }
}

export class CrossPointMemento {
    constructor(
        readonly curve2touched: ReadonlyMap<gk.SimpleName, ReadonlySet<gk.SimpleName>>,
        readonly id2cross: ReadonlyMap<gk.SimpleName, ReadonlySet<CrossPoint>>,
        readonly id2curve: ReadonlyMap<gk.SimpleName, CrossableCurve>,
        readonly crosses: ReadonlySet<CrossPoint>,
    ) { }
}

export class CurveMemento {
    constructor(
        readonly curve2info: ReadonlyMap<gk.SimpleName, CurveInfo>,
        readonly placements: ReadonlySet<gk.Placement3D>,
    ) { }
}

export type StateChange = (f: () => void) => void;

type OriginatorState = { tag: 'start' } | { tag: 'group', memento: Memento }

export class EditorOriginator {
    private state: OriginatorState = { tag: 'start' }
    private version = 0;

    constructor(
        readonly db: MementoOriginator<GeometryMemento> & Serializable,
        readonly empties: MementoOriginator<EmptyMemento> & { deserialize(json: EmptyJSON[]): void },
        readonly scene: MementoOriginator<SceneMemento> & { get visibleObjects(): visual.SpaceItem[] },
        readonly materials: MementoOriginator<MaterialMemento>,
        readonly selection: MementoOriginator<SelectionMemento>,
        readonly snaps: MementoOriginator<SnapMemento>,
        readonly crosses: MementoOriginator<CrossPointMemento>,
        readonly curves: MementoOriginator<CurveMemento>,
        readonly contours: ContourManager,
        readonly viewports: Iterable<MementoOriginator<ViewportMemento>>,
        readonly images: Images,
    ) { }

    saveToMemento(): Memento {
        switch (this.state.tag) {
            case 'start':
                return new Memento(
                    this.version++,
                    this.db.saveToMemento(),
                    this.empties.saveToMemento(),
                    this.scene.saveToMemento(),
                    this.materials.saveToMemento(),
                    this.selection.saveToMemento(),
                    this.snaps.saveToMemento(),
                    this.crosses.saveToMemento(),
                    this.curves.saveToMemento());
            case 'group':
                return this.state.memento;
        }
    }

    restoreFromMemento(m: Memento) {
        OrderIsImportant: {
            this.db.restoreFromMemento(m.db);
            this.empties.restoreFromMemento(m.empties);
            this.scene.restoreFromMemento(m.scene);
            this.selection.restoreFromMemento(m.selection);
            this.crosses.restoreFromMemento(m.crosses);
            this.snaps.restoreFromMemento(m.snaps);
            this.curves.restoreFromMemento(m.curves);
        }
    }

    discardSideEffects(m: Memento) {
        if (this.version === m.version) {
            this.restoreFromMemento(m);
        }
    }

    validate() {
        this.snaps.validate();
        this.crosses.validate();
        this.selection.validate();
        this.curves.validate();
        this.db.validate();
        this.scene.validate();
    }

    debug() {
        console.groupCollapsed("Debug")
        console.info("Version: ", this.version);
        this.snaps.debug();
        this.selection.debug();
        this.curves.debug();
        this.crosses.debug();
        this.db.debug();
        this.scene.debug();
        console.groupEnd();
    }

    clear() {
        this.db.clear();
        this.empties.clear();
        this.scene.clear();
        this.materials.clear();
        this.images.clear();
        this.selection.clear();
        this.crosses.clear();
        this.snaps.clear();
        this.curves.clear();
    }

    async rebuild() {
        const visibles = this.scene.visibleObjects;
        for (const v of visibles) {
            if (!(v instanceof visual.SpaceInstance)) continue;
            await this.contours.addCurve(v);
        }
    }
}

export interface MementoOriginator<T> {
    saveToMemento(): T;
    restoreFromMemento(m: T): void;
    validate(): void;
    debug(): void;
    clear(): void;
}

export interface Serializable {
    serialize(): Promise<Buffer>;
    deserialize(data: Buffer): Promise<visual.Item[]>;
}

type HistoryStackItem = {
    name: String,
    before: Memento,
    after: Memento,
}

export class History {
    private readonly _undoStack: HistoryStackItem[] = [];
    get undoStack(): readonly HistoryStackItem[] { return this._undoStack }

    private readonly _redoStack: HistoryStackItem[] = [];
    get redoStack(): readonly HistoryStackItem[] { return this._redoStack }

    constructor(
        private readonly originator: EditorOriginator,
        private readonly signals: EditorSignals
    ) { }

    get current() {
        if (this.undoStack.length === 0) return this.originator.saveToMemento();
        else return this.undoStack[this.undoStack.length - 1].after;
    }

    add(name: String, before: Memento) {
        if (this._undoStack.length > 0 &&
            this._undoStack[this._undoStack.length - 1].before === before) return;
        const after = this.originator.saveToMemento();
        const item = { name, before, after };
        this._undoStack.push(item);
        const stillReferenced = new Set<Memento>();
        for (const stackItem of this._undoStack) {
            stillReferenced.add(stackItem.before);
            stillReferenced.add(stackItem.after);
        }
        for (const dropped of this._redoStack) {
            if (!stillReferenced.has(dropped.before)) dropped.before.dispose();
            if (!stillReferenced.has(dropped.after)) dropped.after.dispose();
        }
        this._redoStack.length = 0;
        this.signals.historyAdded.dispatch();
    }

    clear() {
        for (const item of this._undoStack) {
            item.before.dispose();
            item.after.dispose();
        }
        for (const item of this._redoStack) {
            item.before.dispose();
            item.after.dispose();
        }
        this._undoStack.length = 0;
        this._redoStack.length = 0;
    }

    undo(): boolean {
        const undo = this._undoStack.pop();
        if (!undo) return false;

        const { before } = undo;
        this.originator.restoreFromMemento(before);
        this._redoStack.push(undo);

        this.signals.historyChanged.dispatch();
        return true;
    }

    redo(): boolean {
        const redo = this._redoStack.pop();
        if (redo === undefined) return false;

        const { after } = redo;
        this.originator.restoreFromMemento(after);
        this._undoStack.push(redo);
        this.signals.historyChanged.dispatch();

        return true;
    }
}
