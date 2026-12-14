import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SmlibKernel } from '../../../src/kernel/smlib';
import {
    exportMeshToObj,
    exportMeshToStlBinary,
    invokeCadConverter,
    parseObjStats,
    parseStlBinaryStats,
} from '../../../src/editor/ImporterExporter';
import type { KernelMeshData } from '../../../src/kernel/types';

function verifyOutwardNormals(mesh: KernelMeshData, center: [number, number, number]): void {
    let totalTris = 0;
    let outwardCount = 0;
    for (const face of mesh.faces) {
        const pos = face.positions;
        const idx = face.indices;
        for (let i = 0; i + 2 < idx.length; i += 3) {
            const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
            const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
            const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
            const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];

            const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
            const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
            const nx = e1y * e2z - e1z * e2y;
            const ny = e1z * e2x - e1x * e2z;
            const nz = e1x * e2y - e1y * e2x;

            const mx = (ax + bx + cx) / 3 - center[0];
            const my = (ay + by + cy) / 3 - center[1];
            const mz = (az + bz + cz) / 3 - center[2];
            if (nx * mx + ny * my + nz * mz > 0) outwardCount++;
            totalTris++;
        }
    }
    expect(totalTris).toBeGreaterThan(0);
    expect(outwardCount).toBe(totalTris);
}

describe('Phase 3 Analytical Ground Truths & I/O (T3.1 & T3.3)', () => {
    let kernel: SmlibKernel;

    beforeAll(() => {
        kernel = new SmlibKernel();
        expect(kernel.lifecycle.init().ok).toBe(true);
    });

    afterEach(() => {
        kernel.lifecycle.disposeAll();
    });

    test('T3.1 Shell analytical truth: 10^3 cube with top face open and t=1 -> V = 424 ± 1e-2', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;

        const mesh = kernel.tessellation.tessellate(box.value, { quality: 'standard' });
        expect(mesh.ok).toBe(true);
        if (!mesh.ok) return;

        let topFaceId = -1;
        for (const f of mesh.value.faces) {
            const info = kernel.queries.getFaceInfo(box.value, f.faceId);
            if (info.ok && info.value.normalAtCentroid[2] > 0.9) {
                topFaceId = f.faceId;
                break;
            }
        }
        expect(topFaceId).toBeGreaterThan(0);

        const shelled = kernel.solids.shellSolid({
            handle: box.value,
            openFaceIds: [topFaceId],
            thickness: 1,
        });
        expect(shelled.ok).toBe(true);
        if (!shelled.ok) return;

        const props = kernel.queries.computeMassProperties(shelled.value.handle);
        expect(props.ok).toBe(true);
        if (props.ok) {
            expect(Math.abs(props.value.volume - 424)).toBeLessThan(1e-2);
            expect(props.value.isClosed).toBe(true);
            expect(props.value.isManifold).toBe(true);
        }

        // Verify CoW: original box still has volume 1000
        const origProps = kernel.queries.computeMassProperties(box.value);
        expect(origProps.ok).toBe(true);
        if (origProps.ok) expect(origProps.value.volume).toBeCloseTo(1000, 3);
    });

    test('T3.1 Fillet & Chamfer 12 edges of 10^3 cube: watertight with all outward normals', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;

        const mesh = kernel.tessellation.tessellate(box.value, { quality: 'standard' });
        expect(mesh.ok).toBe(true);
        if (!mesh.ok) return;
        const edgeIds = mesh.value.edges.map((e) => e.edgeId);
        expect(edgeIds.length).toBe(12);

        const filleted = kernel.solids.filletEdges({ handle: box.value, edgeIds, radius: 1 });
        expect(filleted.ok).toBe(true);
        if (!filleted.ok) return;

        const fProps = kernel.queries.computeMassProperties(filleted.value.handle);
        expect(fProps.ok).toBe(true);
        if (fProps.ok) {
            expect(fProps.value.isClosed).toBe(true);
            expect(fProps.value.isManifold).toBe(true);
            expect(fProps.value.volume).toBeLessThan(1000);
            expect(fProps.value.volume).toBeGreaterThan(950);
        }
        const fMesh = kernel.tessellation.tessellate(filleted.value.handle, { quality: 'standard' });
        expect(fMesh.ok).toBe(true);
        if (fMesh.ok) verifyOutwardNormals(fMesh.value, [0, 0, 0]);

        const chamfered = kernel.solids.chamferEdges({ handle: box.value, edgeIds, distance: 1 });
        expect(chamfered.ok).toBe(true);
        if (!chamfered.ok) return;

        const cProps = kernel.queries.computeMassProperties(chamfered.value.handle);
        expect(cProps.ok).toBe(true);
        if (cProps.ok) {
            expect(cProps.value.isClosed).toBe(true);
            expect(cProps.value.isManifold).toBe(true);
        }
        const cMesh = kernel.tessellation.tessellate(chamfered.value.handle, { quality: 'standard' });
        expect(cMesh.ok).toBe(true);
        if (cMesh.ok) verifyOutwardNormals(cMesh.value, [0, 0, 0]);

        // Failure mapping: non-existent edgeId returns FILLET_FAILED with failingTopologyIds
        const failed = kernel.solids.filletEdges({ handle: box.value, edgeIds: [999999], radius: 1 });
        expect(failed.ok).toBe(false);
        if (!failed.ok) {
            expect(failed.error.code).toBe('FILLET_FAILED');
            expect(failed.error.failingTopologyIds).toContain(999999);
        }
    });

    test('T3.1 Loft, PipeSweep, Spiral, and TestFilesSmb regression suite', () => {
        const c1 = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 3 });
        const c2 = kernel.curves.createCircle({ center: [0, 0, 10], normal: [0, 0, 1], radius: 3 });
        expect(c1.ok && c2.ok).toBe(true);
        if (c1.ok && c2.ok) {
            const loft = kernel.solids.loftCurves({ profiles: [c1.value, c2.value], degree: 1, capEnds: true });
            expect(loft.ok).toBe(true);
            if (loft.ok) {
                const props = kernel.queries.computeMassProperties(loft.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) expect(props.value.volume).toBeCloseTo(Math.PI * 9 * 10, 1);
            }
        }

        const pathLine = kernel.curves.createLine({ start: [0, 0, 0], end: [0, 0, 10] });
        expect(pathLine.ok).toBe(true);
        if (pathLine.ok) {
            const pipe = kernel.solids.pipeSweep({ pathHandle: pathLine.value, radius: 2, capEnds: true });
            expect(pipe.ok).toBe(true);
            if (pipe.ok) {
                const props = kernel.queries.computeMassProperties(pipe.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) expect(props.value.volume).toBeCloseTo(Math.PI * 4 * 10, 1);
            }
        }

        const spiral = kernel.curves.createSpiral({
            origin: [0, 0, 0],
            axis: [0, 0, 1],
            startPoint: [5, 0, 0],
            turns: 2,
            height: 10,
        });
        expect(spiral.ok).toBe(true);
        if (spiral.ok) {
            const sampled = kernel.curves.sampleCurve({ handle: spiral.value });
            expect(sampled.ok).toBe(true);
            const expectedLen = Math.hypot(2 * 2 * Math.PI * 5, 10);
            if (sampled.ok) expect(sampled.value.length).toBeCloseTo(expectedLen, 0);
        }

        // TestFilesSmb regression set
        const smbDir = path.resolve(__dirname, '../../../external/usd-brep/TestFilesSmb');
        const files = fs.readdirSync(smbDir).filter((f) => f.endsWith('.smb'));
        expect(files.length).toBeGreaterThanOrEqual(5);
        for (const f of files) {
            const raw = new Uint8Array(fs.readFileSync(path.join(smbDir, f)));
            const loaded = kernel.io.deserializeFromSmb(raw);
            expect(loaded.ok).toBe(true);
            if (loaded.ok) {
                const tess = kernel.tessellation.tessellate(loaded.value, { quality: 'standard' });
                expect(tess.ok).toBe(true);
                if (tess.ok) expect(tess.value.faces.length).toBeGreaterThan(0);
            }
        }
    });

    test('T3.3 Direct modeling: pushPullPlanarFace (+5 -> V=1500, -3 -> V=700) & removeFillet', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;

        const mesh = kernel.tessellation.tessellate(box.value, { quality: 'standard' });
        expect(mesh.ok).toBe(true);
        if (!mesh.ok) return;

        let topFaceId = -1;
        for (const f of mesh.value.faces) {
            const info = kernel.queries.getFaceInfo(box.value, f.faceId);
            if (info.ok && info.value.normalAtCentroid[2] > 0.9) {
                topFaceId = f.faceId;
                break;
            }
        }
        expect(topFaceId).toBeGreaterThan(0);

        const pushed = kernel.solids.pushPullPlanarFace({ handle: box.value, faceId: topFaceId, distance: 5 });
        expect(pushed.ok).toBe(true);
        if (pushed.ok) {
            const props = kernel.queries.computeMassProperties(pushed.value.handle);
            expect(props.ok).toBe(true);
            if (props.ok) expect(Math.abs(props.value.volume - 1500)).toBeLessThan(1e-2);
        }

        const pulled = kernel.solids.pushPullPlanarFace({ handle: box.value, faceId: topFaceId, distance: -3 });
        expect(pulled.ok).toBe(true);
        if (pulled.ok) {
            const props = kernel.queries.computeMassProperties(pulled.value.handle);
            expect(props.ok).toBe(true);
            if (props.ok) expect(Math.abs(props.value.volume - 700)).toBeLessThan(1e-2);
        }

        // RemoveFillet restores filleted cube back to 1000
        const filleted = kernel.solids.filletEdges({
            handle: box.value,
            edgeIds: mesh.value.edges.map((e) => e.edgeId),
            radius: 1,
        });
        expect(filleted.ok).toBe(true);
        if (filleted.ok) {
            const restored = kernel.solids.removeFillet({ handle: filleted.value.handle });
            expect(restored.ok).toBe(true);
            if (restored.ok) {
                const props = kernel.queries.computeMassProperties(restored.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) expect(Math.abs(props.value.volume - 1000)).toBeLessThan(1e-2);
            }
        }
    });

    test('T3.3 Native OBJ, STL, SMB export/import & crane-cad-converter CLI protocol', async () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;

        const mesh = kernel.tessellation.tessellate(box.value, { quality: 'standard' });
        expect(mesh.ok).toBe(true);
        if (!mesh.ok) return;

        // OBJ export & parse
        const objText = exportMeshToObj([mesh.value], 'Cube10');
        const objStats = parseObjStats(objText);
        expect(objStats.vertexCount).toBeGreaterThanOrEqual(24);
        expect(objStats.triangleCount).toBeGreaterThanOrEqual(12);

        // Binary STL export & parse
        const stlBuf = exportMeshToStlBinary([mesh.value]);
        const stlStats = parseStlBinaryStats(stlBuf);
        expect(stlStats.byteLengthValid).toBe(true);
        expect(stlStats.triangleCount).toBeGreaterThanOrEqual(12);

        // SMB serialize -> crane-cad-converter CLI SMB passthrough -> deserialize
        const ser = kernel.io.serializeToSmb(box.value);
        expect(ser.ok).toBe(true);
        if (!ser.ok) return;

        const tmpIn = path.join(os.tmpdir(), `crane_test_in_${Date.now()}.smb`);
        const tmpOut = path.join(os.tmpdir(), `crane_test_out_${Date.now()}.smb`);
        try {
            fs.writeFileSync(tmpIn, ser.value);
            const cliRes = await invokeCadConverter(tmpIn, tmpOut, 'smb');
            expect(cliRes.ok).toBe(true);
            expect(cliRes.entities).toBe(1);

            const reloaded = kernel.io.deserializeFromSmb(new Uint8Array(fs.readFileSync(tmpOut)));
            expect(reloaded.ok).toBe(true);
            if (reloaded.ok) {
                const props = kernel.queries.computeMassProperties(reloaded.value);
                expect(props.ok).toBe(true);
                if (props.ok) expect(props.value.volume).toBeCloseTo(1000, 3);
            }
        } finally {
            if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
            if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
        }
    });
});
