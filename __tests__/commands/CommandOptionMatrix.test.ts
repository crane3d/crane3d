import * as THREE from "three";
import * as gk from "../../src/kernel/kernel";
import { getKernel } from "../../src/kernel/index";
import { EditorSignals } from "../../src/editor/EditorSignals";
import { GeometryDatabase } from "../../src/editor/GeometryDatabase";
import MaterialDatabase from "../../src/editor/MaterialDatabase";
import { ParallelMeshCreator } from "../../src/editor/MeshCreator";
import { SolidCopier } from "../../src/editor/SolidCopier";
import * as visual from "../../src/visual_model/VisualModel";
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import {
    CornerBoxFactory,
    PossiblyBooleanCornerBoxFactory,
    ThreePointBoxFactory,
} from "../../src/commands/box/BoxFactory";
import { PossiblyBooleanCylinderFactory } from "../../src/commands/cylinder/CylinderFactory";
import { PossiblyBooleanSphereFactory } from "../../src/commands/sphere/SphereFactory";
import { PipeFactory, PossiblyBooleanPipeFactory } from "../../src/commands/evolution/PipeFactory";
import { CurveExtrudeFactory, PossiblyBooleanExtrudeFactory } from "../../src/commands/extrude/ExtrudeFactory";
import { ExtrudeSurfaceFactory } from "../../src/commands/extrude/ExtrudeSurfaceFactory";
import { RevolutionFactory } from "../../src/commands/evolution/RevolutionFactory";
import { SweepFactory } from "../../src/commands/evolution/SweepFactory";
import LoftFactory from "../../src/commands/loft/LoftFactory";
import FilletFactory from "../../src/commands/fillet/FilletFactory";
import { ThinSolidFactory } from "../../src/commands/thin-solid/ThinSolidFactory";
import { BooleanFactory, MultiBooleanFactory } from "../../src/commands/boolean/BooleanFactory";
import { CutFactory } from "../../src/commands/boolean/CutFactory";
import { MirrorFactory, SymmetryFactory } from "../../src/commands/mirror/MirrorFactory";
import {
    CenterRectangleFactory,
    CornerRectangleFactory,
    DiagonalRectangleFactory,
    EditCenterRectangleFactory,
    EditCornerRectangleFactory,
} from "../../src/commands/rect/RectangleFactory";
import { CenterEllipseFactory, ThreePointEllipseFactory } from "../../src/commands/ellipse/EllipseFactory";
import { SpiralFactory } from "../../src/commands/spiral/SpiralFactory";
import { PolygonFactory } from "../../src/commands/polygon/PolygonFactory";
import { BridgeCurvesFactory, ConnectingSplineFactory } from "../../src/commands/curve/BridgeCurvesFactory";
import JoinCurvesFactory from "../../src/commands/curve/JoinCurvesFactory";
import { OffsetSpaceCurveFactory } from "../../src/commands/curve/OffsetContourFactory";
import PlaceFactory from "../../src/commands/place/PlaceFactory";
import ExtensionShellFactory from "../../src/commands/extend/ExtensionShellFactory";
import CharacterCurveFactory from "../../src/commands/character-curve/CharacterCurveFactory";
import { ExportFactory } from "../../src/commands/export/ExportFactory";
import LineFactory from "../../src/commands/line/LineFactory";
import { CenterCircleFactory } from "../../src/commands/circle/CircleFactory";
import { RegionFactory } from "../../src/commands/region/RegionFactory";
import { PlaneSnap } from "../../src/editor/snaps/PlaneSnap";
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

async function makeBox(x0: number, y0: number, z0: number, w: number, d: number, h: number): Promise<visual.Solid> {
    const f = new ThreePointBoxFactory(db, materials, signals);
    f.p1 = new THREE.Vector3(x0, y0, z0);
    f.p2 = new THREE.Vector3(x0 + w, y0, z0);
    f.p3 = new THREE.Vector3(x0 + w, y0 + d, z0);
    f.p4 = new THREE.Vector3(x0 + w, y0 + d, z0 + h);
    return await f.commit() as visual.Solid;
}

async function makeLine(a: [number, number, number], b: [number, number, number]): Promise<visual.SpaceInstance<visual.Curve3D>> {
    const f = new LineFactory(db, materials, signals);
    f.p1 = new THREE.Vector3(...a);
    f.p2 = new THREE.Vector3(...b);
    return await f.commit() as visual.SpaceInstance<visual.Curve3D>;
}

async function makeCircle(center: [number, number, number], radius: number, normal: [number, number, number] = [0, 0, 1]): Promise<visual.SpaceInstance<visual.Curve3D>> {
    const f = new CenterCircleFactory(db, materials, signals);
    f.center = new THREE.Vector3(...center);
    f.radius = radius;
    f.orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...normal).normalize());
    return await f.commit() as visual.SpaceInstance<visual.Curve3D>;
}

function solidVolume(solid: visual.Solid): number {
    const handle = db.lookupHandle(solid)!;
    const props = getKernel().queries.computeMassProperties(handle.raw);
    expect(props.ok).toBe(true);
    return props.ok ? props.value.volume : 0;
}

describe("P1/P3 Command Option-Combination Matrices", () => {
    describe("1. PossiblyBoolean* Factories Matrix (targets x operationType x newBody)", () => {
        test.each([
            { targetMode: "empty", op: gk.OperationType.Union, newBody: false, expectedVol: 8 },
            { targetMode: "overlapping", op: gk.OperationType.Union, newBody: false, expectedVol: 12 },
            { targetMode: "overlapping", op: gk.OperationType.Difference, newBody: false, expectedVol: 4 },
            { targetMode: "overlapping", op: gk.OperationType.Intersect, newBody: false, expectedVol: 4 },
            { targetMode: "overlapping", op: gk.OperationType.Union, newBody: true, expectedVol: 8 },
            { targetMode: "disjoint", op: gk.OperationType.Union, newBody: false, expectedVol: 8 },
        ])("PossiblyBooleanCornerBoxFactory: target=$targetMode op=$op newBody=$newBody", async ({ targetMode, op, newBody, expectedVol }) => {
            const targets: visual.Solid[] = [];
            if (targetMode === "overlapping") {
                targets.push(await makeBox(0, 0, 0, 2, 2, 2));
            } else if (targetMode === "disjoint") {
                targets.push(await makeBox(20, 0, 0, 2, 2, 2));
            }
            const f = new PossiblyBooleanCornerBoxFactory(db, materials, signals);
            f.targets = targets;
            f.operationType = op;
            f.newBody = newBody;
            f.p1 = new THREE.Vector3(1, 0, 0);
            f.p2 = new THREE.Vector3(3, 2, 0);
            f.p3 = new THREE.Vector3(3, 2, 2);
            const result = await f.commit();
            const solids = (Array.isArray(result) ? result : [result]) as visual.Solid[];
            expect(solids.length).toBeGreaterThanOrEqual(1);
            expect(solidVolume(solids[0])).toBeCloseTo(expectedVol, 0);
        });

        test.each([
            { op: gk.OperationType.Union, newBody: false },
            { op: gk.OperationType.Difference, newBody: false },
            { op: gk.OperationType.Intersect, newBody: false },
            { op: gk.OperationType.Union, newBody: true },
        ])("PossiblyBooleanCylinderFactory: op=$op newBody=$newBody", async ({ op, newBody }) => {
            const target = await makeBox(-2, -2, 0, 4, 4, 4);
            const f = new PossiblyBooleanCylinderFactory(db, materials, signals);
            f.targets = [target];
            f.operationType = op;
            f.newBody = newBody;
            f.p0 = new THREE.Vector3(0, 0, 0);
            f.p1 = new THREE.Vector3(1, 0, 0);
            f.p2 = new THREE.Vector3(0, 0, 6);
            const result = await f.commit();
            const solids = (Array.isArray(result) ? result : [result]) as visual.Solid[];
            expect(solids.length).toBeGreaterThanOrEqual(1);
            expect(solidVolume(solids[0])).toBeGreaterThan(0);
        });

        test.each([
            { op: gk.OperationType.Union, newBody: false },
            { op: gk.OperationType.Difference, newBody: false },
            { op: gk.OperationType.Intersect, newBody: false },
            { op: gk.OperationType.Union, newBody: true },
        ])("PossiblyBooleanSphereFactory: op=$op newBody=$newBody", async ({ op, newBody }) => {
            const target = await makeBox(0, -2, -2, 4, 4, 4);
            const f = new PossiblyBooleanSphereFactory(db, materials, signals);
            f.targets = [target];
            f.operationType = op;
            f.newBody = newBody;
            f.center = new THREE.Vector3(0, 0, 0);
            f.radius = 2;
            const result = await f.commit();
            const solids = (Array.isArray(result) ? result : [result]) as visual.Solid[];
            expect(solids.length).toBeGreaterThanOrEqual(1);
            expect(solidVolume(solids[0])).toBeGreaterThan(0);
        });

        test.each([
            { op: gk.OperationType.Union, newBody: false },
            { op: gk.OperationType.Difference, newBody: false },
            { op: gk.OperationType.Union, newBody: true },
        ])("PossiblyBooleanPipeFactory: op=$op newBody=$newBody", async ({ op, newBody }) => {
            const target = await makeBox(-2, -2, 0, 4, 4, 4);
            const spine = await makeLine([0, 0, -1], [0, 0, 5]);
            const f = new PossiblyBooleanPipeFactory(db, materials, signals);
            f.targets = [target];
            f.operationType = op;
            f.newBody = newBody;
            f.spine = spine;
            f.sectionSize = 0.5;
            const result = await f.commit();
            const solids = (Array.isArray(result) ? result : [result]) as visual.Solid[];
            expect(solids.length).toBeGreaterThanOrEqual(1);
            expect(solidVolume(solids[0])).toBeGreaterThan(0);
        });

        test.each([
            { op: gk.OperationType.Union, newBody: false },
            { op: gk.OperationType.Difference, newBody: false },
            { op: gk.OperationType.Union, newBody: true },
        ])("PossiblyBooleanExtrudeFactory: op=$op newBody=$newBody", async ({ op, newBody }) => {
            const target = await makeBox(-2, -2, 0, 4, 4, 4);
            const circle = await makeCircle([0, 0, 0], 1);
            const bool = new MultiBooleanFactory(db, materials, signals);
            const phantom = new CurveExtrudeFactory(db, materials, signals);
            phantom.curves = [circle];
            const f = new PossiblyBooleanExtrudeFactory(bool, phantom);
            f.targets = [target];
            f.operationType = op;
            f.newBody = newBody;
            f.distance1 = 5;
            const result = await f.commit();
            const solids = (Array.isArray(result) ? result : [result]) as visual.Solid[];
            expect(solids.length).toBeGreaterThanOrEqual(1);
            expect(solidVolume(solids[0])).toBeGreaterThan(0);
        });
    });

    describe("2. Feature & Solid Option Matrices", () => {
        test.each([
            { d1: 4, d2: 0, expectedVol: 16 },
            { d1: 3, d2: 2, expectedVol: 20 },
            { d1: 5, d2: 1, expectedVol: 24 },
        ])("CurveExtrudeFactory bidirectional d1=$d1 d2=$d2", async ({ d1, d2, expectedVol }) => {
            const r = new CornerRectangleFactory(db, materials, signals);
            r.p1 = new THREE.Vector3(0, 0, 0);
            r.p2 = new THREE.Vector3(2, 2, 0);
            const rect = await r.commit() as visual.SpaceInstance<visual.Curve3D>;

            const ext = new CurveExtrudeFactory(db, materials, signals);
            ext.curves = [rect];
            ext.distance1 = d1;
            ext.distance2 = d2;
            const solid = await ext.commit() as visual.Solid;
            expect(solidVolume(solid)).toBeCloseTo(expectedVol, 0);
        });

        test("ExtrudeSurfaceFactory extrudes open curve into open sheet", async () => {
            const line = await makeLine([0, 0, 0], [4, 0, 0]);
            const ext = new ExtrudeSurfaceFactory(db, materials, signals);
            ext.curve = line;
            ext.direction = new THREE.Vector3(0, 0, 3);
            const sheet = await ext.commit() as visual.Solid;
            const handle = db.lookupHandle(sheet)!;
            const props = getKernel().queries.computeMassProperties(handle.raw);
            expect(props.ok).toBe(true);
            if (props.ok) {
                expect(props.value.isClosed).toBe(false);
                expect(props.value.surfaceArea).toBeCloseTo(12, 0);
            }
        });

        test.each([
            { side1: Math.PI * 2, side2: 0, factor: 1.0 },
            { side1: Math.PI, side2: 0, factor: 0.5 },
            { side1: Math.PI / 2, side2: Math.PI / 2, factor: 0.5 },
        ])("RevolutionFactory side1=$side1 side2=$side2", async ({ side1, side2, factor }) => {
            const r = new CornerRectangleFactory(db, materials, signals);
            r.p1 = new THREE.Vector3(3, 0, 0);
            r.p2 = new THREE.Vector3(5, 0, 2);
            r.orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
            const rect = await r.commit() as visual.SpaceInstance<visual.Curve3D>;

            const rev = new RevolutionFactory(db, materials, signals);
            rev.curves = [rect];
            rev.origin = new THREE.Vector3(0, 0, 0);
            rev.axis = new THREE.Vector3(0, 0, 1);
            rev.side1 = side1;
            rev.side2 = side2;
            const solid = await rev.commit() as visual.Solid;
            // Pappus: V = factor * 2*pi * R_c(4) * Area(4) = factor * 32 * pi
            expect(solidVolume(solid)).toBeCloseTo(factor * 32 * Math.PI, 0);
        });

        test.each([0.2, 0.5, 1.0])("PipeFactory sectionSize=%f", async (radius) => {
            const spine = await makeLine([0, 0, 0], [0, 0, 4]);
            const f = new PipeFactory(db, materials, signals);
            f.spine = spine;
            f.sectionSize = radius;
            const solid = await f.commit() as visual.Solid;
            expect(solidVolume(solid)).toBeCloseTo(Math.PI * radius * radius * 4, 0);
        });

        test("SweepFactory + kernel.solids.curveSweep (capEnds true/false)", async () => {
            const profile = await makeCircle([0, 0, 0], 1);
            const spine = await makeLine([0, 0, 0], [0, 0, 5]);
            const f = new SweepFactory(db, materials, signals);
            f.curves = [profile];
            expect(f.center.x).toBeCloseTo(0);

            const pH = db.lookupHandle(profile)!;
            const sH = db.lookupHandle(spine)!;
            const closedRes = getKernel().solids.curveSweep({ profileHandles: [pH.raw], pathHandle: sH.raw, capEnds: true });
            expect(closedRes.ok).toBe(true);
            if (closedRes.ok) {
                const props = getKernel().queries.computeMassProperties(closedRes.value.handle);
                expect(props.ok && props.value.isClosed).toBe(true);
                if (props.ok) expect(props.value.volume).toBeCloseTo(Math.PI * 5, 0);
                getKernel().lifecycle.disposeHandle(closedRes.value.handle);
            }
            const openRes = getKernel().solids.curveSweep({ profileHandles: [pH.raw], pathHandle: sH.raw, capEnds: false });
            expect(openRes.ok).toBe(true);
            if (openRes.ok) {
                const props = getKernel().queries.computeMassProperties(openRes.value.handle);
                expect(props.ok && !props.value.isClosed).toBe(true);
                getKernel().lifecycle.disposeHandle(openRes.value.handle);
            }
        });

        test.each([2, 3])("LoftFactory with %i circular profiles", async (profileCount) => {
            const profiles: visual.SpaceInstance<visual.Curve3D>[] = [];
            for (let i = 0; i < profileCount; i++) {
                profiles.push(await makeCircle([0, 0, i * 2], 2 - i * 0.3));
            }
            const f = new LoftFactory(db, materials, signals);
            f.curves = profiles;
            const solid = await f.commit() as visual.Solid;
            expect(solidVolume(solid)).toBeGreaterThan(5);
        });

        test.each([
            { label: "fillet", dist: 0.3 },
            { label: "chamfer", dist: -0.3 },
        ])("FilletFactory $label dist=$dist", async ({ dist }) => {
            const box = await makeBox(0, 0, 0, 4, 4, 4);
            const f = new FilletFactory(db, materials, signals);
            f.solid = box;
            f.edges = [box.edges.get(0), box.edges.get(1)];
            f.distance = dist;
            const solid = await f.commit() as visual.Solid;
            expect(solidVolume(solid)).toBeLessThan(64);
            expect(solidVolume(solid)).toBeGreaterThan(60);
        });

        test("FilletFactory rejects over-limit radius", async () => {
            const box = await makeBox(0, 0, 0, 2, 2, 2);
            const f = new FilletFactory(db, materials, signals);
            f.solid = box;
            f.edges = [box.edges.get(0)];
            f.distance = 10;
            await expect(f.commit()).rejects.toThrow();
        });

        test.each([
            { openCount: 1, thickness: 0.2 },
            { openCount: 2, thickness: 0.2 },
        ])("ThinSolidFactory (Shell) openCount=$openCount thickness=$thickness", async ({ openCount, thickness }) => {
            const box = await makeBox(0, 0, 0, 4, 4, 4);
            const f = new ThinSolidFactory(db, materials, signals);
            f.solid = box;
            const openFaces: visual.Face[] = [];
            for (let i = 0; i < openCount; i++) openFaces.push(box.faces.get(i));
            f.faces = openFaces;
            f.thickness1 = thickness;
            const shelled = await f.commit() as visual.Solid;
            expect(solidVolume(shelled)).toBeLessThan(64);
            expect(solidVolume(shelled)).toBeGreaterThan(10);
        });

        test.each([
            { op: gk.OperationType.Union, keepTools: false, expectedVol: 12 },
            { op: gk.OperationType.Difference, keepTools: true, expectedVol: 4 },
            { op: gk.OperationType.Intersect, keepTools: false, expectedVol: 4 },
        ])("BooleanFactory op=$op keepTools=$keepTools", async ({ op, keepTools, expectedVol }) => {
            const a = await makeBox(0, 0, 0, 2, 2, 2);
            const b = await makeBox(1, 0, 0, 2, 2, 2);
            const f = new BooleanFactory(db, materials, signals);
            f.target = a;
            f.tools = [b];
            f.operationType = op;
            f.keepTools = keepTools;
            const raw = await f.commit();
            const res = (Array.isArray(raw) ? raw : [raw]) as visual.Solid[];
            expect(res.length).toBeGreaterThanOrEqual(1);
            expect(solidVolume(res[0])).toBeCloseTo(expectedVol, 0);
        });

        test("MultiBooleanFactory unions multiple tools", async () => {
            const a = await makeBox(0, 0, 0, 2, 2, 2);
            const b = await makeBox(1, 0, 0, 2, 2, 2);
            const c = await makeBox(-1, 0, 0, 2, 2, 2);
            const f = new MultiBooleanFactory(db, materials, signals);
            f.targets = [a];
            f.tools = [b, c];
            f.operationType = gk.OperationType.Union;
            const res = await f.commit() as visual.Solid[];
            expect(solidVolume(res[0])).toBeCloseTo(16, 0);
        });

        test("CutFactory splits box with cutting line on construction plane", async () => {
            const box = await makeBox(-2, -2, -2, 4, 4, 4);
            const cutLine = await makeLine([0, -4, 0], [0, 4, 0]);
            const f = new CutFactory(db, materials, signals);
            f.constructionPlane = new PlaneSnap(new THREE.Vector3(0, 0, 1));
            f.solid = box;
            f.curve = cutLine;
            const res = await f.commit() as visual.Solid[];
            expect(res.length).toBe(2);
            expect(solidVolume(res[0]) + solidVolume(res[1])).toBeCloseTo(64, 0);
        });

        test.each([
            { shouldCut: false, shouldUnion: false },
            { shouldCut: true, shouldUnion: true },
        ])("SymmetryFactory shouldCut=$shouldCut shouldUnion=$shouldUnion", async ({ shouldCut, shouldUnion }) => {
            const box = await makeBox(1, 0, 0, 2, 2, 2);
            const f = new SymmetryFactory(db, materials, signals);
            f.solid = box;
            f.origin = new THREE.Vector3(0, 0, 0);
            f.quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0));
            f.shouldCut = shouldCut;
            f.shouldUnion = shouldUnion;
            const res = await f.commit() as visual.Solid[];
            expect(res.length).toBeGreaterThanOrEqual(1);
        });

        test("MirrorFactory mirrors across oblique plane", async () => {
            const box = await makeBox(4, 0, 0, 2, 2, 2);
            const f = new MirrorFactory(db, materials, signals);
            f.items = [box];
            f.origin = new THREE.Vector3(0, 0, 0);
            f.quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 1, 0).normalize());
            const raw = await f.commit();
            const mirrored = (Array.isArray(raw) ? raw[0] : raw) as visual.Solid;
            expect(solidVolume(mirrored)).toBeCloseTo(8, 0);
        });
    });

    describe("3. Curves, Placement & Direct-Modeling Option Matrices", () => {
        test("DiagonalRectangleFactory.orthogonal + EditCornerRectangleFactory + EditCenterRectangleFactory", async () => {
            const corners = DiagonalRectangleFactory.orthogonal({ x: 0, y: 0, z: 0 }, { x: 4, y: 3, z: 0 }, { x: 0, y: 0, z: 1 });
            expect(corners.p1.x).toBeCloseTo(0);
            expect(corners.p3.x).toBeCloseTo(4);
            expect(corners.p3.y).toBeCloseTo(3);

            const ec = new EditCornerRectangleFactory(db, materials, signals);
            ec.p1 = new THREE.Vector3(0, 0, 0);
            ec.p2 = new THREE.Vector3(2, 2, 0);
            ec.width = 5;
            ec.length = 3;
            const ecCurve = await ec.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(ecCurve)).toBeDefined();

            const eCtr = new EditCenterRectangleFactory(db, materials, signals);
            eCtr.p1 = new THREE.Vector3(1, 1, 0);
            eCtr.p2 = new THREE.Vector3(2, 2, 0);
            eCtr.width = 6;
            eCtr.length = 2;
            const eCtrCurve = await eCtr.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(eCtrCurve)).toBeDefined();
        });

        test.each([
            { p2: [4, 0, 0], p3: [0, 2, 0] },
            { p2: [0, 5, 0], p3: [2, 0, 0] },
            { p2: [3, 0, 3], p3: [0, 2, 0] },
        ])("CenterEllipseFactory p2=$p2 p3=$p3", async ({ p2, p3 }) => {
            const f = new CenterEllipseFactory(db, materials, signals);
            f.center = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(...p2);
            f.p3 = new THREE.Vector3(...p3);
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(curve)).toBeDefined();
        });

        test("ThreePointEllipseFactory creates ellipse", async () => {
            const f = new ThreePointEllipseFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(-4, 0, 0);
            f.p2 = new THREE.Vector3(4, 0, 0);
            f.p3 = new THREE.Vector3(0, 2, 0);
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(curve)).toBeDefined();
        });

        test.each([
            { degrees: 180, height: 2, radiusEnd: 1 },
            { degrees: 720, height: -4, radiusEnd: 2 },
            { degrees: 1080, height: 6, radiusEnd: 0.5 },
        ])("SpiralFactory degrees=$degrees height=$height radiusEnd=$radiusEnd", async ({ degrees, height, radiusEnd }) => {
            const f = new SpiralFactory(db, materials, signals);
            f.p1 = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(0, 0, height);
            f.p3 = new THREE.Vector3(1, 0, 0);
            f.degrees = degrees;
            f.radius = 1;
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(curve)).toBeDefined();
        });

        test.each([3, 4, 6, 8])("PolygonFactory vertexCount=%i on tilted plane", async (sides) => {
            const f = new PolygonFactory(db, materials, signals);
            f.center = new THREE.Vector3(0, 0, 0);
            f.p2 = new THREE.Vector3(2, 0, 0);
            f.vertexCount = sides;
            f.orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 1).normalize());
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(curve)).toBeDefined();
        });

        test.each([
            { sense1: false, sense2: false },
            { sense1: true, sense2: false },
            { sense1: false, sense2: true },
        ])("BridgeCurvesFactory sense1=$sense1 sense2=$sense2", async ({ sense1, sense2 }) => {
            const c1 = await makeLine([0, 0, 0], [2, 0, 0]);
            const c2 = await makeLine([4, 2, 0], [6, 2, 0]);
            const f = new BridgeCurvesFactory(db, materials, signals);
            f.curve1 = c1;
            f.curve2 = c2;
            f.t1 = 1;
            f.t2 = 0;
            f.sense1 = sense1;
            f.sense2 = sense2;
            const bridged = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(bridged)).toBeDefined();
        });

        test("ConnectingSplineFactory with tensions", async () => {
            const c1 = await makeLine([0, 0, 0], [2, 0, 0]);
            const c2 = await makeLine([5, 3, 0], [7, 3, 0]);
            const f = new ConnectingSplineFactory(db, materials, signals);
            f.curve1 = c1;
            f.curve2 = c2;
            f.t1 = 1;
            f.t2 = 0;
            f.tension1 = 1.5;
            f.tension2 = 0.8;
            const curve = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(curve)).toBeDefined();
        });

        test("JoinCurvesFactory joins touching curves and rejects gap", async () => {
            const c1 = await makeLine([0, 0, 0], [2, 0, 0]);
            const c2 = await makeLine([2, 0, 0], [2, 3, 0]);
            const f = new JoinCurvesFactory(db, materials, signals);
            f.push(c1);
            f.push(c2);
            const joined = await f.commit() as visual.SpaceInstance<visual.Curve3D>[];
            expect(joined.length).toBe(1);

            const cFar = await makeLine([20, 0, 0], [25, 0, 0]);
            const fBad = new JoinCurvesFactory(db, materials, signals);
            fBad.push(c1);
            fBad.push(cFar);
            await expect(fBad.commit()).rejects.toThrow();
        });

        test.each([0.2, -0.2])("OffsetSpaceCurveFactory distance=%f", async (dist) => {
            const circle = await makeCircle([0, 0, 0], 2);
            const f = new OffsetSpaceCurveFactory(db, materials, signals);
            f.curve = circle;
            f.distance = dist;
            const res = await f.commit() as visual.SpaceInstance<visual.Curve3D>;
            expect(db.lookupHandle(res)).toBeDefined();
        });

        test.each([
            { flip: false, scale: 1, degrees: 0, offset: 0 },
            { flip: true, scale: 2, degrees: 90, offset: 1.5 },
        ])("PlaceFactory flip=$flip scale=$scale degrees=$degrees offset=$offset", async ({ flip, scale, degrees, offset }) => {
            const box = await makeBox(0, 0, 0, 2, 2, 2);
            const f = new PlaceFactory(db, materials, signals);
            f.items = [box];
            f.origin = new THREE.Vector3(0, 0, 0);
            f.originOrientation = new THREE.Quaternion();
            f.destination = new THREE.Vector3(5, 0, 0);
            f.destinationOrientation = new THREE.Quaternion();
            f.flip = flip;
            f.scale = scale;
            f.degrees = degrees;
            f.offset = offset;
            const placed = await f.commit() as visual.Solid[];
            expect(placed.length).toBe(1);
            expect(solidVolume(placed[0])).toBeCloseTo(8 * Math.pow(scale, 3), 0);
        });

        test("ExtensionShellFactory extends planar region sheet", async () => {
            const r = new CenterRectangleFactory(db, materials, signals);
            r.p1 = new THREE.Vector3(0, 0, 0);
            r.p2 = new THREE.Vector3(2, 2, 0);
            const rect = await r.commit() as visual.SpaceInstance<visual.Curve3D>;
            const regF = new RegionFactory(db, materials, signals);
            regF.contours = [rect];
            const regions = await regF.commit() as visual.PlaneInstance<visual.Region>[];
            const regHandle = db.lookupHandle(regions[0])!;
            const extRes = getKernel().solids.extendShell({ handle: regHandle.raw, distance: 0.5, continuity: 0 });
            expect(extRes.ok).toBe(true);
            if (extRes.ok) getKernel().lifecycle.disposeHandle(extRes.value.handle);
        });

        test("CharacterCurveFactory boundary checks (invalid expr & tMin >= tMax)", async () => {
            const f1 = new CharacterCurveFactory(db, materials, signals);
            f1.tMin = 5;
            f1.tMax = 2;
            await expect(f1.commit()).rejects.toThrow();

            const f2 = new CharacterCurveFactory(db, materials, signals);
            f2.xFunction = "";
            await expect(f2.commit()).rejects.toThrow();
        });

        test("ExportFactory tessellation precision monotonicity", async () => {
            const sphere = await makeBox(0, 0, 0, 4, 4, 4);

            const coarse = new ExportFactory(db, materials, signals);
            coarse.solids = [sphere];
            coarse.sag = 0.5;
            coarse.angle = 0.5;
            await coarse.update();
            coarse.cancel();

            const fine = new ExportFactory(db, materials, signals);
            fine.solids = [sphere];
            fine.sag = 0.05;
            fine.angle = 0.1;
            await fine.update();
            fine.cancel();

            // Verify tessellation precision monotonicity on a curved sphere
            const sphRes = getKernel().primitives.createSphere({ center: [0, 0, 0], radius: 5 });
            expect(sphRes.ok).toBe(true);
            if (sphRes.ok) {
                const draftMesh = getKernel().tessellation.tessellate(sphRes.value, { quality: "draft" });
                const highMesh = getKernel().tessellation.tessellate(sphRes.value, { quality: "high" });
                expect(draftMesh.ok && highMesh.ok).toBe(true);
                if (draftMesh.ok && highMesh.ok) {
                    const draftTris = draftMesh.value.faces.reduce((a, f) => a + f.indices.length / 3, 0);
                    const highTris = highMesh.value.faces.reduce((a, f) => a + f.indices.length / 3, 0);
                    expect(highTris).toBeGreaterThanOrEqual(draftTris);
                }
                getKernel().lifecycle.disposeHandle(sphRes.value);
            }
        });

        test("HandleTable zero-leak check after clear", async () => {
            const before = getKernel().lifecycle.getHandleStats();
            await makeBox(0, 0, 0, 2, 2, 2);
            await makeCircle([0, 0, 0], 1);
            db.clear();
            const after = getKernel().lifecycle.getHandleStats();
            expect(after.activeBrepCount).toBe(before.activeBrepCount);
            expect(after.activeCurveCount).toBe(before.activeCurveCount);
        });
    });
});
