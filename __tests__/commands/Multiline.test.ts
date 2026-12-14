import * as THREE from "three";
import CurveFactory from "../../src/commands/curve/CurveFactory";
import MultilineFactory from "../../src/commands/multiline/MultilineFactory";
import { EditorSignals } from "../../src/editor/EditorSignals";
import { GeometryDatabase } from "../../src/editor/GeometryDatabase";
import MaterialDatabase from "../../src/editor/MaterialDatabase";
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import { getKernel } from "../../src/kernel/index";
import * as c3d from "../../src/kernel/kernel";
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

describe(MultilineFactory, () => {
    let polyline: visual.SpaceInstance<visual.Curve3D>;

    beforeEach(async () => {
        const makePolyline = new CurveFactory(db, materials, signals);
        makePolyline.type = c3d.SpaceType.Polyline3D;
        makePolyline.points.push(new THREE.Vector3(0, 0, 0));
        makePolyline.points.push(new THREE.Vector3(1, 1, 0));
        makePolyline.points.push(new THREE.Vector3(2, -1, 0));
        makePolyline.points.push(new THREE.Vector3(3, 1, 0));
        makePolyline.points.push(new THREE.Vector3(4, -1, 0));
        polyline = await makePolyline.commit() as visual.SpaceInstance<visual.Curve3D>;
    });

    test("creates closed offset multiline envelope around polyline via SMLib", async () => {
        const makeMultiline = new MultilineFactory(db, materials, signals);
        makeMultiline.curve = polyline;
        makeMultiline.radius = 0.1;
        const multi = await makeMultiline.commit() as visual.SpaceInstance<visual.Curve3D>;

        const bbox = new THREE.Box3().setFromObject(multi);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center.x).toBeCloseTo(2, 0);
        expect(center.y).toBeCloseTo(0, 0);
        expect(bbox.min.x).toBeLessThan(0);
        expect(bbox.max.x).toBeGreaterThan(4);
        expect(bbox.min.y).toBeLessThan(-1);
        expect(bbox.max.y).toBeGreaterThan(1);
    });
});
