import * as THREE from "three";
import { CenterPointArcFactory, ThreePointArcFactory } from "../../src/commands/arc/ArcFactory";
import { CenterBoxFactory, CornerBoxFactory, ThreePointBoxFactory } from "../../src/commands/box/BoxFactory";
import { CenterCircleFactory, ThreePointCircleFactory, TwoPointCircleFactory } from "../../src/commands/circle/CircleFactory";
import CurveFactory from "../../src/commands/curve/CurveFactory";
import CylinderFactory from "../../src/commands/cylinder/CylinderFactory";
import FilletFactory from "../../src/commands/fillet/FilletFactory";
import MultilineFactory from "../../src/commands/multiline/MultilineFactory";
import { CenterRectangleFactory, CornerRectangleFactory, ThreePointRectangleFactory } from "../../src/commands/rect/RectangleFactory";
import SphereFactory from "../../src/commands/sphere/SphereFactory";
import { SpiralFactory } from "../../src/commands/spiral/SpiralFactory";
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

describe('High-frequency command parameter combination matrices', () => {
    describe('Box factories matrix', () => {
        test.each([
            { name: 'small positive box', w: 1, d: 2, h: 3 },
            { name: 'tall slender box', w: 0.5, d: 0.5, h: 8 },
            { name: 'wide flat box', w: 6, d: 4, h: 0.5 },
        ])('ThreePointBoxFactory: $name', async ({ w, d, h }) => {
            const f = new ThreePointBoxFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(w, 0, 0);
            f.p3 = new THREE.Vector3(w, d, 0);
            f.p4 = new THREE.Vector3(w, d, h);
            const solid = await f.commit() as visual.Solid;
            const handle = db.lookupHandle(solid)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok) expect(props.value.volume).toBeCloseTo(w * d * h, 2);
        });

        test.each([
            { name: 'unit corner box', p1: [0, 0, 0], p2: [1, 1, 0], p3: [1, 1, 1], vol: 1 },
            { name: 'offset corner box', p1: [-1, -2, 0], p2: [2, 2, 0], p3: [2, 2, 3], vol: 36 },
        ])('CornerBoxFactory: $name', async ({ p1, p2, p3, vol }) => {
            const f = new CornerBoxFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(...p1);
            f.p2 = new THREE.Vector3(...p2);
            f.p3 = new THREE.Vector3(...p3);
            const solid = await f.commit() as visual.Solid;
            const handle = db.lookupHandle(solid)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok) expect(props.value.volume).toBeCloseTo(vol, 2);
        });

        test.each([
            { name: 'symmetric center box', p1: [0, 0, 0], p2: [1, 1, 0], p3: [0, 0, 2], vol: 8 },
            { name: 'shifted center box', p1: [2, 3, 1], p2: [3.5, 4, 1], p3: [2, 3, 4], vol: 18 },
        ])('CenterBoxFactory: $name', async ({ p1, p2, p3, vol }) => {
            const f = new CenterBoxFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(...p1);
            f.p2 = new THREE.Vector3(...p2);
            f.p3 = new THREE.Vector3(...p3);
            const solid = await f.commit() as visual.Solid;
            const handle = db.lookupHandle(solid)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok) expect(props.value.volume).toBeCloseTo(vol, 2);
        });
    });

    describe('Cylinder & Sphere parameter matrix', () => {
        test.each([
            { axis: [0, 0, 1], radius: 1, height: 5 },
            { axis: [1, 0, 0], radius: 2, height: 3 },
            { axis: [0, 1, 0], radius: 0.5, height: 6 },
        ])('CylinderFactory axis=$axis r=$radius h=$height', async ({ axis, radius, height }) => {
            const f = new CylinderFactory(db, materials, signals);
            f.p0 = new THREE.Vector3(0, 0, 0);
            const perp = axis[0] !== 0 ? new THREE.Vector3(0, radius, 0) : new THREE.Vector3(radius, 0, 0);
            f.p1 = perp;
            f.p2 = new THREE.Vector3(axis[0] * height, axis[1] * height, axis[2] * height);
            const solid = await f.commit() as visual.Solid;
            const handle = db.lookupHandle(solid)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok) expect(props.value.volume).toBeCloseTo(Math.PI * radius * radius * height, 1);
        });

        test.each([
            { radius: 0.5, center: [0, 0, 0] },
            { radius: 2, center: [1, -1, 2] },
            { radius: 3.5, center: [0, 4, 0] },
        ])('SphereFactory r=$radius center=$center', async ({ radius, center }) => {
            const f = new SphereFactory(db, materials, signals);
            f.center = new THREE.Vector3(...center);
            f.radius = radius;
            const solid = await f.commit() as visual.Solid;
            const handle = db.lookupHandle(solid)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok) expect(props.value.volume).toBeCloseTo((4 / 3) * Math.PI * Math.pow(radius, 3), 1);
        });
    });

    describe('FilletFactory parameter matrix (fillet / chamfer / distance)', () => {
        test.each([
            { label: 'small positive fillet (+0.2)', distance: 0.2, expectSmaller: true },
            { label: 'larger positive fillet (+0.5)', distance: 0.5, expectSmaller: true },
            { label: 'negative chamfer (-0.3)', distance: -0.3, expectSmaller: true },
        ])('$label reduces box volume strictly', async ({ distance, expectSmaller }) => {
            const boxFactory = new CenterBoxFactory(db, materials, signals);
            boxFactory.p1 = new THREE.Vector3(0, 0, 0);
            boxFactory.p2 = new THREE.Vector3(2, 2, 0);
            boxFactory.p3 = new THREE.Vector3(0, 0, 4);
            const box = await boxFactory.commit() as visual.Solid;

            const fillet = new FilletFactory(db, materials, signals);
            fillet.solid = box;
            fillet.edges = [box.edges.get(0)];
            fillet.distance = distance;

            const result = await fillet.commit() as visual.Solid;
            const handle = db.lookupHandle(result)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok && expectSmaller) {
                expect(props.value.volume).toBeLessThan(64);
                expect(props.value.volume).toBeGreaterThan(0);
            }
        });
    });

    describe('2D curve factories parameter matrix', () => {
        test.each([
            { factoryName: 'CenterCircleFactory', r: 1 },
            { factoryName: 'CenterCircleFactory', r: 3.5 },
        ])('$factoryName r=$r', async ({ r }) => {
            const f = new CenterCircleFactory(db, materials, signals);
            f.center = new THREE.Vector3(0, 0, 0);
            f.point = new THREE.Vector3(r, 0, 0);
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            expect(bbox.max.x - bbox.min.x).toBeCloseTo(r * 2, 1);
        });

        test('TwoPointCircleFactory and ThreePointCircleFactory produce matching diameter', async () => {
            const twoPt = new TwoPointCircleFactory(db, materials, signals);
            twoPt.p1 = new THREE.Vector3(-2, 0, 0);
            twoPt.p2 = new THREE.Vector3(2, 0, 0);
            const c1 = await twoPt.commit() as visual.SpaceInstance<visual.Curve3D>;
            const b1 = new THREE.Box3().setFromObject(c1);
            expect(b1.max.x - b1.min.x).toBeCloseTo(4, 1);

            const threePt = new ThreePointCircleFactory(db, materials, signals);
            threePt.p1 = new THREE.Vector3(-2, 0, 0);
            threePt.p2 = new THREE.Vector3(2, 0, 0);
            threePt.p3 = new THREE.Vector3(0, 2, 0);
            const c2 = await threePt.commit() as visual.SpaceInstance<visual.Curve3D>;
            const b2 = new THREE.Box3().setFromObject(c2);
            expect(b2.max.x - b2.min.x).toBeCloseTo(4, 1);
        });

        test.each([
            { name: 'quarter arc', p2: [1, 0, 0], p3: [0, 1, 0] },
            { name: 'semi arc', p2: [2, 0, 0], p3: [-2, 0, 0] },
        ])('CenterPointArcFactory: $name', async ({ p2, p3 }) => {
            const f = new CenterPointArcFactory(db, materials, signals);
            f.center = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(...p2);
            f.p3 = new THREE.Vector3(...p3);
            const arc = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(arc).toBeDefined();
        });

        test('ThreePointArcFactory commits valid arc', async () => {
            const f = new ThreePointArcFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(1, 1, 0);
            f.p3 = new THREE.Vector3(2, 0, 0);
            const arc = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(arc).toBeDefined();
        });

        test.each([
            { w: 2, h: 4 },
            { w: 5, h: 1.5 },
        ])('Corner/Center/ThreePoint Rectangle matrix ($w x $h)', async ({ w, h }) => {
            const corner = new CornerRectangleFactory(db, materials, signals);
            corner.p1 = new THREE.Vector3(0, 0, 0);
            corner.p2 = new THREE.Vector3(w, h, 0);
            const rc = await corner.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bc = new THREE.Box3().setFromObject(rc);
            expect(bc.max.x - bc.min.x).toBeCloseTo(w, 2);
            expect(bc.max.y - bc.min.y).toBeCloseTo(h, 2);

            const center = new CenterRectangleFactory(db, materials, signals);
            center.p1 = new THREE.Vector3(0, 0, 0);
            center.p2 = new THREE.Vector3(w / 2, h / 2, 0);
            const rcen = await center.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bcen = new THREE.Box3().setFromObject(rcen);
            expect(bcen.max.x - bcen.min.x).toBeCloseTo(w, 2);
            expect(bcen.max.y - bcen.min.y).toBeCloseTo(h, 2);

            const three = new ThreePointRectangleFactory(db, materials, signals);
            three.p1 = new THREE.Vector3(0, 0, 0);
            three.p2 = new THREE.Vector3(w, 0, 0);
            three.p3 = new THREE.Vector3(w, h, 0);
            const rt = await three.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bt = new THREE.Box3().setFromObject(rt);
            expect(bt.max.x - bt.min.x).toBeCloseTo(w, 2);
            expect(bt.max.y - bt.min.y).toBeCloseTo(h, 2);
        });

        test.each([
            { radius: 0, turns: 2, height: 6 },
            { radius: 2, turns: 4, height: 8 },
            { radius: 1.5, turns: 2.5, height: 5 },
        ])('SpiralFactory matrix radius=$radius turns=$turns height=$height', async ({ radius, turns, height }) => {
            const f = new SpiralFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(0, 0, height);
            f.p3 = new THREE.Vector3(Math.max(1, radius), 0, 0);
            f.radius = radius;
            f.step = turns;
            f.degrees = 0;
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            const bbox = new THREE.Box3().setFromObject(curve);
            expect(bbox.max.z - bbox.min.z).toBeCloseTo(height, 1);
        });

        test.each([
            { label: 'narrow offset polyline', radius: 0.1 },
            { label: 'wider offset polyline', radius: 0.3 },
        ])('MultilineFactory: $label', async ({ radius }) => {
            const makePoly = new CurveFactory(db, materials, signals);
            makePoly.points.push(new THREE.Vector3(0, 0, 0));
            makePoly.points.push(new THREE.Vector3(2, 1, 0));
            makePoly.points.push(new THREE.Vector3(4, 0, 0));
            const poly = await makePoly.commit() as visual.SpaceInstance<visual.Curve3D>;

            const f = new MultilineFactory(db, materials, signals);
            f.curve = poly;
            f.radius = radius;
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(curve).toBeDefined();
        });

        test.each([
            { label: 'open 3-point curve', points: [[0, 0, 0], [1, 2, 0], [3, 0, 0]] },
            { label: '3D 4-point curve', points: [[0, 0, 0], [1, 1, 1], [2, 0, 2], [3, 1, 0]] },
        ])('CurveFactory: $label', async ({ points }) => {
            const f = new CurveFactory(db, materials, signals);
            for (const p of points) f.push(new THREE.Vector3(...p));
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(curve).toBeDefined();
        });
    });
});
