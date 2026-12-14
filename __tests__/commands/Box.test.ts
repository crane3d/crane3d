import * as THREE from "three";
import { CenterBoxFactory, CornerBoxFactory, PossiblyBooleanCenterBoxFactory, PossiblyBooleanCornerBoxFactory, ThreePointBoxFactory } from "../../src/commands/box/BoxFactory";
import SphereFactory from "../../src/commands/sphere/SphereFactory";
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import { getKernel, HandleRef } from '../../src/kernel/index';
import * as visual from '../../src/visual_model/VisualModel';
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let db: GeometryDatabase;
let materials: Required<MaterialDatabase>;
let signals: EditorSignals;

beforeAll(() => {
    getKernel().lifecycle.init();
});

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
});

afterEach(() => {
    db.clear();
});

describe(ThreePointBoxFactory, () => {
    let makeBox: ThreePointBoxFactory;

    beforeEach(() => {
        makeBox = new ThreePointBoxFactory(db, materials, signals);
    });

    test('creates unit box via SMLib with accurate bbox, volume, and faceCount', async () => {
        makeBox.p1 = new THREE.Vector3();
        makeBox.p2 = new THREE.Vector3(1, 0, 0);
        makeBox.p3 = new THREE.Vector3(1, 1, 0);
        makeBox.p4 = new THREE.Vector3(1, 1, 1);
        const item = await makeBox.commit() as visual.Solid;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 1));

        const handle = db.lookupHandle(item);
        expect(handle).toBeDefined();
        const props = getKernel().queries.computeMassProperties(handle!.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo(1, 3);
            expect(props.value.faceCount).toBe(6);
        }
        expect(item.faces.faces.length).toBe(6);
    });
});

describe(CornerBoxFactory, () => {
    let makeBox: CornerBoxFactory;
    beforeEach(() => {
        makeBox = new CornerBoxFactory(db, materials, signals);
    });

    test('creates box across negative and positive coordinates', async () => {
        makeBox.p1 = new THREE.Vector3(-1, -1, 0);
        makeBox.p2 = new THREE.Vector3(1, 1, 0);
        makeBox.p3 = new THREE.Vector3(0, 0, 1);

        const item = await makeBox.commit() as visual.Solid;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0, 0, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, -1, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 1));

        const handle = db.lookupHandle(item)!;
        const props = getKernel().queries.computeMassProperties(handle.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo(4, 3);
            expect(props.value.faceCount).toBe(6);
        }
    });

    test('heightNormal & quaternion (origin to +X/+Y)', async () => {
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(1, 1, 0);
        makeBox.p3 = new THREE.Vector3(0, 0, 1);
        makeBox.orientation = new THREE.Quaternion();
        expect(makeBox.heightNormal).toApproximatelyEqual(new THREE.Vector3(0, 0, 1));
    });

    test('heightNormal & quaternion (+X/+Y to origin)', async () => {
        makeBox.p1 = new THREE.Vector3(1, 1, 0);
        makeBox.p2 = new THREE.Vector3(0, 0, 0);
        makeBox.p3 = new THREE.Vector3(0, 0, 1);
        makeBox.orientation = new THREE.Quaternion();
        expect(makeBox.heightNormal).toApproximatelyEqual(new THREE.Vector3(0, 0, 1));
    });

    test('orientation of box quadrant 1', async () => {
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(1, 1, 0);
        makeBox.p3 = new THREE.Vector3(0, 0, 1);
        makeBox.orientation = new THREE.Quaternion();
        expect(makeBox.width).toBe(1);
        expect(makeBox.length).toBe(1);
        expect(makeBox.height).toBe(1);
        const item = await makeBox.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 1));
        expect(makeBox.heightNormal).toApproximatelyEqual(new THREE.Vector3(0, 0, 1));
    });

    test('orientation of box quadrant 2', async () => {
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(-1, 1, 0);
        makeBox.p3 = new THREE.Vector3(-1, 1, 1);
        makeBox.orientation = new THREE.Quaternion();
        expect(makeBox.width).toBe(1);
        expect(makeBox.length).toBe(1);
        expect(makeBox.height).toBe(1);
        const item = await makeBox.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(-0.5, 0.5, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(0, 1, 1));
        expect(makeBox.heightNormal).toApproximatelyEqual(new THREE.Vector3(0, 0, -1));
    });

    test('orientation of box quadrant 3', async () => {
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(-1, -1, 0);
        makeBox.p3 = new THREE.Vector3(-1, -1, -1);
        makeBox.orientation = new THREE.Quaternion();
        expect(makeBox.width).toBe(1);
        expect(makeBox.length).toBe(1);
        expect(makeBox.height).toBe(1);
        const item = await makeBox.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(-0.5, -0.5, -0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, -1, -1));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(makeBox.heightNormal).toApproximatelyEqual(new THREE.Vector3(0, 0, 1));
    });
});

describe(CenterBoxFactory, () => {
    let makeBox: CenterBoxFactory;
    beforeEach(() => {
        makeBox = new CenterBoxFactory(db, materials, signals);
    });

    test('creates centered box', async () => {
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(1, 1, 0);
        makeBox.p3 = new THREE.Vector3(0, 0, 1);

        const item = await makeBox.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0, 0, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, -1, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 1));
    });
});

describe(PossiblyBooleanCenterBoxFactory, () => {
    let makeBox: PossiblyBooleanCenterBoxFactory;

    beforeEach(() => {
        makeBox = new PossiblyBooleanCenterBoxFactory(db, materials, signals);
    });

    test('creates standalone box when targets is empty', async () => {
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(1, 1, 0);
        makeBox.p3 = new THREE.Vector3(0, 0, 1);

        const items = await makeBox.commit() as visual.SpaceItem[];
        expect(items.length).toBe(1);

        const bbox = new THREE.Box3().setFromObject(items[0]);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0, 0, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, -1, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 1));
    });

    test('SphereFactory commits valid sphere with volume 4/3*pi*r^3', async () => {
        const makeSphere = new SphereFactory(db, materials, signals);
        makeSphere.center = new THREE.Vector3(0, 0, 0);
        makeSphere.radius = 2;
        const sphere = await makeSphere.commit() as visual.Solid;

        const handle = db.lookupHandle(sphere)!;
        const props = getKernel().queries.computeMassProperties(handle.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo((4 / 3) * Math.PI * 8, 2);
        }
    });

    test('boolean union with existing solid via SMLib', async () => {
        const kernel = getKernel();
        const baseline = kernel.lifecycle.getHandleStats();
        const baselineActive = baseline.ok ? baseline.value.activeBrepCount : 0;

        // First box: [0,2] x [0,2] x [0,2], volume = 8
        const box1Factory = new ThreePointBoxFactory(db, materials, signals);
        box1Factory.p1 = new THREE.Vector3(0, 0, 0);
        box1Factory.p2 = new THREE.Vector3(2, 0, 0);
        box1Factory.p3 = new THREE.Vector3(2, 2, 0);
        box1Factory.p4 = new THREE.Vector3(2, 2, 2);
        const solid1 = await box1Factory.commit() as visual.Solid;
        const h1 = db.lookupHandle(solid1)!;

        // Second box: [1,3] x [0,2] x [0,2], volume = 8, overlap = [1,2]x[0,2]x[0,2] = 4 => union = 12
        const box2Factory = new ThreePointBoxFactory(db, materials, signals);
        box2Factory.p1 = new THREE.Vector3(1, 0, 0);
        box2Factory.p2 = new THREE.Vector3(3, 0, 0);
        box2Factory.p3 = new THREE.Vector3(3, 2, 0);
        box2Factory.p4 = new THREE.Vector3(3, 2, 2);
        const solid2 = await box2Factory.commit() as visual.Solid;
        const h2 = db.lookupHandle(solid2)!;

        const unionRes = kernel.solids.booleanUnion({ target: h1.raw, tools: [h2.raw] });
        expect(unionRes.ok).toBe(true);
        if (unionRes.ok) {
            const props = kernel.queries.computeMassProperties(unionRes.value.handle);
            expect(props.ok).toBe(true);
            if (props.ok) {
                expect(props.value.volume).toBeCloseTo(12, 2);
            }
            kernel.lifecycle.disposeHandle(unionRes.value.handle);
        }

        await db.removeItem(solid1);
        await db.removeItem(solid2);
        const after = kernel.lifecycle.getHandleStats();
        expect(after.ok).toBe(true);
        if (after.ok) {
            expect(after.value.activeBrepCount).toBe(baselineActive);
        }
    });
});

describe('GeometryDatabase HandleRef lifecycle, replace, and undo/redo (T1.3)', () => {
    test('replaceItem and undo/redo mementos reclaim native handles with zero leaks', async () => {
        const kernel = getKernel();
        const baselineStats = kernel.lifecycle.getHandleStats();
        expect(baselineStats.ok).toBe(true);
        const baselineActive = baselineStats.ok ? baselineStats.value.activeBrepCount : 0;

        const m0 = db.saveToMemento();

        // 1. Create a 2x2x2 box (volume = 8)
        const makeBox = new ThreePointBoxFactory(db, materials, signals);
        makeBox.p1 = new THREE.Vector3(0, 0, 0);
        makeBox.p2 = new THREE.Vector3(2, 0, 0);
        makeBox.p3 = new THREE.Vector3(2, 2, 0);
        makeBox.p4 = new THREE.Vector3(2, 2, 2);
        const solid1 = await makeBox.commit() as visual.Solid;
        const handle1 = db.lookupHandle(solid1)!;
        expect(handle1.isDisposed).toBe(false);

        const m1 = db.saveToMemento();

        // 2. Replace solid1 with a 3x3x3 box (volume = 27)
        const raw2 = kernel.primitives.createBox({ center: [0, 0, 0], size: [3, 3, 3] });
        expect(raw2.ok).toBe(true);
        if (!raw2.ok) return;
        const ref2 = new HandleRef(raw2.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        const solid2 = await db.replaceItem(solid1, ref2);
        ref2.release();

        const m2 = db.saveToMemento();

        // Verify replacement solid properties
        const handle2 = db.lookupHandle(solid2)!;
        const props2 = kernel.queries.computeMassProperties(handle2.raw);
        expect(props2.ok).toBe(true);
        if (props2.ok) {
            expect(props2.value.volume).toBeCloseTo(27, 3);
            expect(props2.value.faceCount).toBe(6);
        }

        // 3. Undo to m1: handle1 must still be alive because m1 retained it!
        db.restoreFromMemento(m1);
        expect(handle1.isDisposed).toBe(false);
        expect(db.lookupHandle(solid1)).toBe(handle1);

        // 4. Redo to m2: handle2 must still be alive!
        db.restoreFromMemento(m2);
        expect(handle2.isDisposed).toBe(false);
        expect(db.lookupHandle(solid2)).toBe(handle2);

        // 5. Undo to m0 and dispose all mementos + clear DB -> all native handles reclaimed
        db.restoreFromMemento(m0);
        m0.dispose();
        m1.dispose();
        m2.dispose();
        db.clear();

        expect(handle1.isDisposed).toBe(true);
        expect(handle2.isDisposed).toBe(true);
        const afterStats = kernel.lifecycle.getHandleStats();
        expect(afterStats.ok).toBe(true);
        if (afterStats.ok) {
            expect(afterStats.value.activeBrepCount).toBe(baselineActive);
        }
    });
});
