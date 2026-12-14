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

export interface CreateLineParams {
    readonly start: Vec3;
    readonly end: Vec3;
}

export interface CreateArcParams {
    readonly center: Vec3;
    readonly normal: Vec3;
    readonly start: Vec3;
    readonly angleRad: number;
}

export interface CreateArc3PtParams {
    readonly p1: Vec3;
    readonly p2: Vec3;
    readonly p3: Vec3;
}

export interface CreateCircleParams {
    readonly center: Vec3;
    readonly normal: Vec3;
    readonly radius: number;
}

export interface CreateEllipseParams {
    readonly center: Vec3;
    readonly normal: Vec3;
    readonly majorAxis: Vec3;
    readonly majorRadius: number;
    readonly minorRadius: number;
}

export interface CreateRectangleParams {
    readonly center: Vec3;
    readonly normal: Vec3;
    readonly xAxis: Vec3;
    readonly width: number;
    readonly height: number;
}

export interface CreatePolygonParams {
    readonly center: Vec3;
    readonly normal: Vec3;
    readonly radius: number;
    readonly sides: number;
}

export interface CreateInterpolatedSplineParams {
    readonly points: readonly Vec3[];
    readonly closed: boolean;
}

export interface OffsetCurveParams {
    readonly handle: RawHandle;
    readonly distance: number;
    readonly planeNormal?: Vec3;
}

export interface ProjectCurveOntoBrepParams {
    readonly curveHandle: RawHandle;
    readonly brepHandle: RawHandle;
    readonly direction?: Vec3;
}

export interface JoinCurvesParams {
    readonly handles: readonly RawHandle[];
    readonly tolerance?: number;
}

export interface SampleCurveParams {
    readonly handle: RawHandle;
    readonly chordTolerance?: number;
}

export interface EvaluateCurveParams {
    readonly handle: RawHandle;
    readonly t: number;
}

export interface IKernelCurves {
    createLine(params: CreateLineParams): KernelResult<RawHandle>;
    createArc(params: CreateArcParams): KernelResult<RawHandle>;
    createArc3Pt(params: CreateArc3PtParams): KernelResult<RawHandle>;
    createCircle(params: CreateCircleParams): KernelResult<RawHandle>;
    createEllipse(params: CreateEllipseParams): KernelResult<RawHandle>;
    createRectangle(params: CreateRectangleParams): KernelResult<RawHandle>;
    createPolygon(params: CreatePolygonParams): KernelResult<RawHandle>;
    createInterpolatedSpline(params: CreateInterpolatedSplineParams): KernelResult<RawHandle>;
    offsetCurve(params: OffsetCurveParams): KernelResult<RawHandle>;
    projectCurveOntoBrep(params: ProjectCurveOntoBrepParams): KernelResult<RawHandle[]>;
    joinCurves(params: JoinCurvesParams): KernelResult<RawHandle>;
    sampleCurve(params: SampleCurveParams): KernelResult<{
        readonly positions: Float32Array;
        readonly length: number;
        readonly isClosed: boolean;
    }>;
    evaluateCurve(params: EvaluateCurveParams): KernelResult<{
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
    cutBrep?(params: {
        readonly target: RawHandle;
        readonly cutter?: RawHandle;
        readonly planeOrigin?: Vec3;
        readonly planeNormal?: Vec3;
    }): KernelResult<SolidOperationOutput>;
    mirrorHandle(params: {
        readonly handle: RawHandle;
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
    }): KernelResult<SolidOperationOutput>;
}

export type PointSolidClassification = 'inside' | 'outside' | 'on_boundary';

export interface IKernelQueries {
    computeMassProperties(handle: RawHandle): KernelResult<KernelMassProperties>;
    getBoundingBox(handle: RawHandle): KernelResult<BoundingBox3>;
    getFaceInfo(handle: RawHandle, faceId: number): KernelResult<KernelFaceInfo>;
    getEdgeInfo(handle: RawHandle, edgeId: number): KernelResult<KernelEdgeInfo>;
    closestPointOnCurve(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
        readonly point: Vec3;
    }): KernelResult<ClosestPointResult>;
    closestPointOnFace(params: {
        readonly handle: RawHandle;
        readonly faceId: number;
        readonly point: Vec3;
    }): KernelResult<ClosestPointResult>;
    intersectCurves(params: {
        readonly curveA: RawHandle;
        readonly curveB: RawHandle;
        readonly tolerance?: number;
    }): KernelResult<CurveIntersectionPoint[]>;
    intersectCurveBrep(params: {
        readonly curveHandle: RawHandle;
        readonly brepHandle: RawHandle;
        readonly tolerance?: number;
    }): KernelResult<Vec3[]>;
    classifyPointInSolid(params: {
        readonly handle: RawHandle;
        readonly point: Vec3;
    }): KernelResult<PointSolidClassification>;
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
