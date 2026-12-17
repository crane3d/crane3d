import * as THREE from "three";
import * as gk from '../src/kernel/kernel';
import { CenterCircleFactory } from "../src/commands/circle/CircleFactory";
import CurveFactory from "../src/commands/curve/CurveFactory";
import { CornerRectangleFactory } from '../src/commands/rect/RectangleFactory';
import { PlanarCurveDatabase } from "../src/editor/curves/PlanarCurveDatabase";
import { EditorSignals } from '../src/editor/EditorSignals';
import { GeometryDatabase } from '../src/editor/GeometryDatabase';
import MaterialDatabase from '../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from '../src/editor/MeshCreator';
import { SolidCopier } from "../src/editor/SolidCopier";
import * as visual from '../src/visual_model/VisualModel';
import { FakeMaterials } from "../__mocks__/FakeMaterials";
import './matchers';

let db: GeometryDatabase;
let materials: MaterialDatabase;
let makeCircle1: CenterCircleFactory;
let makeCircle2: CenterCircleFactory;
let makeCircle3: CenterCircleFactory;
let makeCurve1: CurveFactory;
let curves: PlanarCurveDatabase;
let signals: EditorSignals;

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
    curves = new PlanarCurveDatabase(db);
    makeCircle1 = new CenterCircleFactory(db, materials, signals);
    makeCircle2 = new CenterCircleFactory(db, materials, signals);
    makeCircle3 = new CenterCircleFactory(db, materials, signals);
    makeCurve1 = new CurveFactory(db, materials, signals);
});

afterEach(() => {
    curves.validate();
});

test('adding and deleting a circle tracks kernel curve handles without fragmenting db items', async () => {
    makeCircle1.center = new THREE.Vector3(0, -1.1, 0);
    makeCircle1.radius = 1;
    const circle1 = await makeCircle1.commit() as visual.SpaceInstance<visual.Curve3D>;
    expect(db.items.length).toBe(1);

    await curves.add(circle1);
    expect(db.items.length).toBe(1);
    expect(curves.getKernelCurveHandles().length).toBe(1);

    await curves.remove(circle1);
    await db.removeItem(circle1);
    expect(db.items.length).toBe(0);
    expect(curves.getKernelCurveHandles().length).toBe(0);
});

test('three intersecting circles added then deleted', async () => {
    makeCircle1.center = new THREE.Vector3(0, -1.1, 0);
    makeCircle1.radius = 1;
    const circle1 = await makeCircle1.commit() as visual.SpaceInstance<visual.Curve3D>;
    await curves.add(circle1);
    expect(curves.getKernelCurveHandles().length).toBe(1);

    makeCircle2.center = new THREE.Vector3(0, 0, 0);
    makeCircle2.radius = 1;
    const circle2 = await makeCircle2.commit() as visual.SpaceInstance<visual.Curve3D>;
    await curves.add(circle2);
    expect(curves.getKernelCurveHandles().length).toBe(2);

    makeCircle3.center = new THREE.Vector3(0, 1.1, 0);
    makeCircle3.radius = 1;
    const circle3 = await makeCircle3.commit() as visual.SpaceInstance<visual.Curve3D>;
    await curves.add(circle3);
    expect(curves.getKernelCurveHandles().length).toBe(3);

    await curves.remove(circle3);
    await db.removeItem(circle3);
    expect(curves.getKernelCurveHandles().length).toBe(2);

    await curves.remove(circle2);
    await db.removeItem(circle2);
    expect(curves.getKernelCurveHandles().length).toBe(1);
});

test('open polylines and closed rectangles register kernel curve handles', async () => {
    makeCurve1.type = gk.SpaceType.Polyline3D;
    makeCurve1.points.push(new THREE.Vector3());
    makeCurve1.points.push(new THREE.Vector3(-2, 4, 0));
    makeCurve1.points.push(new THREE.Vector3(-4, -4, 0));
    const line = await makeCurve1.commit() as visual.SpaceInstance<visual.Curve3D>;
    await curves.add(line);
    expect(curves.getKernelCurveHandles().length).toBe(1);

    const makeRectangle = new CornerRectangleFactory(db, materials, signals);
    makeRectangle.p1 = new THREE.Vector3(-1, -1, 0);
    makeRectangle.p2 = new THREE.Vector3(1, 1, 0);
    const rectangle = await makeRectangle.commit() as visual.SpaceInstance<visual.Curve3D>;
    await curves.add(rectangle);
    expect(curves.getKernelCurveHandles().length).toBe(2);
});

test('commit handles added, dirty, and deleted transactions', async () => {
    makeCircle1.center = new THREE.Vector3(0, 0, 0);
    makeCircle1.radius = 1;
    const circle1 = await makeCircle1.commit() as visual.SpaceInstance<visual.Curve3D>;

    await curves.commit({ added: new Set([circle1.simpleName]), dirty: new Set(), deleted: new Set() });
    expect(curves.getKernelCurveHandles().length).toBe(1);

    await curves.commit({ added: new Set(), dirty: new Set([circle1.simpleName]), deleted: new Set() });
    expect(curves.getKernelCurveHandles().length).toBe(1);

    const tx = curves.cascade(circle1);
    expect(tx.deleted.has(circle1.simpleName)).toBe(true);
    await curves.commit(tx);
    expect(curves.getKernelCurveHandles().length).toBe(0);
});

test('clear and memento save/restore work cleanly', async () => {
    makeCircle1.center = new THREE.Vector3(0, 0, 1);
    makeCircle1.radius = 1;
    const circle1 = await makeCircle1.commit() as visual.SpaceInstance<visual.Curve3D>;
    await curves.add(circle1);
    expect(curves.getKernelCurveHandles().length).toBe(1);

    const memento = curves.saveToMemento();
    curves.clear();
    expect(curves.getKernelCurveHandles().length).toBe(0);

    curves.restoreFromMemento(memento);
    expect(curves.lookup(circle1)).toBeUndefined();
});
