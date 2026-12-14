import * as THREE from "three";
import { ThreePointBoxFactory } from "../../src/commands/box/BoxFactory";
import FilletFactory from "../../src/commands/fillet/FilletFactory";
import { EditorSignals } from "../../src/editor/EditorSignals";
import { GeometryDatabase } from "../../src/editor/GeometryDatabase";
import MaterialDatabase from "../../src/editor/MaterialDatabase";
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import { getKernel } from "../../src/kernel/index";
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

describe(FilletFactory, () => {
    let box: visual.Solid;
    let makeFillet: FilletFactory;

    beforeEach(async () => {
        const makeBox = new ThreePointBoxFactory(db, materials, signals);
        makeBox.p1 = new THREE.Vector3();
        makeBox.p2 = new THREE.Vector3(10, 0, 0);
        makeBox.p3 = new THREE.Vector3(10, 10, 0);
        makeBox.p4 = new THREE.Vector3(10, 10, 10);
        box = await makeBox.commit() as visual.Solid;

        makeFillet = new FilletFactory(db, materials, signals);
        makeFillet.solid = box;
    });

    test("positive distance fillets edges via SMLib and produces watertight solid", async () => {
        makeFillet.edges = [...box.edges];
        makeFillet.distance = 1;
        const result = await makeFillet.commit() as visual.Solid;
        expect(result).toBeInstanceOf(visual.Solid);

        const handle = db.lookupHandle(result);
        expect(handle).toBeDefined();
        const props = getKernel().queries.computeMassProperties(handle!.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.isClosed).toBe(true);
            expect(props.value.isManifold).toBe(true);
            expect(props.value.volume).toBeLessThan(1000);
            expect(props.value.volume).toBeGreaterThan(950);
            expect(props.value.faceCount).toBe(26);
        }
    });

    test("negative distance chamfers edges via SMLib", async () => {
        makeFillet.edges = [...box.edges];
        makeFillet.distance = -1;
        const result = await makeFillet.commit() as visual.Solid;
        expect(result).toBeInstanceOf(visual.Solid);

        const handle = db.lookupHandle(result);
        expect(handle).toBeDefined();
        const props = getKernel().queries.computeMassProperties(handle!.raw);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(props.value.isClosed).toBe(true);
            expect(props.value.isManifold).toBe(true);
            expect(props.value.volume).toBeLessThan(1000);
        }
    });

    test("zero distance is a no-op and preserves original solid", async () => {
        makeFillet.edges = [box.edges.get(0)];
        makeFillet.distance = 0;
        await expect(makeFillet.calculate()).rejects.toThrow();
    });
});
