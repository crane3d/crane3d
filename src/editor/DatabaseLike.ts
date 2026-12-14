import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial';
import * as gk from '../kernel/kernel';
import { HandleRef } from '../kernel/index';
import * as visual from '../visual_model/VisualModel';
import { BetterRaycastingPointsMaterial } from '../visual_model/VisualModelRaycasting';
import { SolidCopierPool } from './SolidCopier';

export type Agent = 'user' | 'automatic';

export interface TemporaryObject {
    get underlying(): THREE.Object3D;
    cancel(): void;
    show(): void;
    hide(): void;
}

export type TopologyData = { model: gk.TopologyItem, views: Set<visual.Face | visual.CurveEdge> };
export type ControlPointData = { index: number, views: Set<visual.ControlPoint> };

export interface MaterialOverride {
    region?: THREE.Material;
    line?: LineMaterial;
    controlPoint?: BetterRaycastingPointsMaterial;
    mesh?: THREE.Material;
    surface?: THREE.Material;
}

export interface DatabaseLike {
    get version(): number;
    addItem(model: gk.Solid, agent?: Agent): Promise<visual.Solid>;
    addItem(model: gk.SpaceInstance, agent?: Agent): Promise<visual.SpaceInstance<visual.Curve3D>>;
    addItem(model: gk.PlaneInstance, agent?: Agent): Promise<visual.PlaneInstance<visual.Region>>;
    addItem(model: HandleRef, agent?: Agent): Promise<visual.Solid>;
    addItem(model: gk.Item | HandleRef, agent?: Agent): Promise<visual.Item>;

    replaceItem(from: visual.Solid, model: gk.Solid, agent?: Agent): Promise<visual.Solid>;
    replaceItem<T extends visual.SpaceItem>(from: visual.SpaceInstance<T>, model: gk.SpaceInstance, agent?: Agent): Promise<visual.SpaceInstance<visual.Curve3D>>;
    replaceItem<T extends visual.PlaneItem>(from: visual.PlaneInstance<T>, model: gk.PlaneInstance, agent?: Agent): Promise<visual.PlaneInstance<visual.Region>>;
    replaceItem(from: visual.Item, model: gk.Item, agent?: Agent): Promise<visual.Item>;
    replaceItem(from: visual.Solid, model: HandleRef, agent?: Agent): Promise<visual.Solid>;
    replaceItem(from: visual.Item, model: gk.Item | HandleRef, agent?: Agent): Promise<visual.Item>;
    replaceItem(from: visual.Item, model: gk.Item | HandleRef): Promise<visual.Item>;

    removeItem(view: visual.Item, agent?: Agent): Promise<void>;

    duplicate(model: visual.Solid): Promise<visual.Solid>;
    duplicate<T extends visual.SpaceItem>(model: visual.SpaceInstance<T>): Promise<visual.SpaceInstance<T>>;
    duplicate<T extends visual.PlaneItem>(model: visual.PlaneInstance<T>): Promise<visual.PlaneInstance<T>>;
    duplicate(model: visual.CurveEdge): Promise<visual.SpaceInstance<visual.Curve3D>>;

    addPhantom(object: gk.Item | HandleRef, materials?: MaterialOverride): Promise<TemporaryObject>;
    addTemporaryItem(object: gk.Item | HandleRef): Promise<TemporaryObject>;
    replaceWithTemporaryItem(from: visual.Item, object: gk.Item | HandleRef): Promise<TemporaryObject>;
    optimization<T>(from: visual.Item, fast: () => T, ifDisallowed: () => T): T;

    clearTemporaryObjects(): void;
    readonly temporaryObjects: THREE.Scene; // FIXME: should this really be public?
    readonly phantomObjects: THREE.Scene;

    lookup(object: visual.Solid): gk.Solid;
    lookup(object: visual.SpaceInstance<visual.Curve3D>): gk.SpaceInstance;
    lookup(object: visual.PlaneInstance<visual.Region>): gk.PlaneInstance;
    lookup(object: visual.Item): gk.Item;
    lookupHandle?(object: visual.Item): HandleRef | undefined;

    // TODO: rename lookup by version
    lookupItemById(id: gk.SimpleName): { view: visual.Item; model: gk.Item; };

    hasTopologyItem(id: string): boolean;
    lookupTopologyItemById(id: string): TopologyData;
    lookupTopologyItem(object: visual.Face): gk.Face;
    lookupTopologyItem(object: visual.CurveEdge): gk.CurveEdge;
    lookupControlPointById(id: string): ControlPointData;

    find(klass: typeof visual.PlaneInstance, includeAutomatics?: boolean): { view: visual.PlaneInstance<visual.Region>; model: gk.PlaneInstance; }[];
    find(klass: typeof visual.SpaceInstance, includeAutomatics?: boolean): { view: visual.SpaceInstance<visual.Curve3D>; model: gk.SpaceInstance; }[];
    find(klass: typeof visual.Solid, includeAutomatics?: boolean): { view: visual.Solid; model: gk.Solid; }[];
    findAll(includeAutomatics?: boolean): { view: visual.Item, model: gk.Solid }[];

    lookupId(version: gk.SimpleName): number | undefined;
    lookupById(name: gk.SimpleName): { view: visual.Item; model: gk.Item; };
    pool(solid: gk.Solid, size: number): SolidCopierPool;

    deserialize(data: Buffer): Promise<visual.Item[]>;
    load(model: gk.Model | gk.Assembly): Promise<visual.Item[]>;
}
