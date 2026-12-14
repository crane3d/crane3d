import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as THREE from 'three';
import { getKernel } from '../../../src/kernel';
import { HandleRef } from '../../../src/kernel/smlib/handle-ref';
import { ThreePointBoxFactory } from '../../../src/commands/box/BoxFactory';
import { CenterCircleFactory } from '../../../src/commands/circle/CircleFactory';
import { CurveExtrudeFactory } from '../../../src/commands/extrude/ExtrudeFactory';
import { BooleanFactory } from '../../../src/commands/boolean/BooleanFactory';
import { EditorSignals } from '../../../src/editor/EditorSignals';
import { GeometryDatabase } from '../../../src/editor/GeometryDatabase';
import { ParallelMeshCreator } from '../../../src/editor/MeshCreator';
import { SolidCopier } from '../../../src/editor/SolidCopier';
import { LegacyDocumentVersionError, PlasticityDocument, PlasticityJSON } from '../../../src/editor/serialization/PlasticityDocument';
import * as visual from '../../../src/visual_model/VisualModel';
import { FakeMaterials } from '../../../__mocks__/FakeMaterials';
import * as c3d from '../../../src/kernel/kernel';

describe('Phase 2 MVP E2E modeling loop (T2.5)', () => {
    let db: GeometryDatabase;
    let materials: FakeMaterials;
    let signals: EditorSignals;
    let tmpDir: string;

    beforeEach(() => {
        materials = new FakeMaterials();
        signals = new EditorSignals();
        db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crane3d-mvp-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('create -> extrude -> boolean -> face pick -> copy/paste -> undo/redo -> save v2 -> reload', async () => {
        const kernel = getKernel();

        // 1. Create a circle curve & extrude into a cylinder solid (radius=2, height=10)
        const makeCircle = new CenterCircleFactory(db, materials, signals);
        makeCircle.center = new THREE.Vector3(0, 0, -5);
        makeCircle.radius = 2;
        const circleView = await makeCircle.commit() as visual.SpaceInstance<visual.Curve3D>;
        expect(db.lookupHandle(circleView)).toBeInstanceOf(HandleRef);

        const extrude = new CurveExtrudeFactory(db, materials, signals);
        extrude.curves = [circleView];
        extrude.distance1 = 10;
        const cylView = await extrude.commit() as visual.Solid;
        const cylRef = db.lookupHandle(cylView)!;
        expect(cylRef).toBeInstanceOf(HandleRef);
        const cylProps = kernel.queries.computeMassProperties(cylRef.raw);
        expect(cylProps.ok).toBe(true);
        if (cylProps.ok) {
            expect(cylProps.value.volume).toBeCloseTo(Math.PI * 4 * 10, 1);
        }

        // 2. Create a 10x10x10 box & subtract the extruded cylinder
        const makeBox = new ThreePointBoxFactory(db, materials, signals);
        makeBox.p1 = new THREE.Vector3(-5, -5, -5);
        makeBox.p2 = new THREE.Vector3(5, -5, -5);
        makeBox.p3 = new THREE.Vector3(5, 5, -5);
        makeBox.p4 = new THREE.Vector3(5, 5, 5);
        const boxView = await makeBox.commit() as visual.Solid;

        const bool = new BooleanFactory(db, materials, signals);
        bool.target = boxView;
        bool.tools = [cylView];
        bool.operationType = c3d.OperationType.Difference;
        const boolResult = await bool.commit() as visual.Solid[];
        const drilledView = Array.isArray(boolResult) ? boolResult[0] : boolResult;
        const drilledRef = db.lookupHandle(drilledView)!;
        expect(drilledRef).toBeInstanceOf(HandleRef);

        const drilledProps = kernel.queries.computeMassProperties(drilledRef.raw);
        expect(drilledProps.ok).toBe(true);
        if (drilledProps.ok) {
            expect(drilledProps.value.volume).toBeCloseTo(1000 - Math.PI * 4 * 10, 0);
        }

        // 3. Face picking: verify faces carry valid SMLib topology IDs
        const faces = [...drilledView.faces];
        expect(faces.length).toBeGreaterThanOrEqual(7);
        const pickedFaceId = faces[0].index;
        const faceInfo = kernel.queries.getFaceInfo(drilledRef.raw, pickedFaceId);
        expect(faceInfo.ok).toBe(true);

        // 4. Copy / paste via cloneHandle & undo/redo via Memento
        const beforePasteMemento = db.saveToMemento();
        const clonedRes = kernel.lifecycle.cloneHandle(drilledRef.raw);
        expect(clonedRes.ok).toBe(true);
        if (!clonedRes.ok) return;
        const pastedRef = new HandleRef(clonedRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        await db.addItem(pastedRef as unknown as c3d.Item);
        const afterPasteMemento = db.saveToMemento();
        expect(db.find(visual.Solid).length).toBe(2);

        // Undo paste
        db.restoreFromMemento(beforePasteMemento);
        expect(db.find(visual.Solid).length).toBe(1);

        // Redo paste
        db.restoreFromMemento(afterPasteMemento);
        expect(db.find(visual.Solid).length).toBe(2);

        // 5. Save v2 .plasticity document (.smb bundle) and reload into a fresh GeometryDatabase
        const serializedBin = await db.serialize();
        expect(serializedBin.byteLength).toBeGreaterThan(16);

        const docPath = path.join(tmpDir, 'model.plasticity');
        const smbPath = `${docPath}.smb`;
        const v2Json: PlasticityJSON = {
            asset: { version: 2.0, schemaVersion: 2, kernel: 'smlib' },
            db: { uri: smbPath },
            viewports: [],
            materials: [],
            nodes: [],
            groups: [],
            empties: [],
            images: [],
        };
        await fs.promises.writeFile(smbPath, serializedBin);
        await fs.promises.writeFile(docPath, JSON.stringify(v2Json));

        const db2 = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, new EditorSignals());
        const loadedBin = await fs.promises.readFile(smbPath);
        const loadedItems = await db2.deserialize(loadedBin);
        expect(loadedItems.length).toBe(2);

        const loadedSolidRef = db2.lookupHandle(loadedItems[0])!;
        expect(loadedSolidRef).toBeInstanceOf(HandleRef);
        const loadedProps = kernel.queries.computeMassProperties(loadedSolidRef.raw);
        expect(loadedProps.ok).toBe(true);
        if (loadedProps.ok && drilledProps.ok) {
            expect(loadedProps.value.volume).toBeCloseTo(drilledProps.value.volume, 2);
            expect(loadedProps.value.faceCount).toBe(drilledProps.value.faceCount);
        }

        // 6. Legacy v1 document rejection check
        const v1Json = { asset: { version: 1.2 }, db: { uri: smbPath }, viewports: [], materials: [], nodes: [], groups: [], empties: [], images: [] } as PlasticityJSON;
        await expect(PlasticityDocument.load(v1Json, loadedBin, {} as any)).rejects.toThrow(LegacyDocumentVersionError);
    });
});
