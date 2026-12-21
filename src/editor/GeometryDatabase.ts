import * as THREE from 'three';
import * as gk from '../kernel/kernel';
import { getKernel, HandleRef } from '../kernel/index';
import { unit } from '../util/Conversion';
import { SequentialExecutor } from '../util/SequentialExecutor';
import { GConstructor } from '../util/Util';
import * as visual from '../visual_model/VisualModel';
import * as build from '../visual_model/VisualModelBuilder';
import { Agent, ControlPointData, DatabaseLike, MaterialOverride, TemporaryObject, TopologyData } from './DatabaseLike';
import { EditorSignals } from './EditorSignals';
import { GeometryMemento, MementoOriginator } from './History';
import MaterialDatabase from './MaterialDatabase';
import { CachedSerialMeshCreator, MeshCreator } from './MeshCreator';
import { SolidCopier, SolidCopierPool } from './SolidCopier';

const mesh_precision_distance: [number, number][] = [[unit(0.05), 1000], [unit(0.0009), 1]];
const other_precision_distance: [number, number][] = [[unit(0.0005), 1]];
const temporary_precision_distance: [number, number][] = [[unit(0.003), 1]];


type Builder = build.SpaceInstanceBuilder<visual.Curve3D | visual.Surface> | build.PlaneInstanceBuilder<visual.Region> | build.SolidBuilder;

export class GeometryDatabase implements DatabaseLike, MementoOriginator<GeometryMemento> {
    readonly queue = new SequentialExecutor();

    readonly temporaryObjects = new THREE.Scene();
    readonly phantomObjects = new THREE.Scene();

    private readonly geometryModel = new Map<gk.SimpleName, { view: visual.Item, model: gk.Item }>();
    private readonly handleModel = new Map<gk.SimpleName, HandleRef>();
    private readonly viewRefCounts = new Map<visual.Item, number>();

    private retainView(view: visual.Item) {
        this.viewRefCounts.set(view, (this.viewRefCounts.get(view) ?? 0) + 1);
    }

    private readonly releaseView = (view: visual.Item) => {
        const current = this.viewRefCounts.get(view);
        if (current === undefined) return;
        if (current <= 1) {
            this.viewRefCounts.delete(view);
            view.dispose();
        } else {
            this.viewRefCounts.set(view, current - 1);
        }
    };
    private readonly kernelMeshCreator = new CachedSerialMeshCreator();
    private readonly version2id = new Map<gk.SimpleName, gk.SimpleName>();
    private readonly id2version = new Map<gk.SimpleName, gk.SimpleName>();
    private readonly automatics = new Set<gk.SimpleName>();
    private readonly topologyModel = new Map<string, TopologyData>();
    private readonly controlPointModel = new Map<string, ControlPointData>();

    constructor(
        private readonly meshCreator: MeshCreator,
        private readonly copier: SolidCopier,
        private readonly materials: MaterialDatabase,
        private readonly signals: EditorSignals
    ) { }

    private positiveCounter = 1; // ids must be positive to distinguish real objects from temps/phantoms
    private negativeCounter = -1;

    get version() { return this.positiveCounter }

    async addItem(model: gk.Solid, agent?: Agent, name?: gk.SimpleName): Promise<visual.Solid>;
    async addItem(model: gk.SpaceInstance, agent?: Agent, name?: gk.SimpleName): Promise<visual.SpaceInstance<visual.Curve3D>>;
    async addItem(model: gk.PlaneInstance, agent?: Agent, name?: gk.SimpleName): Promise<visual.PlaneInstance<visual.Region>>;
    async addItem(model: HandleRef, agent?: Agent, name?: gk.SimpleName): Promise<visual.Solid>;
    async addItem(model: gk.Item | HandleRef, agent?: Agent, name?: gk.SimpleName): Promise<visual.Item>;
    async addItem(model: gk.Item | HandleRef, agent: Agent = 'user', name?: gk.SimpleName): Promise<visual.Item> {
        return this.queue.enqueue(async () => {
            const result = await this.insertItem(model, agent, name);
            this.version2id.set(result.simpleName, result.simpleName);
            this.id2version.set(result.simpleName, result.simpleName);
            this.signals.objectAdded.dispatch([result, agent]);
            return result;
        });
    }

    async replaceItem(from: visual.Solid, model: gk.Solid, agent?: Agent): Promise<visual.Solid>;
    async replaceItem<T extends visual.SpaceItem>(from: visual.SpaceInstance<T>, model: gk.SpaceInstance, agent?: Agent): Promise<visual.SpaceInstance<visual.Curve3D>>;
    async replaceItem<T extends visual.PlaneItem>(from: visual.PlaneInstance<T>, model: gk.PlaneInstance, agent?: Agent): Promise<visual.PlaneInstance<visual.Region>>;
    async replaceItem(from: visual.Solid, model: HandleRef, agent?: Agent): Promise<visual.Solid>;
    async replaceItem(from: visual.Item, model: gk.Item | HandleRef, agent?: Agent): Promise<visual.Item>;
    async replaceItem(from: visual.Item, model: gk.Item | HandleRef): Promise<visual.Item> {
        return this.queue.enqueue(async () => {
            const agent = 'user';
            const name = this.version2id.get(from.simpleName)!;

            const to = await this.insertItem(model, agent);
            this.version2id.set(to.simpleName, name);
            this.id2version.set(name, to.simpleName);

            this._removeItem(from);
            this.version2id.delete(from.simpleName);

            this.signals.objectReplaced.dispatch({ from, to });
            this.releaseView(from);
            return to;
        });
    }

    async removeItem(view: visual.Item, agent: Agent = 'user'): Promise<void> {
        return this.queue.enqueue(async () => {
            const result = this._removeItem(view);
            this.signals.objectRemoved.dispatch([view, agent]);

            const old = this.version2id.get(view.simpleName)!;
            this.version2id.delete(view.simpleName);
            this.id2version.delete(old);
            this.releaseView(view);

            return result;
        });
    }

    private async insertItem(model: gk.Item | HandleRef, agent: Agent, name?: gk.SimpleName): Promise<visual.Item> {
        if (name === undefined) name = this.positiveCounter++;
        else (this.positiveCounter = Math.max(this.positiveCounter, name + 1));

        if (model instanceof HandleRef) {
            let view: visual.Item;
            if (model.raw.kind === 'curve') {
                const sampleRes = getKernel().curves.sampleCurve({ handle: model.raw, chordTolerance: 0.01 });
                if (!sampleRes.ok) throw Object.assign(new Error(sampleRes.error.message), { isKernelError: true, code: sampleRes.error.code });
                view = build.SpaceInstanceBuilder.fromKernelCurve(
                    sampleRes.value.positions,
                    name,
                    {
                        line: this.materials.line(),
                        occludedLine: this.materials.lineDashed(),
                        controlPoint: this.materials.controlPoint(),
                    },
                    this.controlPointModel,
                );
            } else if (model.raw.kind === 'region') {
                const meshData = this.kernelMeshCreator.createKernelMesh(model.raw, 'standard');
                view = build.PlaneInstanceBuilder.fromKernelMesh(
                    meshData,
                    name,
                    this.materials.region(),
                );
            } else {
                const meshData = this.kernelMeshCreator.createKernelMesh(model.raw, 'standard');
                view = build.SolidBuilder.fromKernelMesh(
                    meshData,
                    name,
                    {
                        face: this.materials.mesh(),
                        line: this.materials.line(),
                        occludedLine: this.materials.lineDashed(),
                    },
                    this.topologyModel,
                );
            }
            view.userData.simpleName = name;
            model.retain();
            this.retainView(view);
            this.handleModel.set(name, model);
            this.geometryModel.set(name, { view, model: model as unknown as gk.Item });
            if (agent === 'automatic') this.automatics.add(name);
            return view;
        }

        throw new Error('Legacy non-HandleRef geometry insertion is no longer supported; pass an SMLib HandleRef.');
    }



    optimization<T>(from: visual.Item, fast: () => T, ifDisallowed: () => T): T {
        return fast();
    }

    async addPhantom(object: gk.Item | HandleRef, materials?: MaterialOverride): Promise<TemporaryObject> {
        return this._addTemporaryItem(object, undefined, materials, this.phantomObjects);
    }

    async replaceWithTemporaryItem(from: visual.Item, to: gk.Item | HandleRef,): Promise<TemporaryObject> {
        const temp = await this._addTemporaryItem(to, from);
        const view = temp.underlying as visual.Item;
        this.signals.temporaryObjectAdded.dispatch({ view, ancestor: from });
        return temp;
    }

    async addTemporaryItem(model: gk.Item | HandleRef): Promise<TemporaryObject> {
        const temp = await this._addTemporaryItem(model);
        const view = temp.underlying as visual.Item;
        this.signals.temporaryObjectAdded.dispatch({ view });
        return temp;
    }

    private async _addTemporaryItem(model: gk.Item | HandleRef, ancestor?: visual.Item, materials?: MaterialOverride, into = this.temporaryObjects): Promise<TemporaryObject> {
        const { signals } = this;
        const tempId = this.negativeCounter--;
        let view: visual.Item;
        let retainedHandle: HandleRef | undefined;

        if (model instanceof HandleRef) {
            retainedHandle = model.retain();
            try {
                if (model.raw.kind === 'curve') {
                    const sampleRes = getKernel().curves.sampleCurve({ handle: model.raw, chordTolerance: 0.05 });
                    if (!sampleRes.ok) {
                        throw Object.assign(new Error(sampleRes.error.message), { isKernelError: true, code: sampleRes.error.code });
                    }
                    view = build.SpaceInstanceBuilder.fromKernelCurve(
                        sampleRes.value.positions,
                        tempId,
                        {
                            line: materials?.line ?? this.materials.line(),
                            occludedLine: this.materials.lineDashed(),
                            controlPoint: this.materials.controlPoint(),
                        },
                    );
                } else if (model.raw.kind === 'region') {
                    const meshData = this.kernelMeshCreator.createKernelMesh(model.raw, 'preview');
                    view = build.PlaneInstanceBuilder.fromKernelMesh(
                        meshData,
                        tempId,
                        materials?.region ?? this.materials.region(),
                    );
                } else {
                    const meshData = this.kernelMeshCreator.createKernelMesh(model.raw, 'preview');
                    view = build.SolidBuilder.fromKernelMesh(
                        meshData,
                        tempId,
                        {
                            face: materials?.mesh ?? this.materials.mesh(),
                            line: materials?.line ?? this.materials.line(),
                            occludedLine: this.materials.lineDashed(),
                        },
                    );
                }
            } catch (err) {
                retainedHandle.release();
                throw err;
            }
        } else {
            throw new Error("SMLib HandleRef required for addTemporaryItem");
        }
        into.add(view);

        view.visible = false;
        let cancelled = false;
        return {
            underlying: view,
            show() {
                view.visible = true;
                if (ancestor !== undefined) ancestor.visible = false;
            },
            hide() {
                view.visible = false;
                if (ancestor !== undefined) ancestor.visible = true;
            },
            cancel() {
                if (cancelled) return;
                cancelled = true;
                view.dispose();
                into.remove(view);
                retainedHandle?.release();
                if (ancestor !== undefined) ancestor.visible = true;
                signals.objectRemoved.dispatch([view, 'automatic']); // TODO: investigate if this is necessary
            }
        }
    }

    private disposeObjectContainer(container: THREE.Object3D) {
        for (const child of [...container.children]) {
            if (typeof (child as any).dispose === 'function') {
                (child as any).dispose();
            } else {
                child.traverse(o => {
                    if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.LineSegments || o instanceof THREE.Points) {
                        o.geometry?.dispose();
                    }
                });
            }
        }
        container.clear();
    }

    clearTemporaryObjects() {
        this.disposeObjectContainer(this.temporaryObjects);
        this.disposeObjectContainer(this.phantomObjects);
    }

    private _removeItem(view: visual.Item) {
        const simpleName = view.simpleName;
        const handle = this.handleModel.get(simpleName);
        if (handle !== undefined) {
            this.handleModel.delete(simpleName);
            handle.release();
        }
        this.geometryModel.delete(simpleName);
        this.removeTopologyItems(view);
        this.removeControlPoints(view);
        this.automatics.delete(simpleName);
    }

    lookupItemById(id: gk.SimpleName): { view: visual.Item, model: gk.Item } {
        const result = this.geometryModel.get(id)
        if (result === undefined) throw new Error(`invalid precondition: object ${id} missing from geometry model`);
        return result;
    }

    lookup(object: visual.Solid): gk.Solid;
    lookup(object: visual.SpaceInstance<visual.Curve3D>): gk.SpaceInstance;
    lookup(object: visual.PlaneInstance<visual.Region>): gk.PlaneInstance;
    lookup(object: visual.Item): gk.Item;
    lookup(object: visual.Item): gk.Item {
        return this.lookupItemById(object.simpleName).model;
    }

    lookupHandle(object: visual.Item): HandleRef | undefined {
        return this.handleModel.get(object.simpleName);
    }

    lookupHandleById(id: gk.SimpleName): HandleRef | undefined {
        return this.handleModel.get(id);
    }

    hasTopologyItem(id: string): boolean {
        return this.topologyModel.has(id);
    }

    lookupTopologyItemById(id: string): TopologyData {
        const result = this.topologyModel.get(id);
        if (result === undefined) throw new Error(`invalid precondition: object ${id} missing from topology model`);
        return result;
    }

    lookupTopologyItem(object: visual.Face): gk.Face;
    lookupTopologyItem(object: visual.CurveEdge): gk.CurveEdge;
    lookupTopologyItem(object: visual.Edge | visual.Face): gk.TopologyItem {
        const handle = this.handleModel.get(object.parentItem.simpleName);
        if (handle !== undefined) return handle as unknown as gk.TopologyItem;
        return this.lookupTopologyItemById(object.simpleName).model;
    }

    find<T extends visual.PlaneInstance<visual.Region>>(klass: GConstructor<T>, includeAutomatics?: boolean): { view: T, model: gk.PlaneInstance }[];
    find<T extends visual.SpaceInstance<visual.Curve3D>>(klass: GConstructor<T>, includeAutomatics?: boolean): { view: T, model: gk.SpaceInstance }[];
    find<T extends visual.Solid>(klass: GConstructor<T>, includeAutomatics?: boolean): { view: T, model: gk.Solid }[];
    find<T extends visual.Solid>(klass: undefined, includeAutomatics?: boolean): { view: T, model: gk.Solid }[];
    find<T extends visual.Item>(klass?: GConstructor<T>, includeAutomatics?: boolean): { view: T, model: gk.Item }[] {
        const automatics = this.automatics;
        const result: { view: visual.Item, model: gk.Item }[] = [];
        if (klass === undefined) {
            for (const [id, { view, model }] of this.geometryModel.entries()) {
                if (!includeAutomatics && automatics.has(id)) continue;
                result.push({ view, model });
            }
        } else {
            for (const [id, { view, model }] of this.geometryModel.entries()) {
                if (!includeAutomatics && automatics.has(id)) continue;
                if (view instanceof klass) result.push({ view, model });
            }
        }
        return result as { view: T, model: gk.Item }[];
    }

    findAll(includeAutomatics?: boolean): { view: visual.Item, model: gk.Solid }[] {
        return this.find(undefined, includeAutomatics);
    }

    findAutomatics() {
        return [...this.automatics].map(id => this.geometryModel.get(id)!.view)
    }

    async duplicate(model: visual.Solid): Promise<visual.Solid>;
    async duplicate<T extends visual.SpaceItem>(model: visual.SpaceInstance<T>): Promise<visual.SpaceInstance<T>>;
    async duplicate<T extends visual.PlaneItem>(model: visual.PlaneInstance<T>): Promise<visual.PlaneInstance<T>>;
    async duplicate(edge: visual.CurveEdge): Promise<visual.SpaceInstance<visual.Curve3D>>;
    async duplicate(item: visual.Item | visual.CurveEdge): Promise<visual.Item> {
        if (item instanceof visual.Item) {
            const handle = this.handleModel.get(item.simpleName);
            if (handle !== undefined) {
                const kernel = getKernel();
                const cloned = kernel.lifecycle.cloneHandle(handle.raw);
                if (!cloned.ok) throw new Error(cloned.error.message);
                const ref = new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                try {
                    return await this.addItem(ref);
                } finally {
                    ref.release();
                }
            }
            throw new Error('Cannot duplicate item without SMLib HandleRef');
        } else if (item instanceof visual.CurveEdge) {
            const parentHandle = this.handleModel.get(item.parentItem.simpleName);
            if (!parentHandle) throw new Error('Cannot duplicate edge without parent SMLib HandleRef');
            const kernel = getKernel();
            const edgeCurve = kernel.curves.extractEdgeCurve({
                handle: parentHandle.raw,
                edgeId: item.edgeId ?? item.index,
            });
            if (!edgeCurve.ok) throw new Error(edgeCurve.error.message);
            const ref = new HandleRef(edgeCurve.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            try {
                return await this.addItem(ref);
            } finally {
                ref.release();
            }
        } else throw new Error("unsupported duplication");
    }

    get items() {
        return [...this.geometryModel.values()];
    }

    private removeTopologyItems(parent: visual.Item) {
        const { topologyModel } = this;
        if (parent instanceof visual.Solid) {
            for (const face of parent.allFaces) topologyModel.delete(face.simpleName);
            for (const edge of parent.allEdges) topologyModel.delete(edge.simpleName);
        }
    }

    lookupControlPointById(id: string): ControlPointData {
        const result = this.controlPointModel.get(id);
        if (result === undefined) throw new Error(`invalid precondition: object ${id} missing from control point model`);
        return result;
    }

    private removeControlPoints(parent: visual.Item) {
        parent.traverse(o => {
            if (o instanceof visual.ControlPointGroup) {
                for (const p of o) this.controlPointModel.delete(p.simpleName);
            }
        })
    }

    lookupId(version: gk.SimpleName): number | undefined {
        return this.version2id.get(version);
    }

    lookupById(name: gk.SimpleName): { view: visual.Item; model: gk.Item; } {
        return this.lookupItemById(this.id2version.get(name)!);
    }

    pool(solid: gk.Solid, size: number): SolidCopierPool {
        return this.copier.pool(solid, size);
    }

    saveToMemento(): GeometryMemento {
        for (const handle of this.handleModel.values()) {
            handle.retain();
        }
        for (const { view } of this.geometryModel.values()) {
            this.retainView(view);
        }
        return new GeometryMemento(
            new Map(this.geometryModel),
            new Map(this.version2id),
            new Map(this.id2version),
            new Map(this.topologyModel),
            new Map(this.controlPointModel),
            new Set(this.automatics),
            new Map(this.handleModel),
            this.releaseView);
    }

    restoreFromMemento(m: GeometryMemento) {
        // Retain target handles & views first so shared entries never drop to 0 during swap
        for (const handle of m.handleModel.values()) {
            handle.retain();
        }
        for (const { view } of m.geometryModel.values()) {
            this.retainView(view);
        }
        const previousViews = [...this.geometryModel.values()].map(entry => entry.view);
        for (const handle of this.handleModel.values()) {
            handle.release();
        }
        (this.handleModel as GeometryDatabase['handleModel']) = new Map(m.handleModel);
        (this.geometryModel as GeometryDatabase['geometryModel']) = new Map(m.geometryModel);
        (this.version2id as GeometryDatabase['version2id']) = new Map(m.version2id);
        (this.id2version as GeometryDatabase['id2version']) = new Map(m.id2version);
        (this.topologyModel as GeometryDatabase['topologyModel']) = new Map(m.topologyModel);
        (this.controlPointModel as GeometryDatabase['controlPointModel']) = new Map(m.controlPointModel);
        (this.automatics as GeometryDatabase['automatics']) = new Set(m.automatics);
        for (const view of previousViews) {
            this.releaseView(view);
        }
    }

    clear() {
        this.clearTemporaryObjects();
        const previousViews = [...this.geometryModel.values()].map(entry => entry.view);
        for (const handle of this.handleModel.values()) {
            handle.release();
        }
        this.handleModel.clear();
        this.kernelMeshCreator.clear();
        this.geometryModel.clear();
        this.version2id.clear();
        this.id2version.clear();
        this.automatics.clear();
        this.topologyModel.clear();
        this.controlPointModel.clear();
        this.positiveCounter = 1;
        this.negativeCounter = -1;
        for (const view of previousViews) {
            this.releaseView(view);
        }
    }

    async serialize(): Promise<Buffer> {
        const memento = this.saveToMemento();
        try {
            return await memento.serialize();
        } finally {
            memento.dispose();
        }
    }

    async deserialize(data: Buffer): Promise<visual.Item[]> {
        if (data.length >= 12 && data.toString('ascii', 0, 4) === 'CRDB') {
            const version = data.readUInt32LE(4);
            if (version !== 2) throw new Error(`Unsupported CRDB version: ${version}`);
            const count = data.readUInt32LE(8);
            let offset = 12;
            const kernel = getKernel();
            const items: visual.Item[] = [];
            for (let i = 0; i < count; i++) {
                const byteLen = data.readUInt32LE(offset);
                offset += 4;
                const slice = new Uint8Array(data.buffer, data.byteOffset + offset, byteLen);
                offset += byteLen;
                const res = kernel.io.deserializeFromSmb(slice);
                if (!res.ok) throw new Error(`Failed to deserialize SMLib entity ${i}: ${res.error.message}`);
                const ref = new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                const view = await this.addItem(ref as unknown as gk.Item, 'user');
                items.push(view);
            }
            return items;
        }
        throw new Error('Unsupported file format: expected CRDB v2 SMLib archive');
    }

    async load(_model: gk.Model, _preserveNames = false): Promise<visual.Item[]> {
        return [];
    }

    validate() {
        console.assert(this.id2version.size === this.version2id.size, "maps should have same size", this.id2version, this.version2id);
    }

    debug() {
        console.group("GeometryDatabase");
        console.info("Version: ", this.version);
        const { geometryModel, topologyModel, controlPointModel, id2version: name2version, version2id: version2name } = this;
        console.group("geometryModel");
        console.table([...geometryModel].map(([name]) => { return { name } }));
        console.groupEnd();
        console.group("topologyModel");
        console.table([...topologyModel].map(([name]) => { return { name } }));
        console.groupEnd();
        console.group("controlPointModel");
        console.table([...controlPointModel].map(([name, stack]) => { return { name } }));
        console.groupEnd();
        console.group("name2version");
        console.table([...name2version].map(([name, version]) => { return { name, version } }));
        console.groupEnd();
        console.group("version2name");
        console.table([...version2name].map(([version, name]) => { return { version, name } }));
        console.groupEnd();
        console.groupEnd();
    }
}

export type Replacement = { from: visual.Item, to: visual.Item }
