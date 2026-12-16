import type {
    CreateBoxParams,
    CreateConeParams,
    CreateCylinderParams,
    CreateSphereParams,
    CreateTorusParams,
    IKernel,
    IKernelCurves,
    IKernelIO,
    IKernelLifecycle,
    IKernelPrimitives,
    IKernelQueries,
    IKernelSolids,
    IKernelTessellation,
} from '../interfaces';
import type {
    BoundingBox3,
    FaceMeshChunk,
    HandleStats,
    KernelEdgeInfo,
    KernelFaceInfo,
    KernelMassProperties,
    KernelMeshData,
    KernelResult,
    Mat4,
    RawHandle,
    TessellationOptions,
    Vec3,
} from '../types';

interface MockBodyRecord {
    readonly handle: RawHandle;
    readonly center: Vec3;
    readonly size: Vec3;
}

function invalidHandle<T>(operation: string): KernelResult<T> {
    return {
        ok: false,
        error: {
            code: 'INVALID_HANDLE',
            operation,
            message: 'Handle is invalid or has been disposed',
        },
    };
}

function notImplemented<T>(operation: string): KernelResult<T> {
    return {
        ok: false,
        error: {
            code: 'NOT_YET_MIGRATED',
            operation,
            message: `MockKernel does not implement ${operation}`,
        },
    };
}

function buildSyntheticBoxMesh(center: Vec3, size: Vec3): KernelMeshData {
    const hx = size[0] / 2;
    const hy = size[1] / 2;
    const hz = size[2] / 2;
    const [cx, cy, cz] = center;

    const specs: Array<{
        id: number;
        n: Vec3;
        v: [Vec3, Vec3, Vec3, Vec3];
    }> = [
        {
            id: 1,
            n: [0, 0, 1],
            v: [
                [cx - hx, cy - hy, cz + hz],
                [cx + hx, cy - hy, cz + hz],
                [cx + hx, cy + hy, cz + hz],
                [cx - hx, cy + hy, cz + hz],
            ],
        },
        {
            id: 2,
            n: [0, 0, -1],
            v: [
                [cx + hx, cy - hy, cz - hz],
                [cx - hx, cy - hy, cz - hz],
                [cx - hx, cy + hy, cz - hz],
                [cx + hx, cy + hy, cz - hz],
            ],
        },
        {
            id: 3,
            n: [1, 0, 0],
            v: [
                [cx + hx, cy - hy, cz + hz],
                [cx + hx, cy - hy, cz - hz],
                [cx + hx, cy + hy, cz - hz],
                [cx + hx, cy + hy, cz + hz],
            ],
        },
        {
            id: 4,
            n: [-1, 0, 0],
            v: [
                [cx - hx, cy - hy, cz - hz],
                [cx - hx, cy - hy, cz + hz],
                [cx - hx, cy + hy, cz + hz],
                [cx - hx, cy + hy, cz - hz],
            ],
        },
        {
            id: 5,
            n: [0, 1, 0],
            v: [
                [cx - hx, cy + hy, cz + hz],
                [cx + hx, cy + hy, cz + hz],
                [cx + hx, cy + hy, cz - hz],
                [cx - hx, cy + hy, cz - hz],
            ],
        },
        {
            id: 6,
            n: [0, -1, 0],
            v: [
                [cx - hx, cy - hy, cz - hz],
                [cx + hx, cy - hy, cz - hz],
                [cx + hx, cy - hy, cz + hz],
                [cx - hx, cy - hy, cz + hz],
            ],
        },
    ];

    const faces: FaceMeshChunk[] = specs.map((spec) => {
        const positions = new Float32Array(12);
        const normals = new Float32Array(12);
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < 4; i++) {
            const p = spec.v[i];
            positions[i * 3] = p[0];
            positions[i * 3 + 1] = p[1];
            positions[i * 3 + 2] = p[2];
            normals[i * 3] = spec.n[0];
            normals[i * 3 + 1] = spec.n[1];
            normals[i * 3 + 2] = spec.n[2];
            minX = Math.min(minX, p[0]);
            minY = Math.min(minY, p[1]);
            minZ = Math.min(minZ, p[2]);
            maxX = Math.max(maxX, p[0]);
            maxY = Math.max(maxY, p[1]);
            maxZ = Math.max(maxZ, p[2]);
        }
        const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
        return {
            faceId: spec.id,
            positions,
            normals,
            indices,
            boundingBox: [minX, minY, minZ, maxX, maxY, maxZ] as BoundingBox3,
        };
    });

    return { faces, edges: [], vertices: [] };
}

/**
 * Pure in-memory mock kernel for headless UI/controller tests without native addons.
 */
export class MockKernel implements IKernel {
    readonly backendName = 'mock';
    private readonly bodies = new Map<number, MockBodyRecord>();
    private nextId = 1;
    private totalAllocated = 0;
    private totalDisposed = 0;

    private allocate(center: Vec3, size: Vec3): RawHandle {
        const id = this.nextId++;
        const handle: RawHandle = { id, generation: 1, kind: 'solid' };
        this.bodies.set(id, { handle, center, size });
        this.totalAllocated += 1;
        return handle;
    }

    private lookup(handle: RawHandle): MockBodyRecord | null {
        const rec = this.bodies.get(handle.id);
        if (!rec || rec.handle.generation !== handle.generation) {
            return null;
        }
        return rec;
    }

    readonly lifecycle: IKernelLifecycle = {
        init: () => ({ ok: true, value: { version: 'mock-1.0.0' } }),
        disposeHandle: (handle) => {
            const rec = this.lookup(handle);
            if (!rec) return { ok: true, value: false };
            this.bodies.delete(handle.id);
            this.totalDisposed += 1;
            return { ok: true, value: true };
        },
        disposeAll: () => {
            this.totalDisposed += this.bodies.size;
            this.bodies.clear();
            return { ok: true, value: undefined };
        },
        getHandleStats: (): KernelResult<HandleStats> => ({
            ok: true,
            value: {
                activeBrepCount: this.bodies.size,
                activeCurveCount: 0,
                activeSurfaceCount: 0,
                totalAllocated: this.totalAllocated,
                totalDisposed: this.totalDisposed,
            },
        }),
        getProcessMemoryStats: () => ({
            ok: true,
            value: { rssBytes: 0, privateBytes: 0, virtualBytes: 0 },
        }),
        getRecentNativeCalls: () => ({
            ok: true,
            value: [],
        }),
        cloneHandle: (handle) => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('cloneHandle');
            return { ok: true, value: this.allocate(rec.center, rec.size) };
        },
        transformHandle: (handle, matrix: Mat4) => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('transformHandle');
            const newCenter: Vec3 = [
                rec.center[0] + matrix[12],
                rec.center[1] + matrix[13],
                rec.center[2] + matrix[14],
            ];
            return { ok: true, value: this.allocate(newCenter, rec.size) };
        },
        translateHandle: () => notImplemented('translateHandle'),
        rotateHandle: () => notImplemented('rotateHandle'),
        scaleHandle: () => notImplemented('scaleHandle'),
        placeHandle: () => notImplemented('placeHandle'),
        arrayLinear: () => notImplemented('arrayLinear'),
        arrayRadial: () => notImplemented('arrayRadial'),
    };

    readonly primitives: IKernelPrimitives = {
        createBox: (params: CreateBoxParams) => ({
            ok: true,
            value: this.allocate(params.center, params.size),
        }),
        createSphere: (params: CreateSphereParams) => {
            const d = params.radius * 2;
            return { ok: true, value: this.allocate(params.center, [d, d, d]) };
        },
        createCylinder: (params: CreateCylinderParams) => {
            const d = params.radius * 2;
            return { ok: true, value: this.allocate(params.origin, [d, d, params.height]) };
        },
        createCone: (params: CreateConeParams) => {
            const d = Math.max(params.bottomRadius, params.topRadius) * 2;
            return { ok: true, value: this.allocate(params.origin, [d, d, params.height]) };
        },
        createTorus: (params: CreateTorusParams) => {
            const d = (params.majorRadius + params.minorRadius) * 2;
            return { ok: true, value: this.allocate(params.center, [d, d, params.minorRadius * 2]) };
        },
        createBoxFromCorners: () => notImplemented('createBoxFromCorners'),
        createCylinderFromPoints: () => notImplemented('createCylinderFromPoints'),
    };

    readonly curves: IKernelCurves = {
        createLine: () => notImplemented('createLine'),
        createArc: () => notImplemented('createArc'),
        createArc3Pt: () => notImplemented('createArc3Pt'),
        createCircle: () => notImplemented('createCircle'),
        createEllipse: () => notImplemented('createEllipse'),
        createRectangle: () => notImplemented('createRectangle'),
        createPolygon: () => notImplemented('createPolygon'),
        createInterpolatedSpline: () => notImplemented('createInterpolatedSpline'),
        createSpiral: () => notImplemented('createSpiral'),
        offsetCurve: () => notImplemented('offsetCurve'),
        projectCurveOntoBrep: () => notImplemented('projectCurveOntoBrep'),
        joinCurves: () => notImplemented('joinCurves'),
        sampleCurve: () => notImplemented('sampleCurve'),
        evaluateCurve: () => notImplemented('evaluateCurve'),
        extractEdgeCurve: () => notImplemented('extractEdgeCurve'),
        trimCurve: () => notImplemented('trimCurve'),
        splitCurve: () => notImplemented('splitCurve'),
        blendCurves: () => notImplemented('blendCurves'),
        filletCurves: () => notImplemented('filletCurves'),
        projectCurveToPlane: () => notImplemented('projectCurveToPlane'),
        getCurveControlPoints: () => notImplemented('getCurveControlPoints'),
        editCurveControlPoints: () => notImplemented('editCurveControlPoints'),
        createCircle3Pt: () => notImplemented('createCircle3Pt'),
        createCircle2Pt: () => notImplemented('createCircle2Pt'),
        createArcCenterStartEnd: () => notImplemented('createArcCenterStartEnd'),
        createEllipseFromPoints: () => notImplemented('createEllipseFromPoints'),
        createRectangle3Pt: () => notImplemented('createRectangle3Pt'),
        createRectangleFromCorners: () => notImplemented('createRectangleFromCorners'),
        createPolygonFromCenterPoint: () => notImplemented('createPolygonFromCenterPoint'),
        createSpiralFromPoints: () => notImplemented('createSpiralFromPoints'),
        getContourCornerInfo: () => notImplemented('getContourCornerInfo'),
        filletContourVertices: () => notImplemented('filletContourVertices'),
        offsetContourSegment: () => notImplemented('offsetContourSegment'),
        transformCurveControlPoints: () => notImplemented('transformCurveControlPoints'),
    };

    readonly solids: IKernelSolids = {
        extrude: () => notImplemented('extrude'),
        revolve: () => notImplemented('revolve'),
        booleanUnion: () => notImplemented('booleanUnion'),
        booleanSubtract: () => notImplemented('booleanSubtract'),
        booleanIntersect: () => notImplemented('booleanIntersect'),
        mirrorHandle: () => notImplemented('mirrorHandle'),
        filletEdges: () => notImplemented('filletEdges'),
        chamferEdges: () => notImplemented('chamferEdges'),
        loftCurves: () => notImplemented('loftCurves'),
        pipeSweep: () => notImplemented('pipeSweep'),
        curveSweep: () => notImplemented('curveSweep'),
        shellSolid: () => notImplemented('shellSolid'),
        offsetBrep: () => notImplemented('offsetBrep'),
        createPlanarRegion: () => notImplemented('createPlanarRegion'),
        removeFillet: () => notImplemented('removeFillet'),
        draftExtrude: () => notImplemented('draftExtrude'),
        pushPullPlanarFace: () => notImplemented('pushPullPlanarFace'),
        cutBrep: () => notImplemented('cutBrep'),
        extendShell: () => notImplemented('extendShell'),
        draftFaces: () => notImplemented('draftFaces'),
        cutBrepByCurve: () => notImplemented('cutBrepByCurve'),
        imprintBrepByPlane: () => notImplemented('imprintBrepByPlane'),
        imprintBrepByCurve: () => notImplemented('imprintBrepByCurve'),
        createSlotOnFace: () => notImplemented('createSlotOnFace'),
        symmetryMirrorSolid: () => notImplemented('symmetryMirrorSolid'),
    };

    readonly queries: IKernelQueries = {
        computeMassProperties: (handle): KernelResult<KernelMassProperties> => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('computeMassProperties');
            const [sx, sy, sz] = rec.size;
            const [cx, cy, cz] = rec.center;
            return {
                ok: true,
                value: {
                    volume: sx * sy * sz,
                    surfaceArea: 2 * (sx * sy + sy * sz + sz * sx),
                    centroid: rec.center,
                    boundingBox: [
                        cx - sx / 2,
                        cy - sy / 2,
                        cz - sz / 2,
                        cx + sx / 2,
                        cy + sy / 2,
                        cz + sz / 2,
                    ],
                    faceCount: 6,
                    edgeCount: 12,
                    vertexCount: 8,
                    shellCount: 1,
                    isClosed: true,
                    isManifold: true,
                },
            };
        },
        getBoundingBox: (handle): KernelResult<BoundingBox3> => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('getBoundingBox');
            const [sx, sy, sz] = rec.size;
            const [cx, cy, cz] = rec.center;
            return {
                ok: true,
                value: [cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2],
            };
        },
        getFaceInfo: (handle, faceId): KernelResult<KernelFaceInfo> => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('getFaceInfo');
            return {
                ok: true,
                value: {
                    faceId,
                    surfaceType: 'plane',
                    area: rec.size[0] * rec.size[1],
                    centroid: rec.center,
                    normalAtCentroid: [0, 0, 1],
                    isPlanar: true,
                    planeOrigin: rec.center,
                    planeNormal: [0, 0, 1],
                    adjacentEdgeIds: [1, 2, 3, 4],
                },
            };
        },
        getEdgeInfo: (handle, edgeId): KernelResult<KernelEdgeInfo> => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('getEdgeInfo');
            return {
                ok: true,
                value: {
                    edgeId,
                    curveType: 'line',
                    length: rec.size[0],
                    isClosed: false,
                    startPoint: rec.center,
                    endPoint: [rec.center[0] + rec.size[0], rec.center[1], rec.center[2]],
                    midpoint: [rec.center[0] + rec.size[0] / 2, rec.center[1], rec.center[2]],
                    adjacentFaceIds: [1, 2],
                },
            };
        },
        closestPointOnCurve: () => notImplemented('closestPointOnCurve'),
        closestPointOnFace: () => notImplemented('closestPointOnFace'),
        intersectCurves: () => notImplemented('intersectCurves'),
        intersectCurveBrep: () => notImplemented('intersectCurveBrep'),
        classifyPointInSolid: () => notImplemented('classifyPointInSolid'),
        getCurveCanonicalInfo: () => notImplemented('getCurveCanonicalInfo'),
        evaluateCurveDerivatives: () => notImplemented('evaluateCurveDerivatives'),
        intersectLines: () => notImplemented('intersectLines'),
        intersectLineCurve: () => notImplemented('intersectLineCurve'),
        intersectPlanes: () => notImplemented('intersectPlanes'),
        classifyBrepAgainstPlane: () => notImplemented('classifyBrepAgainstPlane'),
        getCombinedBoundingBox: () => notImplemented('getCombinedBoundingBox'),
    };

    readonly tessellation: IKernelTessellation = {
        tessellate: (handle, _options: TessellationOptions): KernelResult<KernelMeshData> => {
            const rec = this.lookup(handle);
            if (!rec) return invalidHandle('tessellate');
            return { ok: true, value: buildSyntheticBoxMesh(rec.center, rec.size) };
        },
    };

    readonly io: IKernelIO = {
        serializeToSmb: () => notImplemented('serializeToSmb'),
        deserializeFromSmb: () => notImplemented('deserializeFromSmb'),
    };
}
