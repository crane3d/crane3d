import * as THREE from "three";
import { PossiblyBooleanThreePointBoxFactory } from "../../src/commands/box/BoxFactory";
import { CenterCircleFactory, EditCircleFactory } from "../../src/commands/circle/CircleFactory";
import { EditableCylinderFactory } from "../../src/commands/cylinder/CylinderFactory";
import { ThreePointEllipseFactory } from "../../src/commands/ellipse/EllipseFactory";
import { PhantomLineFactory } from "../../src/commands/line/LineFactory";
import { EditThreePointRectangleFactory, ThreePointRectangleFactory } from "../../src/commands/rect/RectangleFactory";
import { PossiblyBooleanSphereFactory } from "../../src/commands/sphere/SphereFactory";
import { SpiralFactory } from "../../src/commands/spiral/SpiralFactory";
import { EditorSignals } from "../../src/editor/EditorSignals";
import { GeometryDatabase } from "../../src/editor/GeometryDatabase";
import MaterialDatabase from "../../src/editor/MaterialDatabase";
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import { getKernel, HandleRef } from "../../src/kernel/index";
import * as visual from "../../src/visual_model/VisualModel";
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import "../matchers";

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

describe('Missing core SMLib-native factories', () => {
    test('SpiralFactory creates helical curve with accurate height and radius', async () => {
        const factory = new SpiralFactory(db, materials, signals);
        factory.p1 = new THREE.Vector3(0, 0, 0);
        factory.p2 = new THREE.Vector3(0, 0, 10);
        factory.p3 = new THREE.Vector3(2, 0, 0);
        factory.radius = 2;
        factory.step = 3;
        factory.degrees = 0;

        const curve = await factory.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(curve).toBeDefined();
        const bbox = new THREE.Box3().setFromObject(curve);
        expect(bbox.max.z - bbox.min.z).toBeCloseTo(10, 1);
        expect(Math.max(Math.abs(bbox.min.x), Math.abs(bbox.max.x))).toBeCloseTo(2, 1);
    });

    test('ThreePointEllipseFactory creates ellipse from diameter endpoints and minor point', async () => {
        const factory = new ThreePointEllipseFactory(db, materials, signals);
        factory.p1 = new THREE.Vector3(-4, 0, 0);
        factory.p2 = new THREE.Vector3(4, 0, 0);
        factory.p3 = new THREE.Vector3(0, 2, 0);

        const ellipse = await factory.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(ellipse).toBeDefined();
        const bbox = new THREE.Box3().setFromObject(ellipse);
        expect(bbox.min.x).toBeCloseTo(-4, 1);
        expect(bbox.max.x).toBeCloseTo(4, 1);
        expect(bbox.min.y).toBeCloseTo(-2, 1);
        expect(bbox.max.y).toBeCloseTo(2, 1);
    });

    test('PhantomLineFactory returns empty calculate() and a dashed phantom handle', async () => {
        const factory = new PhantomLineFactory(db, materials, signals);
        factory.p1 = new THREE.Vector3(0, 0, 0);
        factory.p2 = new THREE.Vector3(5, 0, 0);

        const result = await factory.calculate();
        expect(result).toEqual([]);

        const phantoms = await factory.calculatePhantoms();
        expect(phantoms.length).toBe(1);
        const phantomRef = phantoms[0].phantom as unknown as HandleRef;
        expect(phantomRef).toBeInstanceOf(HandleRef);
        phantomRef.release();
    });

    test('EditCircleFactory reads existing circle bbox and commits updated radius', async () => {
        const createCircle = new CenterCircleFactory(db, materials, signals);
        createCircle.center = new THREE.Vector3(1, 2, 0);
        createCircle.point = new THREE.Vector3(3, 2, 0); // radius = 2
        const original = await createCircle.commit() as visual.SpaceInstance<visual.Curve3D>;

        const editCircle = new EditCircleFactory(db, materials, signals);
        editCircle.circle = original;
        expect(editCircle.radius).toBeCloseTo(2, 1);
        expect(editCircle.center.x).toBeCloseTo(1, 1);
        expect(editCircle.center.y).toBeCloseTo(2, 1);

        editCircle.radius = 4;
        const updated = await editCircle.commit() as visual.SpaceInstance<visual.Curve3D>;
        const bbox = new THREE.Box3().setFromObject(updated);
        const size = new THREE.Vector3();
        bbox.getSize(size);
        expect(size.x).toBeCloseTo(8, 1);
        expect(size.y).toBeCloseTo(8, 1);
    });

    test('EditThreePointRectangleFactory overrides width and length', async () => {
        const createRect = new ThreePointRectangleFactory(db, materials, signals);
        createRect.p1 = new THREE.Vector3(0, 0, 0);
        createRect.p2 = new THREE.Vector3(2, 0, 0);
        createRect.p3 = new THREE.Vector3(2, 3, 0);
        const original = await createRect.commit() as visual.SpaceInstance<visual.Curve3D>;

        const editRect = new EditThreePointRectangleFactory(db, materials, signals);
        editRect.rectangle = original;
        editRect.p1 = new THREE.Vector3(0, 0, 0);
        editRect.p2 = new THREE.Vector3(2, 0, 0);
        editRect.p3 = new THREE.Vector3(2, 3, 0);
        editRect.width = 5;
        editRect.length = 7;

        const updated = await editRect.commit() as visual.SpaceInstance<visual.Curve3D>;
        const bbox = new THREE.Box3().setFromObject(updated);
        expect(bbox.max.x - bbox.min.x).toBeCloseTo(5, 2);
        expect(bbox.max.y - bbox.min.y).toBeCloseTo(7, 2);
    });

    test('EditableCylinderFactory updates radius and height via setters', async () => {
        const factory = new EditableCylinderFactory(db, materials, signals);
        factory.p0 = new THREE.Vector3(0, 0, 0);
        factory.p1 = new THREE.Vector3(1, 0, 0);
        factory.p2 = new THREE.Vector3(0, 0, 4);
        factory.radius = 2;
        factory.height = 6;

        expect(factory.radius).toBeCloseTo(2, 4);
        expect(factory.height).toBeCloseTo(6, 4);

        const solid = await factory.commit() as visual.Solid;
        const handle = db.lookupHandle(solid)!;
        const props = getKernel().queries.computeMassProperties(handle.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo(Math.PI * 4 * 6, 1);
        }
    });

    test('PossiblyBooleanThreePointBoxFactory commits standalone box when targets is empty', async () => {
        const factory = new PossiblyBooleanThreePointBoxFactory(db, materials, signals);
        factory.p1 = new THREE.Vector3(0, 0, 0);
        factory.p2 = new THREE.Vector3(3, 0, 0);
        factory.p3 = new THREE.Vector3(3, 4, 0);
        factory.p4 = new THREE.Vector3(3, 4, 2);

        const items = await factory.commit() as visual.Solid[];
        expect(items.length).toBe(1);
        const handle = db.lookupHandle(items[0])!;
        const props = getKernel().queries.computeMassProperties(handle.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo(24, 2);
        }
    });

    test('PossiblyBooleanSphereFactory commits standalone sphere when targets is empty', async () => {
        const factory = new PossiblyBooleanSphereFactory(db, materials, signals);
        factory.center = new THREE.Vector3(0, 0, 0);
        factory.radius = 1.5;

        const items = await factory.commit() as visual.Solid[];
        expect(items.length).toBe(1);
        const handle = db.lookupHandle(items[0])!;
        const props = getKernel().queries.computeMassProperties(handle.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.volume).toBeCloseTo((4 / 3) * Math.PI * Math.pow(1.5, 3), 2);
        }
    });
});
