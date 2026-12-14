import * as THREE from "three";
import CurveFactory, { CurveWithPreviewFactory } from '../../src/commands/curve/CurveFactory';
import LineFactory from '../../src/commands/line/LineFactory';
import { CenterCircleFactory, ThreePointCircleFactory } from '../../src/commands/circle/CircleFactory';
import { ThreePointArcFactory } from '../../src/commands/arc/ArcFactory';
import { CenterEllipseFactory } from '../../src/commands/ellipse/EllipseFactory';
import { PolygonFactory } from '../../src/commands/polygon/PolygonFactory';
import { CornerRectangleFactory } from '../../src/commands/rect/RectangleFactory';
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { PlaneSnap } from "../../src/editor/snaps/PlaneSnap";
import { TanTanSnap } from "../../src/editor/snaps/Snaps";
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
});

describe(CurveFactory, () => {
    let makeCurve: CurveFactory;
    beforeEach(() => {
        makeCurve = new CurveFactory(db, materials, signals);
    });

    test('creates interpolated spline through 3 points via SMLib', async () => {
        makeCurve.push(new THREE.Vector3(0, 0, 0));
        makeCurve.push(new THREE.Vector3(1, 1, 0));
        makeCurve.push(new THREE.Vector3(2, -1, 0));
        const item = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(item).toBeInstanceOf(visual.SpaceInstance);
        const bbox = new THREE.Box3().setFromObject(item);
        expect(bbox.min.x).toBeCloseTo(0, 2);
        expect(bbox.max.x).toBeCloseTo(2, 2);
        expect(bbox.min.y).toBeLessThanOrEqual(-0.95);
        expect(bbox.max.y).toBeGreaterThanOrEqual(0.95);
    });

    test('creates line segment via SMLib', async () => {
        makeCurve.push(new THREE.Vector3(0, 0, 0));
        makeCurve.push(new THREE.Vector3(1, 1, 0));
        const item = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(item).toBeInstanceOf(visual.SpaceInstance);
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(0.5, 0.5, 0));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 0));
    });

    test('line with tantan snap', async () => {
        const p1 = new THREE.Vector3(0, 0, 0);
        const p2 = new THREE.Vector3(1, 1, 0);
        const p3 = new THREE.Vector3(2, 2, 0);
        const tantan = new TanTanSnap(p3, p2);
        makeCurve.push(p1);
        makeCurve.push(p2);
        makeCurve.snap = tantan;
        const item = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(item).toBeInstanceOf(visual.SpaceInstance);
        const bbox = new THREE.Box3().setFromObject(item);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(1.5, 1.5, 0));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(1, 1, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(2, 2, 0));
    });

    test('line with tantan snap undone', async () => {
        const p1 = new THREE.Vector3(0, 0, 0);
        const p2 = new THREE.Vector3(1, 1, 0);
        const p3 = new THREE.Vector3(2, 2, 0);
        const tantan = new TanTanSnap(p3, p2);
        makeCurve.push(p1);
        makeCurve.push(p2);
        makeCurve.snap = tantan;
        makeCurve.snap = new PlaneSnap();
        const item = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(item).toBeInstanceOf(visual.SpaceInstance);
        const bbox = new THREE.Box3().setFromObject(item);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 1, 0));
    });
});

describe(CurveWithPreviewFactory, () => {
    let makeCurve: CurveWithPreviewFactory;
    beforeEach(() => {
        makeCurve = new CurveWithPreviewFactory(db, materials, signals);
    });

    test('push and commit', async () => {
        makeCurve.push(new THREE.Vector3(0, 0, 0));
        makeCurve.push(new THREE.Vector3(2, 0, 0));
        const item = await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(item).toBeInstanceOf(visual.SpaceInstance);
        const bbox = new THREE.Box3().setFromObject(item);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(2, 0, 0));
    });
});

describe('Migrated sketch curve factories (Line, Circle, Arc, Ellipse, Polygon, Rectangle)', () => {
    test('LineFactory commits a line SpaceInstance', async () => {
        const f = new LineFactory(db, materials, signals);
        f.p1 = new THREE.Vector3(0, 0, 0);
        f.p2 = new THREE.Vector3(3, 4, 0);
        const item = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(item).toBeInstanceOf(visual.SpaceInstance);
        const bbox = new THREE.Box3().setFromObject(item);
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(3, 4, 0));
    });

    test('CenterCircleFactory and ThreePointCircleFactory commit circles', async () => {
        const cf = new CenterCircleFactory(db, materials, signals);
        cf.center = new THREE.Vector3(0, 0, 0);
        cf.point = new THREE.Vector3(5, 0, 0);
        const cItem = await cf.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(cItem).toBeInstanceOf(visual.SpaceInstance);
        const cBox = new THREE.Box3().setFromObject(cItem);
        expect(cBox.min.x).toBeCloseTo(-5, 1);
        expect(cBox.max.x).toBeCloseTo(5, 1);

        const tcf = new ThreePointCircleFactory(db, materials, signals);
        tcf.p1 = new THREE.Vector3(2, 0, 0);
        tcf.p2 = new THREE.Vector3(0, 2, 0);
        tcf.p3 = new THREE.Vector3(-2, 0, 0);
        const tcItem = await tcf.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(tcItem).toBeInstanceOf(visual.SpaceInstance);
    });

    test('ThreePointArcFactory, CenterEllipseFactory, PolygonFactory, CornerRectangleFactory commit curves', async () => {
        const af = new ThreePointArcFactory(db, materials, signals);
        af.p1 = new THREE.Vector3(3, 0, 0);
        af.p2 = new THREE.Vector3(0, 3, 0);
        af.p3 = new THREE.Vector3(-3, 0, 0);
        expect(await af.commit()).toBeInstanceOf(visual.SpaceInstance);

        const ef = new CenterEllipseFactory(db, materials, signals);
        ef.center = new THREE.Vector3(0, 0, 0);
        ef.p2 = new THREE.Vector3(6, 0, 0);
        ef.p3 = new THREE.Vector3(0, 4, 0);
        expect(await ef.commit()).toBeInstanceOf(visual.SpaceInstance);

        const pf = new PolygonFactory(db, materials, signals);
        pf.center = new THREE.Vector3(0, 0, 0);
        pf.p2 = new THREE.Vector3(4, 0, 0);
        pf.vertexCount = 6;
        expect(await pf.commit()).toBeInstanceOf(visual.SpaceInstance);

        const rf = new CornerRectangleFactory(db, materials, signals);
        rf.p1 = new THREE.Vector3(0, 0, 0);
        rf.p2 = new THREE.Vector3(4, 6, 0);
        const rItem = await rf.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(rItem).toBeInstanceOf(visual.SpaceInstance);
        const rBox = new THREE.Box3().setFromObject(rItem);
        expect(rBox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(rBox.max).toApproximatelyEqual(new THREE.Vector3(4, 6, 0));
    });
});