import * as THREE from 'three';
import * as gk from '../../src/kernel/kernel';
import { ThreePointBoxFactory } from '../../src/commands/box/BoxFactory';
import CurveFactory from '../../src/commands/curve/CurveFactory';
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from '../../src/editor/MeshCreator';
import { SolidCopier } from '../../src/editor/SolidCopier';
import * as visual from '../../src/visual_model/VisualModel';
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let db: GeometryDatabase;
let materials: MaterialDatabase;
let signals: EditorSignals;

async function makeBoxModel(
    p1 = new THREE.Vector3(0, 0, 0),
    p2 = new THREE.Vector3(1, 0, 0),
    p3 = new THREE.Vector3(1, 1, 0),
    p4 = new THREE.Vector3(1, 1, 1),
): Promise<gk.Solid> {
    const factory = new ThreePointBoxFactory(db, materials, signals);
    factory.p1 = p1;
    factory.p2 = p2;
    factory.p3 = p3;
    factory.p4 = p4;
    return await factory.calculate() as gk.Solid;
}

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
});

test("addItem & lookup & removeItem", async () => {
    const box = await makeBoxModel();
    expect(db.items.length).toBe(0);
    expect(db.temporaryObjects.children.length).toBe(0);

    const v = await db.addItem(box) as visual.Solid;
    expect(db.lookup(v)).toBeTruthy();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(1);

    await db.removeItem(v);
    expect(() => db.lookup(v)).toThrow();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(0);
});

test("addItem with explicit name", async () => {
    const box1 = await makeBoxModel();
    const box2 = await makeBoxModel();
    expect(db.items.length).toBe(0);
    expect(db.temporaryObjects.children.length).toBe(0);

    const v = await db.addItem(box1, 'user', 100) as visual.Solid;
    expect(db.lookup(v)).toBeTruthy();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(1);

    const n = await db.addItem(box2) as visual.Solid;
    expect(n.simpleName).toBe(101);
    expect(db.lookup(v)).toBeTruthy();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(2);
});

test("addItem & replaceItem", async () => {
    const box = await makeBoxModel();
    expect(db.items.length).toBe(0);
    expect(db.temporaryObjects.children.length).toBe(0);

    const view1 = await db.addItem(box) as visual.Solid;
    const { view: lookedUp } = db.lookupItemById(view1.simpleName);
    expect(lookedUp).toBe(view1);

    const bbox = new THREE.Box3();
    bbox.setFromObject(view1);
    const center = new THREE.Vector3();
    bbox.getCenter(center);
    expect(center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0.5));

    const box2 = await makeBoxModel(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(-1, -1, 0),
        new THREE.Vector3(-1, -1, -1),
    );
    const view2 = await db.replaceItem(view1, box2);
    expect(view2.simpleName).not.toBe(view1.simpleName);

    bbox.setFromObject(view2);
    bbox.getCenter(center);
    expect(center).toApproximatelyEqual(new THREE.Vector3(-0.5, -0.5, -0.5));

    expect(() => db.lookupItemById(view1.simpleName)).toThrow();
});

test('lookupName & lookupByName', async () => {
    const box = await makeBoxModel();
    expect(db.items.length).toBe(0);
    expect(db.temporaryObjects.children.length).toBe(0);

    const view1 = await db.addItem(box) as visual.Solid;
    const name1 = db.lookupId(view1.simpleName)!;
    expect(db.lookupById(name1).view).toBe(view1);

    const box2 = await makeBoxModel(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(-1, -1, 0),
        new THREE.Vector3(-1, -1, -1),
    );
    const view2 = await db.replaceItem(view1, box2);
    expect(view2.simpleName).not.toBe(view1.simpleName);

    const name2 = db.lookupId(view2.simpleName)!;
    expect(name1).toBe(name2);
    expect(db.lookupById(name1).view).toBe(view2);

    await db.removeItem(view2);
    const name3 = db.lookupId(view1.simpleName);
    expect(name3).toBe(undefined);

    expect(() => db.lookupById(name1).view).toThrow();
});

test("saveToMemento & restoreFromMemento", async () => {
    const box = await makeBoxModel();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(0);

    const v = await db.addItem(box) as visual.Solid;
    expect(db.lookup(v)).toBeTruthy();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(1);

    const memento = db.saveToMemento();

    await db.removeItem(v);
    expect(() => db.lookup(v)).toThrow();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(0);

    db.restoreFromMemento(memento);

    expect(db.lookup(v)).toBeTruthy();
    expect(db.temporaryObjects.children.length).toBe(0);
    expect(db.items.length).toBe(1);
});

describe("addTemporaryItem", () => {
    test("cancel", async () => {
        const box = await makeBoxModel();
        expect(db.temporaryObjects.children.length).toBe(0);
        expect(db.items.length).toBe(0);

        const temp = await db.addTemporaryItem(box);
        expect(db.temporaryObjects.children.length).toBe(1);
        expect(db.items.length).toBe(0);

        temp.cancel();

        expect(db.temporaryObjects.children.length).toBe(0);
        expect(db.items.length).toBe(0);
    });
});

test("lookupControlPointById", async () => {
    const makeCurve = new CurveFactory(db, materials, signals);
    makeCurve.type = gk.SpaceType.Hermit3D;
    makeCurve.points.push(new THREE.Vector3(0, 0, 0));
    makeCurve.points.push(new THREE.Vector3(1, 0, 0));
    makeCurve.points.push(new THREE.Vector3(1, 1, 0));
    makeCurve.points.push(new THREE.Vector3(1, 1, 1));
    const instance = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
    expect(db.items.length).toBe(1);

    const controlPoints: visual.ControlPointGroup[] = [];
    instance.traverse(o => {
        if (o instanceof visual.ControlPointGroup) controlPoints.push(o);
    });
    expect(controlPoints.length).toBe(1);

    const { index, views } = db.lookupControlPointById(controlPoints[0].get(0).simpleName);
    expect(views.size).toBe(1);
    expect(index).toBe(0);

    await db.removeItem(instance);
    expect(() => db.lookupControlPointById(controlPoints[0].get(0).simpleName)).toThrow();
});

test("find", async () => {
    const box = await makeBoxModel();
    expect(db.find(visual.Solid).length).toBe(0);

    const v = await db.addItem(box) as visual.Solid;

    const [{ view }] = db.find(visual.Solid);
    expect(view).toBe(v);

    expect(db.find(visual.SpaceInstance).length).toBe(0);
    expect(db.find(visual.PlaneInstance).length).toBe(0);
});

test("duplicate solid", async () => {
    const box = await makeBoxModel();
    const view = await db.addItem(box) as visual.Solid;
    const dup = await db.duplicate(view);
    expect(dup).not.toBe(view);

    const bbox_original = new THREE.Box3();
    bbox_original.setFromObject(view);

    const bbox_dup = new THREE.Box3();
    bbox_dup.setFromObject(dup);

    expect(bbox_original.equals(bbox_dup)).toBe(true);
});

test("duplicate edge", async () => {
    const box = await makeBoxModel();
    const view = await db.addItem(box) as visual.Solid;
    const edge = view.edges.get(0);
    const dup = await db.duplicate(edge);
    expect(dup).toBeInstanceOf(visual.SpaceInstance);

    const bbox = new THREE.Box3();
    bbox.setFromObject(view);
    const center = new THREE.Vector3();
    bbox.getCenter(center);
    expect(center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0.5));
    expect(bbox.min).toApproximatelyEqual(new THREE.Vector3());
    expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 1));
});

test("serialize & deserialize", async () => {
    const box = await makeBoxModel();
    const view = await db.addItem(box, 'user', 10) as visual.Solid;
    const data = await db.serialize();
    expect(view.simpleName).toBe(10);

    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
    expect(db.items.length).toBe(0);

    await db.deserialize(data);
    expect(db.items.length).toBe(1);
    expect(db.items[0].view).toBeInstanceOf(visual.Solid);
});
