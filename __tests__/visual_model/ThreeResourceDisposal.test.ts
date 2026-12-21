/**
 * @jest-environment ./__tests__/jsdom-env.js
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { ThreePointBoxFactory } from '../../src/commands/box/BoxFactory';
import { CenterCircleFactory } from '../../src/commands/circle/CircleFactory';
import { ExportFactory } from '../../src/commands/export/ExportFactory';
import { AbstractGizmo, EditorLike, Mode } from '../../src/command/AbstractGizmo';
import { GizmoMaterialDatabase } from '../../src/command/GizmoMaterials';
import CommandRegistry from '../../src/components/atom/CommandRegistry';
import ContourManager from '../../src/editor/curves/ContourManager';
import { CrossPointDatabase } from '../../src/editor/curves/CrossPointDatabase';
import { PlanarCurveDatabase } from '../../src/editor/curves/PlanarCurveDatabase';
import { RegionManager } from '../../src/editor/curves/RegionManager';
import { EditorSignals } from '../../src/editor/EditorSignals';
import { Empties, ImageEmpty } from '../../src/editor/Empties';
import { GeometryDatabase } from '../../src/editor/GeometryDatabase';
import { EditorOriginator, History } from '../../src/editor/History';
import { Images } from '../../src/editor/Images';
import LayerManager from '../../src/editor/LayerManager';
import { BasicMaterialDatabase } from '../../src/editor/MaterialDatabase';
import { ParallelMeshCreator } from '../../src/editor/MeshCreator';
import { Scene } from '../../src/editor/Scene';
import { SnapManager } from '../../src/editor/snaps/SnapManager';
import { SolidCopier } from '../../src/editor/SolidCopier';
import { TextureLoader } from '../../src/editor/TextureLoader';
import * as gk from '../../src/kernel/kernel';
import { SelectionDatabase } from '../../src/selection/SelectionDatabase';
import defaultTheme from '../../src/startup/default-theme';
import { Helpers } from '../../src/util/Helpers';
import { RenderedSceneBuilder } from '../../src/visual_model/RenderedSceneBuilder';
import * as visual from '../../src/visual_model/VisualModel';
import { CurveEdgeGroupBuilder } from '../../src/visual_model/VisualModelBuilder';
import { FakeMaterials } from '../../__mocks__/FakeMaterials';

function createHarness() {
    const signals = new EditorSignals();
    const materials = new FakeMaterials();
    const db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
    const curves = new PlanarCurveDatabase(db);
    const regions = new RegionManager(db, curves);
    const contours = new ContourManager(db, curves, regions, signals);
    const images = new Images();
    const empties = new Empties(images, signals);
    const scene = new Scene(db, empties, materials, signals);
    const selection = new SelectionDatabase(db, scene, materials, signals);
    const crosses = new CrossPointDatabase();
    const snaps = new SnapManager(db, scene, crosses, signals);
    const originator = new EditorOriginator(
        db,
        empties,
        scene,
        materials,
        selection.selected,
        snaps,
        crosses,
        curves,
        contours,
        [],
        images,
    );
    const history = new History(originator, signals);
    const textures = new TextureLoader();
    const highlighter = new RenderedSceneBuilder(db, scene, textures, selection, defaultTheme, signals);

    return {
        signals,
        materials,
        db,
        curves,
        regions,
        contours,
        images,
        empties,
        scene,
        selection,
        crosses,
        snaps,
        originator,
        history,
        textures,
        highlighter,
    };
}

async function makeBoxModel(
    db: GeometryDatabase,
    materials: FakeMaterials,
    signals: EditorSignals,
    offset = 0,
): Promise<gk.Solid> {
    const factory = new ThreePointBoxFactory(db, materials, signals);
    factory.p1 = new THREE.Vector3(offset, 0, 0);
    factory.p2 = new THREE.Vector3(offset + 1, 0, 0);
    factory.p3 = new THREE.Vector3(offset + 1, 1, 0);
    factory.p4 = new THREE.Vector3(offset + 1, 1, 1);
    return await factory.calculate() as gk.Solid;
}

async function makeCircleModel(
    db: GeometryDatabase,
    materials: FakeMaterials,
    signals: EditorSignals,
    radius = 1,
): Promise<gk.SpaceInstance> {
    const factory = new CenterCircleFactory(db, materials, signals);
    factory.center = new THREE.Vector3(0, 0, 0);
    factory.radius = radius;
    return await factory.calculate() as gk.SpaceInstance;
}

function makeFakeTexture(width = 64, height = 32): THREE.Texture {
    const tex = new THREE.Texture();
    tex.image = { width, height };
    return tex;
}

describe('Three.js GPU Resource Disposal & Lifecycle Closure', () => {
    beforeAll(() => {
        if (typeof performance.mark !== 'function') {
            (performance as any).mark = () => ({});
        }
        if (typeof performance.measure !== 'function') {
            (performance as any).measure = () => ({});
        }
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('ISSUE-1: GeometryDatabase & History view ref-counting', () => {
        test('Undo/Redo safety: removing a solid then undoing does NOT dispose its view and keeps geometry & outline valid', async () => {
            const { db, materials, signals, originator, history, highlighter, selection } = createHarness();

            const beforeAdd = originator.saveToMemento();
            const solid = await db.addItem(await makeBoxModel(db, materials, signals)) as visual.Solid;
            history.add('AddBox', beforeAdd);

            const disposeSpy = jest.spyOn(solid, 'dispose');

            const beforeRemove = history.current;
            await db.removeItem(solid);
            history.add('RemoveBox', beforeRemove);

            // Still referenced by undo stack -> must NOT be disposed
            expect(disposeSpy).not.toHaveBeenCalled();

            expect(history.undo()).toBe(true);
            expect(disposeSpy).not.toHaveBeenCalled();
            expect(solid.faces.mesh.geometry.attributes.position).toBeDefined();
            expect(solid.faces.mesh.geometry.attributes.position.count).toBeGreaterThan(0);
            expect(solid.outline).toBeDefined();

            // Highlighting restored solid's edge still works cleanly
            const firstEdge = solid.edges.get(0);
            selection.selected.addEdge(firstEdge);
            highlighter.highlight();

            history.clear();
            originator.clear();
            expect(disposeSpy).toHaveBeenCalledTimes(1);
        });

        test('Overwriting _redoStack and History.clear() dispose detached Solid and Curve3D views exactly once', async () => {
            const { db, materials, signals, originator, history } = createHarness();

            // 1. Add Solid and Curve
            const m0 = originator.saveToMemento();
            const solid = await db.addItem(await makeBoxModel(db, materials, signals, 0)) as visual.Solid;
            const curve = await db.addItem(await makeCircleModel(db, materials, signals, 1)) as visual.SpaceInstance<visual.Curve3D>;
            history.add('AddItems', m0);

            const solidDispose = jest.spyOn(solid, 'dispose');
            const curveDispose = jest.spyOn(curve, 'dispose');

            // 2. Undo so solid & curve live ONLY in _redoStack
            expect(history.undo()).toBe(true);
            expect(solidDispose).not.toHaveBeenCalled();
            expect(curveDispose).not.toHaveBeenCalled();

            // 3. New operation overwrites _redoStack -> solid & curve must be disposed exactly once
            const mBranch = history.current;
            const solid2 = await db.addItem(await makeBoxModel(db, materials, signals, 5)) as visual.Solid;
            history.add('AddBox2', mBranch);

            expect(solidDispose).toHaveBeenCalledTimes(1);
            expect(curveDispose).toHaveBeenCalledTimes(1);

            const solid2Dispose = jest.spyOn(solid2, 'dispose');
            expect(solid2Dispose).not.toHaveBeenCalled();

            // 4. Clear history & originator -> solid2 disposed exactly once
            history.clear();
            originator.clear();
            expect(solid2Dispose).toHaveBeenCalledTimes(1);
            // Earlier disposed views must not be disposed a second time
            expect(solidDispose).toHaveBeenCalledTimes(1);
            expect(curveDispose).toHaveBeenCalledTimes(1);
        });

        test('GeometryDatabase.clear() and clearTemporaryObjects() dispose active and temporary views', async () => {
            const { db, materials, signals } = createHarness();
            const solid = await db.addItem(await makeBoxModel(db, materials, signals)) as visual.Solid;
            const tempHandle = await makeBoxModel(db, materials, signals, 3);
            const tempObj = await db.addTemporaryItem(tempHandle);

            const solidDispose = jest.spyOn(solid, 'dispose');
            const tempDispose = jest.spyOn(tempObj.underlying, 'dispose');

            db.clearTemporaryObjects();
            expect(tempDispose).toHaveBeenCalledTimes(1);
            expect(db.temporaryObjects.children.length).toBe(0);

            db.clear();
            expect(solidDispose).toHaveBeenCalledTimes(1);
            expect(db.items.length).toBe(0);
        });
    });

    describe('ISSUE-2: Edge highlight hot-path dynamic buffer reuse & 2x growth', () => {
        function buildSyntheticCurveGroup(edgeCount: number, segmentsPerEdge = 2): visual.CurveGroup<visual.CurveEdge> {
            const builder = new CurveEdgeGroupBuilder();
            const mat = new LineMaterial({ color: 0xffffff });
            for (let e = 0; e < edgeCount; e++) {
                const positions = new Float32Array((segmentsPerEdge + 1) * 3);
                for (let p = 0; p <= segmentsPerEdge; p++) {
                    positions[p * 3 + 0] = e + p * 0.1;
                    positions[p * 3 + 1] = e * 0.2;
                    positions[p * 3 + 2] = p * 0.3;
                }
                builder.add({ position: positions, style: 0, simpleName: e + 1, model: undefined, i: e }, e + 1, mat, mat);
            }
            return builder.build();
        }

        test('Repeated hover/selection updates reuse persistent buffer with 0 geometry disposes until capacity grows (2x)', () => {
            const group = buildSyntheticCurveGroup(600, 1);
            const matSelected = new LineMaterial({ color: 0xffaa00 });
            const matHovered = new LineMaterial({ color: 0x00aaff });

            const geoDisposeSpy = jest.spyOn(THREE.BufferGeometry.prototype, 'dispose');

            // 1. Empty -> hidden, 0 allocations/disposes
            group.updateHighlight('hovered', [], matHovered);
            expect(geoDisposeSpy).toHaveBeenCalledTimes(0);

            // 2. Hover 1 edge repeatedly across 100 different edges (all <= initial capacity 64)
            for (let i = 0; i < 100; i++) {
                group.updateHighlight('hovered', [group.get(i)], matHovered);
            }
            expect(geoDisposeSpy).toHaveBeenCalledTimes(0);

            // Verify geometry instanceCount and visibility for 1 edge
            const hoveredLine = group.temp.children.find(c => c instanceof LineSegments2 && c.material === matHovered) as LineSegments2;
            expect(hoveredLine).toBeDefined();
            expect(hoveredLine.visible).toBe(true);
            expect((hoveredLine.geometry as LineSegmentsGeometry).instanceCount).toBe(1);

            // 3. Highlight 50 edges (still <= 64 capacity) -> 0 disposes
            const edges50 = Array.from({ length: 50 }, (_, i) => group.get(i));
            group.updateHighlight('selected', edges50, matSelected);
            expect(geoDisposeSpy).toHaveBeenCalledTimes(0);

            // 4. Grow to 500 edges (> 64 capacity) -> triggers 2x growth & disposes old buffer exactly once
            const edges500 = Array.from({ length: 500 }, (_, i) => group.get(i));
            group.updateHighlight('selected', edges500, matSelected);
            expect(geoDisposeSpy).toHaveBeenCalledTimes(1);

            const selectedLine = group.temp.children.find(c => c instanceof LineSegments2 && c.material === matSelected) as LineSegments2;
            expect(selectedLine).toBeDefined();
            expect(selectedLine.visible).toBe(true);
            expect((selectedLine.geometry as LineSegmentsGeometry).instanceCount).toBe(500);

            // 5. Clear highlight (0 edges) -> sets visible = false without disposing buffer
            group.updateHighlight('selected', [], matSelected);
            expect(selectedLine.visible).toBe(false);
            expect(geoDisposeSpy).toHaveBeenCalledTimes(1);

            // 6. CurveGroup.dispose() releases all highlight buffers & base lines
            group.dispose();
            expect(geoDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
        });
    });

    describe('ISSUE-3: Solid.dispose() releases lazy-cloned _outline geometry', () => {
        test('Accessing Solid.outline then calling Solid.dispose() disposes the cloned outline geometry once without disposing shared materials', async () => {
            const { db, materials, signals } = createHarness();
            const solid = await db.addItem(await makeBoxModel(db, materials, signals)) as visual.Solid;

            const outline = solid.outline!;
            expect(outline).toBeDefined();
            const outlineMesh = outline.children[0] as THREE.Mesh;
            expect(outlineMesh).toBeInstanceOf(THREE.Mesh);

            const outlineGeoDispose = jest.spyOn(outlineMesh.geometry, 'dispose');
            const matDisposeSpy = jest.spyOn(THREE.Material.prototype, 'dispose');

            solid.dispose();

            expect(outlineGeoDispose).toHaveBeenCalledTimes(1);
            expect(matDisposeSpy).not.toHaveBeenCalled();
        });
    });

    describe('ISSUE-4: ImageEmpty & Images texture ownership separation + EmptyMemento ref-counting', () => {
        test('Duplicating ImageEmpty and deleting/evicting one disposes only its PlaneGeometry & Material while preserving shared Texture', () => {
            const { images, empties, originator, history } = createHarness();

            const sharedTex = makeFakeTexture(128, 64);
            (images as any).path2texture.set('ref.png', sharedTex);
            const texDisposeSpy = jest.spyOn(sharedTex, 'dispose');

            const m0 = originator.saveToMemento();
            const img1 = empties.addImage('ref.png');
            const img2 = empties.duplicate(img1);
            history.add('AddAndDupImage', m0);

            const geo1Dispose = jest.spyOn(img1.plane.geometry, 'dispose');
            const mat1Dispose = jest.spyOn(img1.plane.material as THREE.Material, 'dispose');
            const geo2Dispose = jest.spyOn(img2.plane.geometry, 'dispose');

            // Delete img1, then clear history so img1 is evicted
            const m1 = history.current;
            empties.delete(img1);
            history.add('DeleteImg1', m1);

            // Undo stack still references img1 -> not yet disposed
            expect(geo1Dispose).not.toHaveBeenCalled();

            // Clear history -> img1 is no longer referenced anywhere and gets disposed
            history.clear();
            expect(geo1Dispose).toHaveBeenCalledTimes(1);
            expect(mat1Dispose).toHaveBeenCalledTimes(1);

            // Shared texture MUST NOT be disposed, and img2 must remain intact
            expect(texDisposeSpy).not.toHaveBeenCalled();
            expect(geo2Dispose).not.toHaveBeenCalled();
            expect((img2.plane.material as THREE.MeshBasicMaterial).map).toBe(sharedTex);

            // Now clear originator (empties + images) -> img2 and sharedTex both disposed once
            originator.clear();
            expect(geo2Dispose).toHaveBeenCalledTimes(1);
            expect(texDisposeSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe('ISSUE-5a: ExportFactory.doCommit() disposes temporary geometries', () => {
        test('ExportFactory.doCommit() disposes all temporary WireframeGeometry, face BufferGeometry, and merged geometry', async () => {
            const { db, materials, signals } = createHarness();
            const solid = await db.addItem(await makeBoxModel(db, materials, signals)) as visual.Solid;

            const tmpFile = path.join(os.tmpdir(), `crane3d-export-test-${Date.now()}.obj`);
            const factory = new ExportFactory(db, materials, signals);
            factory.solids = [solid];
            factory.filePath = tmpFile;

            const createdGeos = new Set<THREE.BufferGeometry>();
            const origSetAttribute = THREE.BufferGeometry.prototype.setAttribute;
            jest.spyOn(THREE.BufferGeometry.prototype, 'setAttribute').mockImplementation(function (this: THREE.BufferGeometry, ...args: any[]) {
                createdGeos.add(this);
                return origSetAttribute.apply(this, args as any);
            });

            const disposedGeos = new Set<THREE.BufferGeometry>();
            const origDispose = THREE.BufferGeometry.prototype.dispose;
            jest.spyOn(THREE.BufferGeometry.prototype, 'dispose').mockImplementation(function (this: THREE.BufferGeometry) {
                disposedGeos.add(this);
                return origDispose.call(this);
            });

            try {
                await factory.doCommit();
                expect(fs.existsSync(tmpFile)).toBe(true);
                expect(createdGeos.size).toBeGreaterThan(0);
                for (const geo of createdGeos) {
                    expect(disposedGeos.has(geo)).toBe(true);
                }
            } finally {
                if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
                db.clear();
            }
        });
    });

    describe('ISSUE-5b: AbstractGizmo instance-private geometry cleanup', () => {
        test('AbstractGizmo disposes instance-private geometries on finish/cancel without touching shared static geometries', () => {
            const signals = new EditorSignals();
            const materials = new FakeMaterials();
            const db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
            const images = new Images();
            const empties = new Empties(images, signals);
            const scene = new Scene(db, empties, materials, signals);
            const selection = new SelectionDatabase(db, scene, materials, signals);
            const crosses = new CrossPointDatabase();
            const snaps = new SnapManager(db, scene, crosses, signals);
            const layers = new LayerManager(selection.selected, signals);
            const helpers = new Helpers(signals, defaultTheme);
            const gizmos = new GizmoMaterialDatabase(signals, defaultTheme);
            const registry = new CommandRegistry();

            const editorLike: EditorLike = {
                db,
                helpers,
                viewports: [],
                signals,
                registry,
                gizmos,
                materials,
                snaps,
                layers,
                scene,
            };

            const sharedStaticGeo = new THREE.BoxGeometry(1, 1, 1);
            const privateGeo = new THREE.SphereGeometry(0.5, 8, 8);
            const sharedDispose = jest.spyOn(sharedStaticGeo, 'dispose');
            const privateDispose = jest.spyOn(privateGeo, 'dispose');

            class TestGizmo extends AbstractGizmo<number> {
                constructor() {
                    super('test:gizmo', editorLike);
                    this.handle.add(new THREE.Mesh(sharedStaticGeo, gizmos.white.mesh));
                    const privateMesh = new THREE.Mesh(privateGeo, gizmos.white.mesh);
                    this.handle.add(privateMesh);
                    this.registerDisposableGeometry(privateGeo);
                }
                protected override onInterrupt() {}
                onPointerMove() { return undefined; }
                onPointerUp() {}
                onPointerEnter() {}
                onPointerLeave() {}
                onPointerDown() {}
                onKeyPress() {}
                render() {}
            }

            const gizmo = new TestGizmo();
            const exec = gizmo.execute(() => {}, Mode.None);
            exec.then(() => {}, () => {});
            exec.cancel();

            expect(privateDispose).toHaveBeenCalledTimes(1);
            expect(sharedDispose).not.toHaveBeenCalled();
            sharedStaticGeo.dispose();
        });
    });

    describe('Global shared material protection', () => {
        test('MaterialDatabase and GizmoMaterialDatabase shared materials are never disposed by normal lifecycle or Editor.clear()', async () => {
            const signals = new EditorSignals();
            const materials = new BasicMaterialDatabase(signals);
            const gizmos = new GizmoMaterialDatabase(signals, defaultTheme);
            const db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
            const images = new Images();
            const empties = new Empties(images, signals);
            const scene = new Scene(db, empties, materials, signals);

            const sharedMats: THREE.Material[] = [
                materials.line(),
                materials.lineDashed(),
                materials.mesh(),
                materials.region(),
                materials.controlPoint(),
                gizmos.white.mesh,
                gizmos.red.mesh,
            ];
            const spies = sharedMats.map(m => jest.spyOn(m, 'dispose'));

            const solid = await db.addItem(await makeBoxModel(db, materials as any, signals)) as visual.Solid;
            void solid.outline;
            await db.removeItem(solid);
            db.clear();
            empties.clear();
            scene.clear();

            for (const spy of spies) {
                expect(spy).not.toHaveBeenCalled();
            }
        });
    });
});
