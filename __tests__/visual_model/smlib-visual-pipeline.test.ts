import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial';
import { SmlibKernel } from '../../src/kernel/smlib';
import { CachedSerialMeshCreator } from '../../src/editor/MeshCreator';
import { SolidBuilder } from '../../src/visual_model/VisualModelBuilder';
import { Face, Layers } from '../../src/visual_model/VisualModel';
import '../../src/visual_model/VisualModelRaycasting';

describe('SMLib visual pipeline (T1.2)', () => {
    let kernel: SmlibKernel;

    beforeAll(() => {
        kernel = new SmlibKernel();
        kernel.lifecycle.init();
    });

    beforeEach(() => {
        kernel.lifecycle.disposeAll();
    });

    afterEach(() => {
        kernel.lifecycle.disposeAll();
    });

    test('Box -> CachedSerialMeshCreator -> SolidBuilder -> THREE.Raycaster hits top face with accurate distance and faceId', () => {
        const boxRes = kernel.primitives.createBox({
            center: [0, 0, 0],
            size: [10, 10, 10],
        });
        expect(boxRes.ok).toBe(true);
        if (!boxRes.ok) return;

        const handle = boxRes.value;
        try {
            const meshCreator = new CachedSerialMeshCreator(512, () => kernel);
            const mesh1 = meshCreator.createKernelMesh(handle, 'standard');
            const mesh2 = meshCreator.createKernelMesh(handle, 'standard');

            // Verify LRU cache hit returns identical cached reference
            expect(mesh2).toBe(mesh1);
            expect(meshCreator.size).toBe(1);
            expect(mesh1.faces.length).toBe(6);
            expect(mesh1.edges.length).toBe(12);

            const faceMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
            const lineMaterial = new LineMaterial({ linewidth: 1 });
            lineMaterial.resolution.set(1024, 768);
            const occludedLineMaterial = new LineMaterial({ linewidth: 1 });
            occludedLineMaterial.resolution.set(1024, 768);

            const solid = SolidBuilder.fromKernelMesh(mesh1, 1, {
                face: faceMaterial,
                line: lineMaterial,
                occludedLine: occludedLineMaterial,
            });
            solid.updateMatrixWorld(true);

            expect(solid.faces.faces.length).toBe(6);
            expect(solid.edges.edges.length).toBe(12);

            const camera = new THREE.PerspectiveCamera(45, 1024 / 768, 0.1, 1000);
            camera.position.set(0, 0, 100);
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld(true);
            camera.updateProjectionMatrix();

            const raycaster = new THREE.Raycaster(
                new THREE.Vector3(0, 0, 100),
                new THREE.Vector3(0, 0, -1),
            );
            raycaster.camera = camera;
            raycaster.layers.enable(Layers.Face);

            const hits = raycaster.intersectObject(solid.faces, false);
            expect(hits.length).toBeGreaterThanOrEqual(1);

            const topHit = hits[0] as THREE.Intersection & { topologyItem?: Face; faceId?: number };
            expect(topHit.distance).toBeCloseTo(95, 3);
            expect(topHit.point.x).toBeCloseTo(0, 3);
            expect(topHit.point.y).toBeCloseTo(0, 3);
            expect(topHit.point.z).toBeCloseTo(5, 3);

            expect(topHit.topologyItem).toBeInstanceOf(Face);
            expect(typeof topHit.topologyItem!.faceId).toBe('number');
            expect(topHit.topologyItem!.faceId!).toBeGreaterThan(0);
            expect(topHit.faceId).toBe(topHit.topologyItem!.faceId);

            // Also verify raycasting through Solid.prototype.raycast directly
            const solidHits = raycaster.intersectObject(solid, false);
            const faceHits = solidHits.filter(
                (h) => (h as THREE.Intersection & { topologyItem?: unknown }).topologyItem instanceof Face,
            );
            expect(faceHits.length).toBeGreaterThanOrEqual(1);
            expect(faceHits[0].distance).toBeCloseTo(95, 3);

            solid.dispose();
            faceMaterial.dispose();
            lineMaterial.dispose();
            occludedLineMaterial.dispose();
        } finally {
            kernel.lifecycle.disposeHandle(handle);
        }

        const stats = kernel.lifecycle.getHandleStats();
        expect(stats.ok).toBe(true);
        if (stats.ok) {
            expect(stats.value.activeBrepCount).toBe(0);
        }
    });

    test('CachedSerialMeshCreator enforces LRU capacity limit', () => {
        const meshCreator = new CachedSerialMeshCreator(2, () => kernel);
        const handles = [1, 2, 3].map((s) => {
            const r = kernel.primitives.createBox({ center: [0, 0, 0], size: [s, s, s] });
            if (!r.ok) throw new Error(r.error.message);
            return r.value;
        });

        try {
            const m1 = meshCreator.createKernelMesh(handles[0], 'preview');
            meshCreator.createKernelMesh(handles[1], 'preview');
            // Touch handles[0] so handles[1] becomes LRU
            expect(meshCreator.createKernelMesh(handles[0], 'preview')).toBe(m1);
            // Insert handles[2] -> evicts handles[1]
            meshCreator.createKernelMesh(handles[2], 'preview');
            expect(meshCreator.size).toBe(2);
            expect(meshCreator.createKernelMesh(handles[0], 'preview')).toBe(m1);
        } finally {
            for (const h of handles) {
                kernel.lifecycle.disposeHandle(h);
            }
        }
    });
});
