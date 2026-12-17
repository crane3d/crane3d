import * as THREE from "three";
import * as gk from '../../src/kernel/kernel';
import CurveFactory from "../../src/commands/curve/CurveFactory";
import {
    FreestyleScaleContourPointFactory,
    MoveContourPointFactory,
    RemoveContourPointFactory,
    RotateContourPointFactory,
    ScaleContourPointFactory,
} from "../../src/commands/modify_contour/ModifyContourPointFactory";
import { EditorSignals } from '../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import MaterialDatabase from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import * as visual from '../../src/visual_model/VisualModel';
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let db: GeometryDatabase;
let materials: MaterialDatabase;
let signals: EditorSignals;
let curve: visual.SpaceInstance<visual.Curve3D>;

const center = new THREE.Vector3();
const bbox = new THREE.Box3();

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
});

async function createOpenPolyline(): Promise<visual.SpaceInstance<visual.Curve3D>> {
    const makeCurve = new CurveFactory(db, materials, signals);
    makeCurve.type = gk.SpaceType.Polyline3D;
    makeCurve.points.push(new THREE.Vector3(-2, 2, 0));
    makeCurve.points.push(new THREE.Vector3(1, 0, 0));
    makeCurve.points.push(new THREE.Vector3(2, 2, 0));
    return await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
}

async function createClosedTriangle(): Promise<visual.SpaceInstance<visual.Curve3D>> {
    const makeCurve = new CurveFactory(db, materials, signals);
    makeCurve.type = gk.SpaceType.Polyline3D;
    makeCurve.points.push(new THREE.Vector3(0, 0, 0));
    makeCurve.points.push(new THREE.Vector3(2, 0, 0));
    makeCurve.points.push(new THREE.Vector3(1, 2, 0));
    makeCurve.closed = true;
    return await makeCurve.commit() as visual.SpaceInstance<visual.Curve3D>;
}

describe(MoveContourPointFactory, () => {
    let changePoint: MoveContourPointFactory;

    beforeEach(async () => {
        changePoint = new MoveContourPointFactory(db, materials, signals);
        curve = await createOpenPolyline();
    });

    test('controlPointInfo reports vertices and limits', async () => {
        changePoint.controlPoints = [curve.underlying.points.get(0)];
        const contour = await changePoint.prepare(curve);
        changePoint.contour = contour;
        const info = changePoint.controlPointInfo;
        expect(info.length).toBe(3);
        expect(info[0].origin).toApproximatelyEqual(new THREE.Vector3(-2, 2, 0));
        expect(info[0].limit).toBe('first');
        expect(info[1].origin).toApproximatelyEqual(new THREE.Vector3(1, 0, 0));
        expect(info[2].origin).toApproximatelyEqual(new THREE.Vector3(2, 2, 0));
        expect(info[2].limit).toBe('last');
    });

    test('moving last point updates bounding box', async () => {
        changePoint.controlPoints = [curve.underlying.points.get(2)];
        const contour = await changePoint.prepare(curve);
        changePoint.contour = contour;
        changePoint.originalItem = curve;
        changePoint.move = new THREE.Vector3(-2, -2, 0);
        const result = await changePoint.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        bbox.getCenter(center);
        expect(center).toApproximatelyEqual(new THREE.Vector3(-0.5, 1, 0));
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-2, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 2, 0));
        expect(db.items.length).toBe(1);
    });

    test('moving first point updates bounding box', async () => {
        changePoint.controlPoints = [curve.underlying.points.get(0)];
        const contour = await changePoint.prepare(curve);
        changePoint.contour = contour;
        changePoint.originalItem = curve;
        changePoint.move = new THREE.Vector3(1, -2, 0);
        const result = await changePoint.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-1, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(2, 2, 0));
        expect(db.items.length).toBe(1);
    });

    test('moving middle point updates bounding box', async () => {
        changePoint.controlPoints = [curve.underlying.points.get(1)];
        const contour = await changePoint.prepare(curve);
        changePoint.contour = contour;
        changePoint.originalItem = curve;
        changePoint.move = new THREE.Vector3(0, -1, 0);
        const result = await changePoint.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-2, -1, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(2, 2, 0));
        expect(db.items.length).toBe(1);
    });

    test('moving point on closed polyline keeps contour closed', async () => {
        const closed = await createClosedTriangle();
        changePoint.controlPoints = [2];
        const contour = await changePoint.prepare(closed);
        changePoint.contour = contour;
        changePoint.originalItem = closed;
        changePoint.move = new THREE.Vector3(0, 1, 0);
        const result = await changePoint.commit() as visual.SpaceInstance<visual.Curve3D>;

        bbox.setFromObject(result);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(0, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(2, 3, 0));
    });
});

describe(RotateContourPointFactory, () => {
    test('rotates selected control point around pivot', async () => {
        curve = await createOpenPolyline();
        const rotate = new RotateContourPointFactory(db, materials, signals);
        rotate.controlPoints = [curve.underlying.points.get(2)];
        rotate.contour = await rotate.prepare(curve);
        rotate.originalItem = curve;
        rotate.pivot = new THREE.Vector3(0, 0, 0);
        rotate.axis = new THREE.Vector3(0, 0, 1);
        rotate.angle = Math.PI / 2;

        const result = await rotate.commit() as visual.SpaceInstance<visual.Curve3D>;
        bbox.setFromObject(result);
        // (2, 2, 0) rotated 90 deg CCW around origin -> (-2, 2, 0)
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-2, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(1, 2, 0));
    });
});

describe(ScaleContourPointFactory, () => {
    test('scales selected control points relative to pivot', async () => {
        curve = await createOpenPolyline();
        const scale = new ScaleContourPointFactory(db, materials, signals);
        scale.controlPoints = [curve.underlying.points.get(0), curve.underlying.points.get(2)];
        scale.contour = await scale.prepare(curve);
        scale.originalItem = curve;
        scale.pivot = new THREE.Vector3(0, 0, 0);
        scale.scale = new THREE.Vector3(2, 1, 1);

        const result = await scale.commit() as visual.SpaceInstance<visual.Curve3D>;
        bbox.setFromObject(result);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-4, 0, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(4, 2, 0));
    });
});

describe(FreestyleScaleContourPointFactory, () => {
    test('scales selected control point between from and to', async () => {
        curve = await createOpenPolyline();
        const fscale = new FreestyleScaleContourPointFactory(db, materials, signals);
        fscale.controlPoints = [curve.underlying.points.get(2)];
        fscale.contour = await fscale.prepare(curve);
        fscale.originalItem = curve;
        fscale.from(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 0, 0));
        fscale.to(new THREE.Vector3(0, 0, 0), new THREE.Vector3(4, 0, 0));

        const result = await fscale.commit() as visual.SpaceInstance<visual.Curve3D>;
        bbox.setFromObject(result);
        expect(bbox.max.x).toBeCloseTo(4, 2);
    });
});

describe(RemoveContourPointFactory, () => {
    test('removes middle control point from 3-point polyline', async () => {
        curve = await createOpenPolyline();
        const remove = new RemoveContourPointFactory(db, materials, signals);
        remove.controlPoints = [curve.underlying.points.get(1)];
        remove.contour = await remove.prepare(curve);
        remove.originalItem = curve;

        const results = await remove.commit() as visual.SpaceInstance<visual.Curve3D>[];
        expect(results.length).toBe(1);
        bbox.setFromObject(results[0]);
        expect(bbox.min).toApproximatelyEqual(new THREE.Vector3(-2, 2, 0));
        expect(bbox.max).toApproximatelyEqual(new THREE.Vector3(2, 2, 0));
    });
});
