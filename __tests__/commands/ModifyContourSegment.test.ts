import * as THREE from "three";
import * as gk from '../../src/kernel/kernel';
import { NoOpError, ValidationError } from "../../src/command/GeometryFactory";
import CurveFactory from "../../src/commands/curve/CurveFactory";
import JoinCurvesFactory from "../../src/commands/curve/JoinCurvesFactory";
import LineFactory from '../../src/commands/line/LineFactory';
import { ModifyContourSegmentFactory } from "../../src/commands/modify_contour/ModifyContourSegmentFactory";
import { CornerRectangleFactory } from "../../src/commands/rect/RectangleFactory";
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import * as visual from '../../src/visual_model/VisualModel';
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let db: GeometryDatabase;
let materials: Required<MaterialDatabase>;
let signals: EditorSignals;
let modifyContour: ModifyContourSegmentFactory;

const bbox = new THREE.Box3();
const center = new THREE.Vector3();

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
    modifyContour = new ModifyContourSegmentFactory(db, materials, signals);
});

describe('closed triangle contour', () => {
    let contour: visual.SpaceInstance<visual.Curve3D>;

    beforeEach(async () => {
        const makeLine1 = new LineFactory(db, materials, signals);
        makeLine1.p1 = new THREE.Vector3(0, 0, 0);
        makeLine1.p2 = new THREE.Vector3(1, 1, 0);
        const line1 = await makeLine1.commit() as visual.SpaceInstance<visual.Curve3D>;

        const makeLine2 = new LineFactory(db, materials, signals);
        makeLine2.p1 = new THREE.Vector3(1, 1, 0);
        makeLine2.p2 = new THREE.Vector3(0, 1, 0);
        const line2 = await makeLine2.commit() as visual.SpaceInstance<visual.Curve3D>;

        const makeLine3 = new LineFactory(db, materials, signals);
        makeLine3.p1 = new THREE.Vector3(0, 0, 0);
        makeLine3.p2 = new THREE.Vector3(0, 1, 0);
        const line3 = await makeLine3.commit() as visual.SpaceInstance<visual.Curve3D>;

        const makeContour = new JoinCurvesFactory(db, materials, signals);
        makeContour.push(line1);
        makeContour.push(line2);
        makeContour.push(line3);
        const contours = await makeContour.commit() as visual.SpaceInstance<visual.Curve3D>[];
        contour = contours[0];

        bbox.setFromObject(contour);
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0));
    });

    test('computes segmentAngles for all 3 segments', () => {
        modifyContour.contour = contour;
        expect(modifyContour.segmentAngles.length).toBe(3);
    });

    test('offsets a segment on a closed triangle', async () => {
        modifyContour.contour = contour;
        modifyContour.distance = 0.5;
        modifyContour.segment = 1;
        const result = await modifyContour.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        expect(bbox.isEmpty()).toBe(false);
        expect(bbox.min.z).toBeCloseTo(0, 4);
        expect(bbox.max.z).toBeCloseTo(0, 4);
    });

    test('throws NoOpError when distance is 0', async () => {
        modifyContour.contour = contour;
        modifyContour.distance = 0;
        modifyContour.segment = 0;
        await expect(modifyContour.calculate()).rejects.toThrow(NoOpError);
    });

    test('throws ValidationError for out-of-range segment index', async () => {
        modifyContour.contour = contour;
        modifyContour.distance = 0.5;
        modifyContour.segment = 99;
        await expect(modifyContour.calculate()).rejects.toThrow(ValidationError);
    });
});

describe('closed rectangle contour', () => {
    let rect: visual.SpaceInstance<visual.Curve3D>;

    beforeEach(async () => {
        const makeRect = new CornerRectangleFactory(db, materials, signals);
        makeRect.p1 = new THREE.Vector3(0, 0, 0);
        makeRect.p2 = new THREE.Vector3(2, 2, 0);
        rect = await makeRect.commit() as visual.SpaceInstance<visual.Curve3D>;
    });

    test('offsets one edge of a rectangle', async () => {
        modifyContour.contour = rect;
        expect(modifyContour.segmentAngles.length).toBe(4);

        modifyContour.segment = 0;
        modifyContour.distance = 0.5;
        const result = await modifyContour.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        const width = bbox.max.x - bbox.min.x;
        const height = bbox.max.y - bbox.min.y;
        // One dimension stays 2, the offset dimension changes by 0.5 (to 1.5 or 2.5)
        expect(
            (Math.abs(width - 2) < 0.05 && (Math.abs(height - 2.5) < 0.05 || Math.abs(height - 1.5) < 0.05)) ||
            (Math.abs(height - 2) < 0.05 && (Math.abs(width - 2.5) < 0.05 || Math.abs(width - 1.5) < 0.05))
        ).toBe(true);
    });
});

describe('open polyline contour', () => {
    test('offsets a segment of an open polyline', async () => {
        const makeCurve = new CurveFactory(db, materials, signals);
        makeCurve.type = gk.SpaceType.Polyline3D;
        makeCurve.points.push(new THREE.Vector3(0, 0, 0));
        makeCurve.points.push(new THREE.Vector3(0, 2, 0));
        makeCurve.points.push(new THREE.Vector3(2, 2, 0));
        makeCurve.points.push(new THREE.Vector3(2, 0, 0));
        const openCurve = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;

        modifyContour.contour = openCurve;
        expect(modifyContour.segmentAngles.length).toBe(3);

        modifyContour.segment = 1;
        modifyContour.distance = 0.5;
        const result = await modifyContour.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        expect(bbox.min.z).toBeCloseTo(0, 4);
        expect(bbox.max.z).toBeCloseTo(0, 4);
        expect(Math.abs(bbox.max.y - 2.5) < 0.05 || Math.abs(bbox.max.y - 1.5) < 0.05).toBe(true);
    });
});
