import * as THREE from "three";
import * as gk from '../../src/kernel/kernel';
import { CenterCircleFactory } from "../../src/commands/circle/CircleFactory";
import CurveFactory from "../../src/commands/curve/CurveFactory";
import OffsetCurveFactory, { OffsetFaceFactory, OffsetSpaceCurveFactory } from "../../src/commands/curve/OffsetContourFactory";
import CylinderFactory from "../../src/commands/cylinder/CylinderFactory";
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { ConstructionPlaneSnap } from "../../src/editor/snaps/ConstructionPlaneSnap";
import { SolidCopier } from "../../src/editor/SolidCopier";
import * as visual from '../../src/visual_model/VisualModel';
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let db: GeometryDatabase;
let materials: Required<MaterialDatabase>;
let signals: EditorSignals;

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
})

describe(OffsetFaceFactory, () => {
    let offsetContour: OffsetFaceFactory;

    beforeEach(() => {
        offsetContour = new OffsetFaceFactory(db, materials, signals);
    });

    describe('faces', () => {
        let cylinder: visual.Solid;

        beforeEach(async () => {
            const makeCylinder = new CylinderFactory(db, materials, signals);
            makeCylinder.p0 = new THREE.Vector3();
            makeCylinder.p1 = new THREE.Vector3(1, 0, 0);
            makeCylinder.p2 = new THREE.Vector3(0, 0, 10);
            cylinder = await makeCylinder.commit() as visual.Solid;
        })

        test('it works', async () => {
            offsetContour.face = cylinder.faces.get(1);
            offsetContour.distance = 0.1;

            expect(offsetContour.center).toApproximatelyEqual(new THREE.Vector3());
            expect(Math.abs(offsetContour.normal.z)).toBeCloseTo(1, 5);

            const curve = await offsetContour.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            expect(center).toApproximatelyEqual(new THREE.Vector3());
            expect(bbox.min.z).toBeCloseTo(0, 4);
            expect(bbox.max.z).toBeCloseTo(0, 4);
            const width = bbox.max.x - bbox.min.x;
            expect(Math.abs(width - 1.8) < 0.05 || Math.abs(width - 2.2) < 0.05).toBe(true);
        });
    });
});

describe(OffsetSpaceCurveFactory, () => {
    let offsetCurve: OffsetSpaceCurveFactory;

    beforeEach(() => {
        offsetCurve = new OffsetSpaceCurveFactory(db, materials, signals);
    });

    describe('planar curves', () => {
        let circle: visual.SpaceInstance<visual.Curve3D>;

        beforeEach(async () => {
            const makeCircle = new CenterCircleFactory(db, materials, signals);
            makeCircle.center = new THREE.Vector3();
            makeCircle.radius = 1;
            circle = await makeCircle.commit() as visual.SpaceInstance<visual.Curve3D>;
        })

        test('distance > 0', async () => {
            offsetCurve.curve = circle;
            offsetCurve.distance = 0.1;

            expect(new THREE.Vector3(offsetCurve.center.x, offsetCurve.center.y, offsetCurve.center.z).length()).toBeCloseTo(1, 4);
            expect(new THREE.Vector3(offsetCurve.normal.x, offsetCurve.normal.y, offsetCurve.normal.z).length()).toBeCloseTo(1, 4);

            const curve = await offsetCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            expect(center).toApproximatelyEqual(new THREE.Vector3());
            const width = bbox.max.x - bbox.min.x;
            expect(Math.abs(width - 1.8) < 0.05 || Math.abs(width - 2.2) < 0.05).toBe(true);
        });

        test('distance < 0 offsets opposite direction', async () => {
            offsetCurve.curve = circle;
            offsetCurve.distance = -0.1;

            const curve = await offsetCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            expect(center).toApproximatelyEqual(new THREE.Vector3());
            const width = bbox.max.x - bbox.min.x;
            expect(Math.abs(width - 1.8) < 0.05 || Math.abs(width - 2.2) < 0.05).toBe(true);
        });
    });

    describe('straight lines', () => {
        let line: visual.SpaceInstance<visual.Curve3D>;

        beforeEach(async () => {
            const makeLine = new CurveFactory(db, materials, signals);
            makeLine.type = gk.SpaceType.Polyline3D;
            makeLine.points.push(new THREE.Vector3());
            makeLine.points.push(new THREE.Vector3(1, 1, 0));
            line = await makeLine.commit() as visual.SpaceInstance<visual.Curve3D>;
        });

        test('it works', async () => {
            offsetCurve.curve = line;
            offsetCurve.distance = 0.1;
            offsetCurve.constructionPlane = new ConstructionPlaneSnap();

            expect(offsetCurve.center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0));
            expect(Math.abs(offsetCurve.normal.x)).toBeCloseTo(Math.SQRT1_2, 4);
            expect(Math.abs(offsetCurve.normal.y)).toBeCloseTo(Math.SQRT1_2, 4);
            expect(offsetCurve.normal.z).toBeCloseTo(0, 4);

            const curve = await offsetCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            const shift = center.clone().sub(new THREE.Vector3(0.5, 0.5, 0));
            expect(shift.length()).toBeCloseTo(0.1, 2);
            expect(bbox.min.z).toBeCloseTo(0, 4);
            expect(bbox.max.z).toBeCloseTo(0, 4);
        });
    })
});


describe(OffsetCurveFactory, () => {
    let offsetContour: OffsetCurveFactory;

    beforeEach(() => {
        offsetContour = new OffsetCurveFactory(db, materials, signals);
    });

    describe('planar closed curves', () => {
        let circle: visual.SpaceInstance<visual.Curve3D>;

        beforeEach(async () => {
            const makeCircle = new CenterCircleFactory(db, materials, signals);
            makeCircle.center = new THREE.Vector3();
            makeCircle.radius = 1;
            circle = await makeCircle.commit() as visual.SpaceInstance<visual.Curve3D>;
        })

        test('it works', async () => {
            offsetContour.curve = circle;
            offsetContour.distance = 0.1;

            expect(new THREE.Vector3(offsetContour.center.x, offsetContour.center.y, offsetContour.center.z).length()).toBeCloseTo(1, 4);

            const curve = await offsetContour.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            expect(center).toApproximatelyEqual(new THREE.Vector3());
            const width = bbox.max.x - bbox.min.x;
            expect(Math.abs(width - 1.8) < 0.05 || Math.abs(width - 2.2) < 0.05).toBe(true);
        });
    });

    describe('faces', () => {
        let cylinder: visual.Solid;

        beforeEach(async () => {
            const makeCylinder = new CylinderFactory(db, materials, signals);
            makeCylinder.p0 = new THREE.Vector3();
            makeCylinder.p1 = new THREE.Vector3(1, 0, 0);
            makeCylinder.p2 = new THREE.Vector3(0, 0, 10);
            cylinder = await makeCylinder.commit() as visual.Solid;
        })

        test('it works', async () => {
            offsetContour.face = cylinder.faces.get(1);
            offsetContour.distance = 0.1;

            expect(offsetContour.center).toApproximatelyEqual(new THREE.Vector3());
            expect(Math.abs(offsetContour.normal.z)).toBeCloseTo(1, 5);

            const curve = await offsetContour.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            const center = new THREE.Vector3();
            bbox.getCenter(center);
            expect(center).toApproximatelyEqual(new THREE.Vector3());
            expect(bbox.min.z).toBeCloseTo(0, 4);
            expect(bbox.max.z).toBeCloseTo(0, 4);
            const width = bbox.max.x - bbox.min.x;
            expect(Math.abs(width - 1.8) < 0.05 || Math.abs(width - 2.2) < 0.05).toBe(true);
        });
    });
});
