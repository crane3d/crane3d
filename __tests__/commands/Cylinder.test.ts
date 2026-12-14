import * as THREE from "three";
import CylinderFactory, { PossiblyBooleanCylinderFactory } from "../../src/commands/cylinder/CylinderFactory";
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import { getKernel } from '../../src/kernel/index';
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

describe(CylinderFactory, () => {
    let makeCylinder: CylinderFactory;

    beforeEach(() => {
        makeCylinder = new CylinderFactory(db, materials, signals);
    });

    test('upright cylinder has accurate bbox, volume, and faceCount', async () => {
        makeCylinder.p0 = new THREE.Vector3();
        makeCylinder.p1 = new THREE.Vector3(1, 0, 0);
        makeCylinder.p2 = new THREE.Vector3(0, 0, 10);
        const item = await makeCylinder.commit() as visual.Solid;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0, 0, 5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, -1, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 10));

        const handle = db.lookupHandle(item)!;
        const props = getKernel().queries.computeMassProperties(handle.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo(Math.PI * 1 * 1 * 10, 2);
            expect(props.value.faceCount).toBe(3);
        }
    });

    test('sideways that starts off vertical but ends sideways X cylinder', async () => {
        makeCylinder.p0 = new THREE.Vector3();
        makeCylinder.p1 = new THREE.Vector3(1, 0, 0);
        makeCylinder.p2 = new THREE.Vector3(10, 0, 0);
        const item = await makeCylinder.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(5, 0, 0));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, -1, -1));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(10, 1, 1));
    });

    test('sideways that starts off vertical but ends sideways Y cylinder', async () => {
        makeCylinder.p0 = new THREE.Vector3();
        makeCylinder.p1 = new THREE.Vector3(1, 0, 0);
        makeCylinder.p2 = new THREE.Vector3(0, 10, 0);
        const item = await makeCylinder.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0, 5, 0));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, 0, -1));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 10, 1));
    });

    test('sideways but not based in origin and going diagonal', async () => {
        makeCylinder.p0 = new THREE.Vector3(1, 1, 1);
        makeCylinder.p1 = new THREE.Vector3();
        makeCylinder.p2 = new THREE.Vector3(9, 0, 0);
        const item = await makeCylinder.commit() as visual.SpaceItem;
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(5, 0.5, 0.5));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0.69, -1.72, -1.72));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(9.3, 2.72, 2.72));
    });
});

describe(PossiblyBooleanCylinderFactory, () => {
    let makeCylinder: PossiblyBooleanCylinderFactory;

    beforeEach(() => {
        makeCylinder = new PossiblyBooleanCylinderFactory(db, materials, signals);
    });

    describe('commit', () => {
        test('creates standalone cylinder when targets is empty', async () => {
            makeCylinder.p0 = new THREE.Vector3();
            makeCylinder.p1 = new THREE.Vector3(1, 0, 0);
            makeCylinder.p2 = new THREE.Vector3(0, 0, 10);
            const items = await makeCylinder.commit() as visual.SpaceItem[];
            expect(items.length).toBe(1);
            const bbox = new THREE.Box3().setFromObject(items[0]);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            expect(center).toApproximatelyEqual(new THREE.Vector3(0, 0, 5));
            expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, -1, 0));
            expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 10));
        });

        test('preview update and cancel releases temporary native handles', async () => {
            const kernel = getKernel();
            const before = kernel.lifecycle.getHandleStats();
            const baselineActive = before.ok ? before.value.activeBrepCount : 0;

            makeCylinder.p0 = new THREE.Vector3();
            makeCylinder.p1 = new THREE.Vector3(2, 0, 0);
            makeCylinder.p2 = new THREE.Vector3(0, 0, 5);
            await makeCylinder.update();
            makeCylinder.cancel();

            const after = kernel.lifecycle.getHandleStats();
            expect(after.ok).toBe(true);
            if (after.ok) {
                expect(after.value.activeBrepCount).toBe(baselineActive);
            }
        });

        test('boolean union with existing solid via SMLib', async () => {
            const kernel = getKernel();
            const baseline = kernel.lifecycle.getHandleStats();
            const baselineActive = baseline.ok ? baseline.value.activeBrepCount : 0;

            // Cylinder r=1, h=4, volume = 4*pi
            const cylFactory = new CylinderFactory(db, materials, signals);
            cylFactory.p0 = new THREE.Vector3(0, 0, 0);
            cylFactory.p1 = new THREE.Vector3(1, 0, 0);
            cylFactory.p2 = new THREE.Vector3(0, 0, 4);
            const cylSolid = await cylFactory.commit() as visual.Solid;
            const cylHandle = db.lookupHandle(cylSolid)!;

            // Coaxial taller cylinder r=1, h=6 shifted +2 in Z (covers [2,6], overlap [2,4] = 2*pi => union = 6*pi)
            const cyl2Res = kernel.primitives.createCylinder({
                origin: [0, 0, 2],
                axis: [0, 0, 1],
                radius: 1,
                height: 4,
            });
            expect(cyl2Res.ok).toBe(true);
            if (!cyl2Res.ok) return;

            const unionRes = kernel.solids.booleanUnion({ target: cylHandle.raw, tools: [cyl2Res.value] });
            expect(unionRes.ok).toBe(true);
            if (unionRes.ok) {
                const props = kernel.queries.computeMassProperties(unionRes.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    expect(props.value.volume).toBeCloseTo(Math.PI * 6, 1);
                }
                kernel.lifecycle.disposeHandle(unionRes.value.handle);
            }

            kernel.lifecycle.disposeHandle(cyl2Res.value);
            await db.removeItem(cylSolid);
            const after = kernel.lifecycle.getHandleStats();
            expect(after.ok).toBe(true);
            if (after.ok) {
                expect(after.value.activeBrepCount).toBe(baselineActive);
            }
        });
    });
});
