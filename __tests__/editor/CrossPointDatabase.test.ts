import * as THREE from "three";
import { HandleRef } from '../../src/kernel/index';
import { CenterCircleFactory } from "../../src/commands/circle/CircleFactory";
import { CrossPointDatabase } from "../../src/editor/curves/CrossPointDatabase";
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let db: GeometryDatabase;
let materials: MaterialDatabase;
let makeCircle1: CenterCircleFactory;
let makeCircle2: CenterCircleFactory;
let makeCircle3: CenterCircleFactory;
let crosses: CrossPointDatabase;
let signals: EditorSignals;
let handles: HandleRef[];

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
    crosses = new CrossPointDatabase();
    makeCircle1 = new CenterCircleFactory(db, materials, signals);
    makeCircle2 = new CenterCircleFactory(db, materials, signals);
    makeCircle3 = new CenterCircleFactory(db, materials, signals);
    handles = [];
});

afterEach(() => {
    crosses.validate();
    for (const h of handles) h.release();
});

async function makeCircleHandle(factory: CenterCircleFactory, center: THREE.Vector3, radius: number): Promise<HandleRef> {
    factory.center = center;
    factory.radius = radius;
    const ref = await factory.calculate() as unknown as HandleRef;
    handles.push(ref);
    return ref;
}

test("two intersecting circles, add & remove", async () => {
    const circle1 = await makeCircleHandle(makeCircle1, new THREE.Vector3(0, -0.1, 0), 1);
    crosses.add(0, circle1);
    expect(crosses.crosses.size).toBe(0);

    const circle2 = await makeCircleHandle(makeCircle2, new THREE.Vector3(0, 0.1, 0), 1);
    crosses.add(1, circle2);
    expect(crosses.crosses.size).toBe(2);

    crosses.remove(1);
    expect(crosses.crosses.size).toBe(0);
});

test("two intersecting circles, add & remove in reverse order", async () => {
    const circle1 = await makeCircleHandle(makeCircle1, new THREE.Vector3(0, -0.1, 0), 1);
    crosses.add(0, circle1);
    expect(crosses.crosses.size).toBe(0);

    const circle2 = await makeCircleHandle(makeCircle2, new THREE.Vector3(0, 0.1, 0), 1);
    crosses.add(1, circle2);
    expect(crosses.crosses.size).toBe(2);

    crosses.remove(0);
    expect(crosses.crosses.size).toBe(0);

    crosses.remove(1);
    expect(crosses.crosses.size).toBe(0);
});

test("two intersecting circles, add & remove in reverse order with hierarchical dbs", async () => {
    const circle1 = await makeCircleHandle(makeCircle1, new THREE.Vector3(0, -0.1, 0), 1);
    crosses.add(0, circle1);
    expect(crosses.crosses.size).toBe(0);

    const circle2 = await makeCircleHandle(makeCircle2, new THREE.Vector3(0, 0.1, 0), 1);
    const curves_wrapped = new CrossPointDatabase(crosses);

    curves_wrapped.add(1, circle2);
    expect(crosses.crosses.size).toBe(0);
    expect(curves_wrapped.crosses.size).toBe(2);

    crosses.remove(0);
    expect(crosses.crosses.size).toBe(0);
});

test('two non-intersecting circles', async () => {
    const circle1 = await makeCircleHandle(makeCircle1, new THREE.Vector3(0, 0, 0), 1);
    crosses.add(0, circle1);
    expect(crosses.crosses.size).toBe(0);

    const circle2 = await makeCircleHandle(makeCircle2, new THREE.Vector3(0, 5, 0), 1);
    expect(crosses.crosses.size).toBe(0);

    crosses.add(1, circle2);
    expect(crosses.crosses.size).toBe(0);

    crosses.remove(1);
    expect(crosses.crosses.size).toBe(0);
});

test('three intersecting circles, added then deleted', async () => {
    const circle1 = await makeCircleHandle(makeCircle1, new THREE.Vector3(0, -1.1, 0), 1);
    expect(crosses.crosses.size).toBe(0);

    crosses.add(0, circle1);
    expect(crosses.crosses.size).toBe(0);

    const circle2 = await makeCircleHandle(makeCircle2, new THREE.Vector3(0, 0, 0), 1);
    expect(crosses.crosses.size).toBe(0);

    crosses.add(1, circle2);
    expect(crosses.crosses.size).toBe(2);

    const circle3 = await makeCircleHandle(makeCircle3, new THREE.Vector3(0, 1.1, 0), 1);
    expect(crosses.crosses.size).toBe(2);

    crosses.add(2, circle3);
    expect(crosses.crosses.size).toBe(4);

    crosses.remove(2);
    expect(crosses.crosses.size).toBe(2);

    crosses.remove(1);
    expect(crosses.crosses.size).toBe(0);
});
