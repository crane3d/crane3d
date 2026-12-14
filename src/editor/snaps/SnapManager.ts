import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel } from '../../kernel';
import { HandleRef } from '../../kernel/smlib/handle-ref';
import { inst2curve } from "../../util/Conversion";
import * as visual from '../../visual_model/VisualModel';
import { CrossPointDatabase } from "../curves/CrossPointDatabase";
import { DatabaseLike } from "../DatabaseLike";
import { EditorSignals } from "../EditorSignals";
import { MementoOriginator, SnapMemento } from "../History";
import { DisablableType } from "../TypeManager";
import { CrossPointSnap, CurveEndPointSnap, CurvePointSnap, EdgePointSnap, FaceCenterPointSnap } from "./Snaps";
import { AxisSnap } from "./AxisSnap";
import { PointSnap } from "./PointSnap";
import { RaycastableSnap } from "./Snap";
import { SnapIdentityMap } from "./SnapIdentityMap";
import { SnapManagerGeometryCache } from "./SnapManagerGeometryCache";
import { Scene } from "../Scene";
import { X, Y, Z } from "../../util/Constants";

export enum SnapType {
    Basic = 1 << 0,
    Geometry = 1 << 1,
    Crosses = 2 << 1,
}

type SnapMap = Map<gk.SimpleName, ReadonlySet<PointSnap>>;
type BasicSnap = PointSnap | RaycastableSnap;

export class SnapManager implements MementoOriginator<SnapMemento> {
    private _enabled = true;
    set enabled(enabled: boolean) { this._enabled = enabled }
    get enabled() {
        return this._enabled !== this.xor;
    }

    private _snapToGrid = false;
    set snapToGrid(snapToGrid: boolean) { this._snapToGrid = snapToGrid }
    get snapToGrid() {
        return this._snapToGrid && !this.xor;
    }

    private _xor = false;
    get xor() { return this._xor }
    set xor(xor: boolean) {
        if (this._xor === xor) return;

        this._xor = xor;
        if (xor) this.signals.snapsEnabled.dispatch();
        else this.signals.snapsDisabled.dispatch();
    }

    options: SnapType = SnapType.Basic | SnapType.Geometry | SnapType.Crosses;
    readonly layers = new THREE.Layers();

    private readonly basicSnaps = new Set([originSnap, xAxisSnap, yAxisSnap, zAxisSnap]);
    private readonly id2snaps = new Map<DisablableType, SnapMap>();
    private readonly hidden = new Map<gk.SimpleName, ReadonlySet<PointSnap>>();

    readonly identityMap = new SnapIdentityMap(this.db);

    readonly cache = new SnapManagerGeometryCache(this, this.db);

    constructor(
        private readonly db: DatabaseLike,
        private readonly scene: Scene,
        private readonly crosses: CrossPointDatabase,
        private readonly signals: EditorSignals
    ) {
        Object.freeze(this.basicSnaps);

        this.layers.enableAll();
        this.layers.disable(visual.Layers.CurveFragment);
        this.init();

        signals.objectAdded.add(([item, agent]) => {
            if (agent === 'user') {
                this.add(item);
                this.cache.update();
            }
        });
        signals.objectRemoved.add(([item, agent]) => {
            if (agent === 'user') {
                this.delete(item);
                this.cache.update();
            }
        });
        signals.objectReplaced.add(({ from, to }) => {
            this.delete(from);
            this.add(to);
        });
        signals.objectUnhidden.add(([item]) => {
            if (item instanceof visual.Item) this.unhide(item);
        });
        signals.objectHidden.add(([item]) => {
            if (item instanceof visual.Item) this.hide(item);
        });
        signals.commandEnded.add(() => this.cache.update());
        signals.objectReplaced.add(() => this.cache.update());
        signals.historyChanged.add(() => this.cache.update());
    }

    private init() {
        this.id2snaps.set(visual.Solid, new Map());
        this.id2snaps.set(visual.Curve3D, new Map());
        this.id2snaps.set(visual.Region, new Map());
    }

    get all(): { basicSnaps: ReadonlySet<BasicSnap>, geometrySnaps: readonly ReadonlySet<PointSnap>[], crossSnaps: readonly CrossPointSnap[] } {
        const { scene: { types } } = this;
        const basicSnaps = (this.options & SnapType.Basic) === SnapType.Basic ? this.basicSnaps : new Set<BasicSnap>();
        const crossSnaps = (this.options & SnapType.Crosses) === SnapType.Crosses ? this.crossSnaps : [];

        let geometrySnaps: ReadonlySet<PointSnap>[] = [];
        if ((this.options & SnapType.Geometry) === SnapType.Geometry) {
            for (const [type, id2snaps] of this.id2snaps) {
                if (!types.isEnabled(type)) continue;
                const snaps = [...id2snaps.values()];
                geometrySnaps = geometrySnaps.concat(snaps);
            }
        }

        return { basicSnaps, geometrySnaps, crossSnaps }
    }

    get crossSnaps(): CrossPointSnap[] {
        return [...this.crosses.crosses].map(cross => {
            const { view: view1, model: model1 } = this.db.lookupItemById(cross.on1.id);
            const curve1 = this.db.lookupHandle?.(view1) ?? inst2curve(model1)!;
            const curveSnap1 = this.identityMap.CurveSnap(view1 as visual.SpaceInstance<visual.Curve3D>, curve1);
            const { view: view2, model: model2 } = this.db.lookupItemById(cross.on2.id);
            const curve2 = this.db.lookupHandle?.(view2) ?? inst2curve(model2)!;
            const curveSnap2 = this.identityMap.CurveSnap(view2 as visual.SpaceInstance<visual.Curve3D>, curve2);

            return new CrossPointSnap(cross, curveSnap1, curveSnap2);
        });
    }

    private add(item: visual.Item) {
        performance.mark('begin-snap-add');
        const id2snaps = this.snapMapFor(item);
        const snapsForItem = new Set<PointSnap>();
        id2snaps.set(item.simpleName, snapsForItem);
        const handleRef = this.db.lookupHandle?.(item);
        if (item instanceof visual.Solid) {
            if (handleRef) {
                this.addKernelSolid(item, handleRef, snapsForItem);
            }
        } else if (item instanceof visual.SpaceInstance) {
            if (handleRef) {
                this.addKernelCurve(item, handleRef, snapsForItem);
            }
        }

        performance.measure('snap-add', 'begin-snap-add');
    }

    private addKernelSolid(item: visual.Solid, handleRef: HandleRef, into: Set<PointSnap>) {
        const kernel = getKernel();
        for (const edge of item.edges) {
            const edgeSnap = this.identityMap.CurveEdgeSnap(edge, handleRef);
            const infoRes = kernel.queries.getEdgeInfo(handleRef.raw, edge.index);
            if (!infoRes.ok) continue;
            const info = infoRes.value;
            const begPt = new THREE.Vector3(info.startPoint[0], info.startPoint[1], info.startPoint[2]);
            const endPt = new THREE.Vector3(info.endPoint[0], info.endPoint[1], info.endPoint[2]);
            const midPt = new THREE.Vector3(info.midpoint[0], info.midpoint[1], info.midpoint[2]);
            const dir = endPt.clone().sub(begPt);
            const fallbackTan = dir.lengthSq() > 1e-12 ? dir.normalize() : new THREE.Vector3(1, 0, 0);

            const begClosest = kernel.queries.closestPointOnCurve({ handle: handleRef.raw, edgeId: edge.index, point: info.startPoint });
            const midClosest = kernel.queries.closestPointOnCurve({ handle: handleRef.raw, edgeId: edge.index, point: info.midpoint });
            const endClosest = kernel.queries.closestPointOnCurve({ handle: handleRef.raw, edgeId: edge.index, point: info.endPoint });

            const begTau = begClosest.ok && begClosest.value.tangent
                ? new THREE.Vector3(...begClosest.value.tangent).normalize()
                : fallbackTan.clone();
            const midTau = midClosest.ok && midClosest.value.tangent
                ? new THREE.Vector3(...midClosest.value.tangent).normalize()
                : fallbackTan.clone();
            const endTau = endClosest.ok && endClosest.value.tangent
                ? new THREE.Vector3(...endClosest.value.tangent).normalize()
                : fallbackTan.clone();

            into.add(new EdgePointSnap("Beginning", begPt, begTau, edgeSnap));
            into.add(new EdgePointSnap("Middle", midPt, midTau, edgeSnap));
            into.add(new EdgePointSnap("End", endPt, endTau, edgeSnap));
        }

        for (const face of item.faces) {
            const faceSnap = this.identityMap.FaceSnap(face, handleRef);
            const infoRes = kernel.queries.getFaceInfo(handleRef.raw, face.index);
            if (!infoRes.ok) continue;
            const info = infoRes.value;
            const centroid = new THREE.Vector3(info.centroid[0], info.centroid[1], info.centroid[2]);
            const normal = new THREE.Vector3(info.normalAtCentroid[0], info.normalAtCentroid[1], info.normalAtCentroid[2]).normalize();
            into.add(new FaceCenterPointSnap(centroid, normal, faceSnap));
        }
    }

    private addKernelCurve(view: visual.SpaceInstance<visual.Curve3D>, handleRef: HandleRef, into: Set<PointSnap>) {
        const kernel = getKernel();
        this.crosses.add(view.simpleName, handleRef);
        const curveSnap = this.identityMap.CurveSnap(view, handleRef);
        const sampleRes = kernel.curves.sampleCurve({ handle: handleRef.raw, chordTolerance: 0.01 });
        if (!sampleRes.ok) return;

        if (sampleRes.value.isClosed) {
            for (const [label, t] of [["Start", 0], ["1/4", 0.25], ["1/2", 0.5], ["3/4", 0.75]] as const) {
                const ev = kernel.curves.evaluateCurve({ handle: handleRef.raw, t });
                if (ev.ok) {
                    const pt = new THREE.Vector3(ev.value.point[0], ev.value.point[1], ev.value.point[2]);
                    into.add(new CurvePointSnap(label, pt, curveSnap, t));
                }
            }
        } else {
            const evStart = kernel.curves.evaluateCurve({ handle: handleRef.raw, t: 0 });
            const evEnd = kernel.curves.evaluateCurve({ handle: handleRef.raw, t: 1 });
            if (evStart.ok) {
                const pt = new THREE.Vector3(evStart.value.point[0], evStart.value.point[1], evStart.value.point[2]);
                into.add(new CurveEndPointSnap("Beginning", pt, curveSnap, 0));
            }
            if (evEnd.ok) {
                const pt = new THREE.Vector3(evEnd.value.point[0], evEnd.value.point[1], evEnd.value.point[2]);
                into.add(new CurveEndPointSnap("End", pt, curveSnap, 1));
            }
        }
    }

    private snapMapFor(item: visual.Item): SnapMap {
        if (item instanceof visual.Solid) {
            return this.id2snaps.get(visual.Solid)!;
        } else if (item instanceof visual.SpaceInstance) {
            return this.id2snaps.get(visual.Curve3D)!;
        } else if (item instanceof visual.PlaneInstance) {
            return this.id2snaps.get(visual.Region)!;
        } else throw new Error(`Unsupported type: ${item.constructor.name}`);
    }

    private delete(item: visual.Item) {
        const id2snaps = this.snapMapFor(item);
        id2snaps.delete(item.simpleName);
        this.hidden.delete(item.simpleName);
        if (item instanceof visual.SpaceInstance) this.crosses.remove(item.simpleName);
    }

    private hide(item: visual.Item) {
        const id = item.simpleName;
        const id2snaps = this.snapMapFor(item);
        const info = id2snaps.get(id);
        if (info === undefined) return;
        id2snaps.delete(id);
        this.hidden.set(id, info);
    }

    private unhide(item: visual.Item) {
        const id = item.simpleName;
        const id2snaps = this.snapMapFor(item);
        const info = this.hidden.get(id);
        if (info === undefined) return;
        id2snaps.set(id, info);
        this.hidden.delete(id);
    }

    saveToMemento(): SnapMemento {
        const id2snaps = this.id2snaps;
        const id2snapsCopy = copyId2Snaps(id2snaps);

        return new SnapMemento(
            id2snapsCopy,
            new Map(this.hidden));
    }

    restoreFromMemento(m: SnapMemento) {
        (this.id2snaps as SnapManager['id2snaps']) = copyId2Snaps(m.id2snaps);
        (this.hidden as SnapManager['hidden']) = new Map(m.hidden);
    }

    clear() {
        this.id2snaps.clear();
        this.hidden.clear();
        this.init();
    }

    validate() {
        for (const [, snaps] of this.id2snaps) {
            for (const id of snaps.keys()) {
                console.assert(this.db.lookupItemById(id) !== undefined, "item in database", id);
            }
        }
        for (const id of this.hidden.keys()) {
            console.assert(this.db.lookupItemById(id) !== undefined, "item in database", id);
        }
    }

    debug() {
        console.group("Snaps");
        console.groupEnd();
    }
}

const origin = new THREE.Vector3();

export const originSnap = new PointSnap("Origin");
export const xAxisSnap = new AxisSnap("X", X, origin, Z);
export const yAxisSnap = new AxisSnap("Y", Y, origin, Z);
export const zAxisSnap = new AxisSnap("Z", Z, origin, Z);

function copyId2Snaps(id2snaps: ReadonlyMap<DisablableType, ReadonlyMap<gk.SimpleName, ReadonlySet<PointSnap>>>) {
    const id2snapsCopy = new Map<DisablableType, SnapMap>();
    for (const [key, value] of id2snaps) {
        id2snapsCopy.set(key, new Map(value));
    }
    return id2snapsCopy;
}
