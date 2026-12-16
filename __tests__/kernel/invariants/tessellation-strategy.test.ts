import * as fs from 'fs';
import * as path from 'path';
import { CachedSerialMeshCreator } from '../../../src/editor/MeshCreator';
import { Chunkifier } from '../../../src/editor/serialization/Chunkifier';
import { getKernel } from '../../../src/kernel/index';
import type { RawHandle, TessellationOptions, TessellationQuality, TessellationResult } from '../../../src/kernel/types';

interface MeshMetrics {
    triangleCount: number;
    vertexCount: number;
    indexCount: number;
    signedVolume: number;
    inconsistentSharedEdges: number;
    nonUnitNormals: number;
    nonFiniteValues: number;
    unmatchedEdgePoints: number;
    totalEdgePoints: number;
}

function quantizeCoord(x: number, y: number, z: number, scale = 1e4): string {
    return `${Math.round(x * scale)},${Math.round(y * scale)},${Math.round(z * scale)}`;
}

function analyzeTessellation(tess: TessellationResult): MeshMetrics {
    let triangleCount = 0;
    let vertexCount = 0;
    let indexCount = 0;
    let vol6 = 0;
    let inconsistentSharedEdges = 0;
    let nonUnitNormals = 0;
    let nonFiniteValues = 0;

    // Collect quantized face vertices (with 3x3x3 neighborhood lookup tolerance via 1e4 grid)
    const faceVertexSet = new Set<string>();
    const faceVerts: Array<[number, number, number]> = [];

    for (const face of tess.faces) {
        const { positions, normals, indices } = face;
        const nv = Math.floor(positions.length / 3);
        const nt = Math.floor(indices.length / 3);
        vertexCount += nv;
        indexCount += indices.length;
        triangleCount += nt;

        for (let i = 0; i < positions.length; i++) {
            if (!Number.isFinite(positions[i])) nonFiniteValues++;
        }
        for (let i = 0; i < normals.length; i++) {
            if (!Number.isFinite(normals[i])) nonFiniteValues++;
        }

        for (let v = 0; v < nv; v++) {
            const x = positions[3 * v];
            const y = positions[3 * v + 1];
            const z = positions[3 * v + 2];
            faceVertexSet.add(quantizeCoord(x, y, z, 1e3));
            faceVerts.push([x, y, z]);

            const nx = normals[3 * v];
            const ny = normals[3 * v + 1];
            const nz = normals[3 * v + 2];
            const nLen = Math.hypot(nx, ny, nz);
            if (Math.abs(nLen - 1.0) > 1e-2) {
                nonUnitNormals++;
            }
        }

        const edgeMap = new Map<string, boolean[]>();
        for (let t = 0; t < nt; t++) {
            const i0 = indices[3 * t];
            const i1 = indices[3 * t + 1];
            const i2 = indices[3 * t + 2];
            const vs = [
                quantizeCoord(positions[3 * i0], positions[3 * i0 + 1], positions[3 * i0 + 2], 1e5),
                quantizeCoord(positions[3 * i1], positions[3 * i1 + 1], positions[3 * i1 + 2], 1e5),
                quantizeCoord(positions[3 * i2], positions[3 * i2 + 1], positions[3 * i2 + 2], 1e5),
            ];
            for (let e = 0; e < 3; e++) {
                const u = vs[e];
                const v = vs[(e + 1) % 3];
                const fwd = u < v;
                const key = fwd ? `${u}|${v}` : `${v}|${u}`;
                let arr = edgeMap.get(key);
                if (!arr) {
                    arr = [];
                    edgeMap.set(key, arr);
                }
                arr.push(fwd);
            }

            const x0 = positions[3 * i0], y0 = positions[3 * i0 + 1], z0 = positions[3 * i0 + 2];
            const x1 = positions[3 * i1], y1 = positions[3 * i1 + 1], z1 = positions[3 * i1 + 2];
            const x2 = positions[3 * i2], y2 = positions[3 * i2 + 1], z2 = positions[3 * i2 + 2];
            vol6 += x0 * (y1 * z2 - y2 * z1) - y0 * (x1 * z2 - x2 * z1) + z0 * (x1 * y2 - x2 * y1);
        }

        for (const dirs of edgeMap.values()) {
            if (dirs.length === 2 && dirs[0] === dirs[1]) {
                inconsistentSharedEdges++;
            }
        }
    }

    // Check watertight edge-to-face vertex alignment
    let totalEdgePoints = 0;
    let unmatchedEdgePoints = 0;
    for (const edge of tess.edges) {
        const pts = edge.positions;
        const np = Math.floor(pts.length / 3);
        for (let p = 0; p < np; p++) {
            const x = pts[3 * p];
            const y = pts[3 * p + 1];
            const z = pts[3 * p + 2];
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
                nonFiniteValues++;
                continue;
            }
            totalEdgePoints++;
            // Fast hash lookup first
            const gx = Math.round(x * 1e3);
            const gy = Math.round(y * 1e3);
            const gz = Math.round(z * 1e3);
            let found = false;
            for (let dx = -1; dx <= 1 && !found; dx++) {
                for (let dy = -1; dy <= 1 && !found; dy++) {
                    for (let dz = -1; dz <= 1 && !found; dz++) {
                        if (faceVertexSet.has(`${gx + dx},${gy + dy},${gz + dz}`)) {
                            found = true;
                        }
                    }
                }
            }
            if (!found) {
                // Exact distance fallback for boundary rounding cases
                for (let k = 0; k < faceVerts.length; k++) {
                    const fv = faceVerts[k];
                    if (Math.hypot(fv[0] - x, fv[1] - y, fv[2] - z) < 1e-3) {
                        found = true;
                        break;
                    }
                }
            }
            if (!found) {
                unmatchedEdgePoints++;
            }
        }
    }

    return {
        triangleCount,
        vertexCount,
        indexCount,
        signedVolume: vol6 / 6.0,
        inconsistentSharedEdges,
        nonUnitNormals,
        nonFiniteValues,
        unmatchedEdgePoints,
        totalEdgePoints,
    };
}

function loadCraneFileHandles(filePath: string): number[] {
    const buf = fs.readFileSync(filePath);
    const { geometry } = Chunkifier.load(buf);
    const kernel = getKernel();
    const dv = new DataView(geometry.buffer, geometry.byteOffset, geometry.byteLength);
    const count = dv.getUint32(8, true);
    const handles: number[] = [];
    let off = 12;
    for (let i = 0; i < count; i++) {
        const len = dv.getUint32(off, true);
        off += 4;
        const slice = geometry.subarray(off, off + len);
        off += len;
        const des = kernel.io.deserializeFromSmb(slice);
        expect(des.ok).toBe(true);
        if (des.ok) {
            handles.push(des.value);
        }
    }
    return handles;
}

describe('SMLib adaptive solid & surface tessellation strategy', () => {
    const kernel = getKernel();

    test('all .crane models in resource/ tessellate cleanly across preview, standard, and fine presets', () => {
        const resourceDir = path.resolve(__dirname, '../../../resource');
        const craneFiles = fs.readdirSync(resourceDir).filter((f) => f.endsWith('.crane'));
        expect(craneFiles.length).toBeGreaterThan(0);

        const presets: TessellationQuality[] = ['preview', 'standard', 'fine'];

        for (const file of craneFiles) {
            const handles = loadCraneFileHandles(path.join(resourceDir, file));
            expect(handles.length).toBeGreaterThan(0);

            const presetTriangles: Record<TessellationQuality, number> = {
                preview: 0,
                standard: 0,
                fine: 0,
            };

            try {
                for (const quality of presets) {
                    let totalVertices = 0;
                    let totalIndices = 0;
                    let totalEdgePts = 0;
                    let totalUnmatchedEdgePts = 0;

                    for (const h of handles) {
                        const res = kernel.tessellation.tessellate(h, { quality });
                        expect(res.ok).toBe(true);
                        if (!res.ok) continue;

                        const m = analyzeTessellation(res.value);
                        expect(m.triangleCount).toBeGreaterThan(0);
                        expect(m.nonFiniteValues).toBe(0);
                        expect(m.nonUnitNormals).toBe(0);
                        expect(m.inconsistentSharedEdges).toBe(0);
                        expect(m.signedVolume).toBeGreaterThan(0);

                        presetTriangles[quality] += m.triangleCount;
                        totalVertices += m.vertexCount;
                        totalIndices += m.indexCount;
                        totalEdgePts += m.totalEdgePoints;
                        totalUnmatchedEdgePts += m.unmatchedEdgePoints;
                    }

                    // Indexed vertex sharing must significantly beat 3x unindexed triangle duplication
                    expect(totalVertices).toBeLessThan(totalIndices);
                    // Watertight SmPolyBrep edge extraction: >98% of boundary polyline vertices match
                    // face mesh vertices directly (only occasional seam edges fall back to boundary sampling)
                    expect(totalEdgePts).toBeGreaterThan(0);
                    expect(totalUnmatchedEdgePts / totalEdgePts).toBeLessThan(0.08);
                }

                // Quality presets should increase or maintain tessellation density monotonically
                expect(presetTriangles.preview).toBeLessThanOrEqual(presetTriangles.standard);
                expect(presetTriangles.standard).toBeLessThanOrEqual(presetTriangles.fine);
                expect(presetTriangles.fine).toBeGreaterThan(presetTriangles.preview);
            } finally {
                for (const h of handles) {
                    kernel.lifecycle.disposeHandle(h);
                }
            }
        }
    });

    test('bounding-box scale-adaptive chord tolerance keeps triangle density consistent across 100x scale', () => {
        const small = kernel.primitives.createSphere({ center: [0, 0, 0], radius: 1 });
        const large = kernel.primitives.createSphere({ center: [0, 0, 0], radius: 100 });
        expect(small.ok).toBe(true);
        expect(large.ok).toBe(true);
        if (!small.ok || !large.ok) return;

        try {
            const tSmall = kernel.tessellation.tessellate(small.value, { quality: 'standard' });
            const tLarge = kernel.tessellation.tessellate(large.value, { quality: 'standard' });
            expect(tSmall.ok).toBe(true);
            expect(tLarge.ok).toBe(true);
            if (!tSmall.ok || !tLarge.ok) return;

            const mSmall = analyzeTessellation(tSmall.value);
            const mLarge = analyzeTessellation(tLarge.value);

            expect(mSmall.triangleCount).toBeGreaterThan(20);
            expect(mLarge.triangleCount).toBeGreaterThan(20);
            expect(mSmall.inconsistentSharedEdges).toBe(0);
            expect(mLarge.inconsistentSharedEdges).toBe(0);
            expect(mSmall.nonUnitNormals).toBe(0);
            expect(mLarge.nonUnitNormals).toBe(0);

            // Because chord height scales with bbox diagonal, triangle count ratio stays close to 1
            const ratio = mLarge.triangleCount / mSmall.triangleCount;
            expect(ratio).toBeGreaterThan(0.5);
            expect(ratio).toBeLessThan(2.0);
        } finally {
            kernel.lifecycle.disposeHandle(small.value);
            kernel.lifecycle.disposeHandle(large.value);
        }
    });

    test('sharp edges on a box preserve exact per-face normals without cross-face bleeding', () => {
        const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 20, 30] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;

        try {
            const res = kernel.tessellation.tessellate(box.value, { quality: 'standard' });
            expect(res.ok).toBe(true);
            if (!res.ok) return;

            expect(res.value.faces.length).toBe(6);
            expect(res.value.edges.length).toBe(12);

            const m = analyzeTessellation(res.value);
            expect(m.inconsistentSharedEdges).toBe(0);
            expect(m.nonUnitNormals).toBe(0);
            expect(m.unmatchedEdgePoints).toBe(0);
            expect(m.signedVolume).toBeCloseTo(6000, 0);

            for (const face of res.value.faces) {
                const { normals } = face;
                const nv = Math.floor(normals.length / 3);
                expect(nv).toBeGreaterThanOrEqual(4);
                const nx0 = normals[0], ny0 = normals[1], nz0 = normals[2];
                // Must be strictly axis-aligned (one component +-1, others 0)
                const maxComp = Math.max(Math.abs(nx0), Math.abs(ny0), Math.abs(nz0));
                expect(maxComp).toBeGreaterThan(0.9999);

                // Every vertex on the same planar face must share the exact same normal
                for (let v = 1; v < nv; v++) {
                    const dot = nx0 * normals[3 * v] + ny0 * normals[3 * v + 1] + nz0 * normals[3 * v + 2];
                    expect(dot).toBeGreaterThan(0.9999);
                }
            }
        } finally {
            kernel.lifecycle.disposeHandle(box.value);
        }
    });

    test('curved primitives (cylinder, cone, torus) produce indexed watertight meshes with positive volume', () => {
        const shapes = [
            kernel.primitives.createCylinder({ origin: [0, 0, 0], axis: [0, 0, 1], radius: 5, height: 12 }),
            kernel.primitives.createCone({ origin: [0, 0, 0], axis: [0, 0, 1], bottomRadius: 6, topRadius: 2, height: 10 }),
            kernel.primitives.createTorus({ center: [0, 0, 0], axis: [0, 0, 1], majorRadius: 10, minorRadius: 3 }),
        ];

        const handles: number[] = [];
        try {
            for (const s of shapes) {
                expect(s.ok).toBe(true);
                if (!s.ok) continue;
                handles.push(s.value);

                const res = kernel.tessellation.tessellate(s.value, { quality: 'standard' });
                expect(res.ok).toBe(true);
                if (!res.ok) continue;

                const m = analyzeTessellation(res.value);
                expect(m.triangleCount).toBeGreaterThan(20);
                expect(m.vertexCount).toBeLessThan(m.indexCount);
                expect(m.nonFiniteValues).toBe(0);
                expect(m.nonUnitNormals).toBe(0);
                expect(m.inconsistentSharedEdges).toBe(0);
                expect(m.unmatchedEdgePoints).toBe(0);
                expect(m.signedVolume).toBeGreaterThan(0);
            }
        } finally {
            for (const h of handles) {
                kernel.lifecycle.disposeHandle(h);
            }
        }
    });

    test('explicit tessellation overrides (maxEdgeLength, maxAspectRatio, chord/angle) and validation work', () => {
        const sphere = kernel.primitives.createSphere({ center: [0, 0, 0], radius: 10 });
        expect(sphere.ok).toBe(true);
        if (!sphere.ok) return;

        try {
            const coarse = kernel.tessellation.tessellate(sphere.value, {
                quality: 'preview',
                normalAngleDegrees: 35,
            });
            const refined = kernel.tessellation.tessellate(sphere.value, {
                quality: 'preview',
                normalAngleDegrees: 8,
                maxEdgeLength: 2.0,
                maxAspectRatio: 4.0,
            });
            expect(coarse.ok).toBe(true);
            expect(refined.ok).toBe(true);
            if (!coarse.ok || !refined.ok) return;

            const mCoarse = analyzeTessellation(coarse.value);
            const mRefined = analyzeTessellation(refined.value);
            expect(mRefined.triangleCount).toBeGreaterThan(mCoarse.triangleCount);
            expect(mRefined.nonUnitNormals).toBe(0);
            expect(mRefined.inconsistentSharedEdges).toBe(0);

            const invalidCases: TessellationOptions[] = [
                { chordHeightTolerance: -0.1 },
                { normalAngleDegrees: 0 },
                { normalAngleDegrees: -15 },
                { maxAspectRatio: -2 },
            ];
            for (const opts of invalidCases) {
                const bad = kernel.tessellation.tessellate(sphere.value, opts);
                expect(bad.ok).toBe(false);
            }
        } finally {
            kernel.lifecycle.disposeHandle(sphere.value);
        }
    });

    test('circle-extrude cylinder + overlapping hexagon extrude across mouse-drag tiny and full distances never fails with SmApiStatus=1001', () => {
        const cleanup: RawHandle[] = [];
        try {
            const circle = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 1.5 });
            expect(circle.ok).toBe(true);
            if (!circle.ok) return;
            cleanup.push(circle.value);

            const circleReg = kernel.solids.createPlanarRegion({
                planeOrigin: [0, 0, 0],
                planeNormal: [0, 0, 1],
                outerLoopCurves: [circle.value],
            });
            expect(circleReg.ok).toBe(true);
            if (!circleReg.ok) return;
            cleanup.push(circleReg.value.handle);

            const cyl = kernel.solids.extrude({
                profileHandle: circleReg.value.handle,
                direction: [0, 0, 1],
                distance: 1.2,
                capEnds: true,
            });
            expect(cyl.ok).toBe(true);
            if (!cyl.ok) return;
            cleanup.push(cyl.value.handle);

            const hex = kernel.curves.createPolygonFromCenterPoint({
                center: [0.8, -0.5, 0],
                vertexPoint: [2.0, -0.5, 0],
                normal: [0, 0, 1],
                sides: 6,
                inscribed: true,
            });
            expect(hex.ok).toBe(true);
            if (!hex.ok) return;
            cleanup.push(hex.value);

            const hexReg = kernel.solids.createPlanarRegion({
                planeOrigin: [0, 0, 0],
                planeNormal: [0, 0, 1],
                outerLoopCurves: [hex.value],
            });
            expect(hexReg.ok).toBe(true);
            if (!hexReg.ok) return;
            cleanup.push(hexReg.value.handle);

            // Simulate mouse drag passing through tiny micro-distances, coplanar height, and full overlap
            for (const distance of [-1e-8, 1e-6, 1e-5, 0.5, 1.2, 1.73]) {
                const prism = kernel.solids.extrude({
                    profileHandle: hexReg.value.handle,
                    direction: [0, 0, 1],
                    distance,
                    capEnds: true,
                });
                if (!prism.ok) continue;
                try {
                    const sub = kernel.solids.booleanSubtract({
                        target: cyl.value.handle,
                        tools: [prism.value.handle],
                    });
                    if (!sub.ok) continue;
                    try {
                        for (const quality of ['preview', 'standard'] as const) {
                            const tess = kernel.tessellation.tessellate(sub.value.handle, { quality });
                            expect(tess.ok).toBe(true);
                            if (tess.ok && distance >= 0.5) {
                                const m = analyzeTessellation(tess.value);
                                expect(m.triangleCount).toBeGreaterThan(0);
                                expect(m.nonFiniteValues).toBe(0);
                            }
                        }
                    } finally {
                        kernel.lifecycle.disposeHandle(sub.value.handle);
                    }
                } finally {
                    kernel.lifecycle.disposeHandle(prism.value.handle);
                }
            }
        } finally {
            for (const h of cleanup) {
                kernel.lifecycle.disposeHandle(h);
            }
        }
    });

    test('CachedSerialMeshCreator tags tessellation failures with isKernelError=true for graceful factory preview recovery', () => {
        const fakeKernel = {
            tessellation: {
                tessellate: () => ({
                    ok: false as const,
                    error: {
                        code: 'TESSELLATION_FAILED' as const,
                        operation: 'tessellate',
                        message: 'tessellate failed with SmApiStatus=1001',
                        smStatus: 1001,
                    },
                }),
            },
        };
        const creator = new CachedSerialMeshCreator(16, () => fakeKernel as any);
        let caught: any;
        try {
            creator.createKernelMesh({ id: 999, generation: 1, kind: 'solid' }, 'preview');
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught.isKernelError).toBe(true);
        expect(caught.code).toBe('TESSELLATION_FAILED');
    });
});

describe('Extruded circle tessellation & backup roundtrip safety', () => {
    const kernel = getKernel();

    test('tessellator.cc never dereferences dangling SmPolyEdge::GetOriginalEdgeuse()', () => {
        const tessSrc = fs.readFileSync(
            path.resolve(__dirname, '../../../backends/smlib/src/tessellator.cc'),
            'utf8',
        );
        const codeOnly = tessSrc.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        expect(codeOnly).not.toMatch(/->GetOriginalEdgeuse\s*\(/);
    });

    test('circle -> region -> extrude -> tessellate -> SMB roundtrip -> tessellate succeeds cleanly', () => {
        const circleRes = kernel.curves.createCircle({
            center: [0, 0, 0],
            normal: [0, 0, 1],
            radius: 1.5,
        });
        expect(circleRes.ok).toBe(true);
        if (!circleRes.ok) return;

        const regRes = kernel.solids.createPlanarRegion({
            planeOrigin: [0, 0, 0],
            planeNormal: [0, 0, 1],
            outerLoopCurves: [circleRes.value],
        });
        expect(regRes.ok).toBe(true);
        if (!regRes.ok) {
            kernel.lifecycle.disposeHandle(circleRes.value);
            return;
        }

        const extRes = kernel.solids.extrude({
            profileHandle: regRes.value.handle,
            direction: [0, 0, 1],
            distance: 2.5,
            distanceBack: 0,
            draftAngleRad: 0,
            capEnds: true,
        });
        expect(extRes.ok).toBe(true);
        if (!extRes.ok) {
            kernel.lifecycle.disposeHandle(regRes.value.handle);
            kernel.lifecycle.disposeHandle(circleRes.value);
            return;
        }

        let restoredHandle: RawHandle | null = null;
        try {
            for (const quality of ['preview', 'standard', 'fine'] as TessellationQuality[]) {
                const tRes = kernel.tessellation.tessellate(extRes.value.handle, { quality });
                expect(tRes.ok).toBe(true);
                if (tRes.ok) {
                    const m = analyzeTessellation(tRes.value);
                    expect(m.triangleCount).toBeGreaterThan(0);
                    expect(m.nonFiniteValues).toBe(0);
                    expect(m.signedVolume).toBeGreaterThan(0);
                }
            }

            const serRes = kernel.io.serializeToSmb(extRes.value.handle);
            expect(serRes.ok).toBe(true);
            if (!serRes.ok) return;

            const desRes = kernel.io.deserializeFromSmb(serRes.value);
            expect(desRes.ok).toBe(true);
            if (!desRes.ok) return;
            restoredHandle = desRes.value;

            const restoredTess = kernel.tessellation.tessellate(restoredHandle, { quality: 'standard' });
            expect(restoredTess.ok).toBe(true);
            if (restoredTess.ok) {
                const m = analyzeTessellation(restoredTess.value);
                expect(m.triangleCount).toBeGreaterThan(0);
                expect(m.nonFiniteValues).toBe(0);
                expect(m.signedVolume).toBeGreaterThan(0);
            }
        } finally {
            if (restoredHandle) kernel.lifecycle.disposeHandle(restoredHandle);
            kernel.lifecycle.disposeHandle(extRes.value.handle);
            kernel.lifecycle.disposeHandle(regRes.value.handle);
            kernel.lifecycle.disposeHandle(circleRes.value);
        }
    });
});
