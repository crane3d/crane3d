import type {
    BoundingBox3,
    ClosestPointResult,
    CurveIntersectionPoint,
    HandleStats,
    KernelEdgeInfo,
    KernelFaceInfo,
    KernelMassProperties,
    KernelMeshData,
    KernelResult,
    Mat4,
    RawHandle,
    SolidOperationOutput,
    TessellationOptions,
    Vec3,
} from './types';

export interface CreateBoxParams {
    readonly center: Vec3;
    readonly size: Vec3;
}

export interface CreateSphereParams {
    readonly center: Vec3;
    readonly radius: number;
}

export interface CreateCylinderParams {
    readonly origin: Vec3;
    readonly axis: Vec3;
    readonly radius: number;
    readonly height: number;
}

export interface CreateConeParams {
    readonly origin: Vec3;
    readonly axis: Vec3;
    readonly bottomRadius: number;
    readonly topRadius: number;
    readonly height: number;
}

export interface CreateTorusParams {
    readonly center: Vec3;
    readonly axis: Vec3;
    readonly majorRadius: number;
    readonly minorRadius: number;
}

export interface IKernelLifecycle {
    init(): KernelResult<{ readonly version: string }>;
    disposeHandle(handle: RawHandle): KernelResult<boolean>;
    disposeAll(): KernelResult<void>;
    getHandleStats(): KernelResult<HandleStats>;
    cloneHandle(handle: RawHandle): KernelResult<RawHandle>;
    transformHandle(handle: RawHandle, matrix: Mat4): KernelResult<RawHandle>;
}

export interface IKernelPrimitives {
    createBox(params: CreateBoxParams): KernelResult<RawHandle>;
    createSphere(params: CreateSphereParams): KernelResult<RawHandle>;
    createCylinder(params: CreateCylinderParams): KernelResult<RawHandle>;
    createCone(params: CreateConeParams): KernelResult<RawHandle>;
    createTorus(params: CreateTorusParams): KernelResult<RawHandle>;
}

export interface IKernelCurves {
    createLine(params: { readonly start: Vec3; readonly end: Vec3 }): KernelResult<RawHandle>;
    createCircle(params: { readonly center: Vec3; readonly normal: Vec3; readonly radius: number }): KernelResult<RawHandle>;
    createArc(params: { readonly center: Vec3; readonly normal: Vec3; readonly start: Vec3; readonly angleRad: number }): KernelResult<RawHandle>;
    createInterpolatedSpline(params: { readonly points: readonly Vec3[]; readonly closed: boolean }): KernelResult<RawHandle>;
    sampleCurve(params: { readonly handle: RawHandle; readonly chordTolerance?: number }): KernelResult<{
        readonly positions: Float32Array;
        readonly length: number;
        readonly isClosed: boolean;
    }>;
    evaluateCurve(params: { readonly handle: RawHandle; readonly t: number }): KernelResult<{
        readonly point: Vec3;
        readonly tangent: Vec3;
    }>;
}

export interface IKernelSolids {
    extrude(params: {
        readonly profileHandle: RawHandle;
        readonly direction: Vec3;
        readonly distance: number;
        readonly distanceBack?: number;
        readonly draftAngleRad?: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput>;
    revolve(params: {
        readonly profileHandle: RawHandle;
        readonly axisOrigin: Vec3;
        readonly axisDir: Vec3;
        readonly angleRad: number;
    }): KernelResult<SolidOperationOutput>;
    booleanUnion(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput>;
    booleanSubtract(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput>;
    booleanIntersect(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput>;
    mirrorHandle(params: {
        readonly handle: RawHandle;
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
    }): KernelResult<SolidOperationOutput>;
}

export interface IKernelQueries {
    computeMassProperties(handle: RawHandle): KernelResult<KernelMassProperties>;
    getBoundingBox(handle: RawHandle): KernelResult<BoundingBox3>;
    getFaceInfo(handle: RawHandle, faceId: number): KernelResult<KernelFaceInfo>;
    getEdgeInfo(handle: RawHandle, edgeId: number): KernelResult<KernelEdgeInfo>;
    closestPointOnCurve?(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
        readonly point: Vec3;
    }): KernelResult<ClosestPointResult>;
    closestPointOnFace?(params: {
        readonly handle: RawHandle;
        readonly faceId: number;
        readonly point: Vec3;
    }): KernelResult<ClosestPointResult>;
    intersectCurves?(params: {
        readonly curveA: RawHandle;
        readonly curveB: RawHandle;
        readonly tolerance?: number;
    }): KernelResult<CurveIntersectionPoint[]>;
}

export interface IKernelTessellation {
    tessellate(handle: RawHandle, options: TessellationOptions): KernelResult<KernelMeshData>;
}

export interface IKernelIO {
    serializeToSmb(handle: RawHandle): KernelResult<Uint8Array>;
    deserializeFromSmb(data: Uint8Array): KernelResult<RawHandle>;
}

export interface IKernel {
    readonly backendName: string;
    readonly lifecycle: IKernelLifecycle;
    readonly primitives: IKernelPrimitives;
    readonly curves: IKernelCurves;
    readonly solids: IKernelSolids;
    readonly queries: IKernelQueries;
    readonly tessellation: IKernelTessellation;
    readonly io: IKernelIO;
}
