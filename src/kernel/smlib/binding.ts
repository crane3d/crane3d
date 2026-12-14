import path from 'path';
import type {
    BoundingBox3,
    ClosestPointResult,
    CurveCanonicalInfo,
    CurveControlPointsResult,
    CurveDerivativesResult,
    CurveIntersectionPoint,
    FilletCurvesResult,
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
} from '../types';
import type {
    CreateArc3PtParams,
    CreateArcParams,
    CreateBoxParams,
    CreateCircleParams,
    CreateConeParams,
    CreateCylinderParams,
    CreateEllipseParams,
    CreateInterpolatedSplineParams,
    CreateLineParams,
    CreatePolygonParams,
    CreateRectangleParams,
    CreateSphereParams,
    CreateSpiralParams,
    CreateTorusParams,
    EvaluateCurveParams,
    JoinCurvesParams,
    OffsetCurveParams,
    ProjectCurveOntoBrepParams,
    PointSolidClassification,
    BlendCurvesParams,
    EditCurveControlPointsParams,
    ExtractEdgeCurveParams,
    FilletCurvesParams,
    GetCurveControlPointsParams,
    ProjectCurveToPlaneParams,
    SampleCurveParams,
    SplitCurveParams,
    TrimCurveParams,
} from '../interfaces';

export interface SmlibNativeBinding {
    initContext(): KernelResult<{ readonly version: string }>;
    disposeHandle(handle: RawHandle): KernelResult<boolean>;
    disposeAll(): KernelResult<void>;
    getHandleStats(): KernelResult<HandleStats>;
    createBox(params: CreateBoxParams): KernelResult<RawHandle>;
    createSphere(params: CreateSphereParams): KernelResult<RawHandle>;
    createCylinder(params: CreateCylinderParams): KernelResult<RawHandle>;
    createCone(params: CreateConeParams): KernelResult<RawHandle>;
    createTorus(params: CreateTorusParams): KernelResult<RawHandle>;
    tessellate(handle: RawHandle, options: TessellationOptions): KernelResult<KernelMeshData>;
    computeMassProperties(handle: RawHandle): KernelResult<KernelMassProperties>;
    getBoundingBox(handle: RawHandle): KernelResult<BoundingBox3>;
    getFaceInfo(handle: RawHandle, faceId: number): KernelResult<KernelFaceInfo>;
    getEdgeInfo(handle: RawHandle, edgeId: number): KernelResult<KernelEdgeInfo>;
    cloneHandle(handle: RawHandle): KernelResult<RawHandle>;
    transformHandle(handle: RawHandle, matrix: Mat4): KernelResult<RawHandle>;
    createLine(params: CreateLineParams): KernelResult<RawHandle>;
    createArc(params: CreateArcParams): KernelResult<RawHandle>;
    createArc3Pt(params: CreateArc3PtParams): KernelResult<RawHandle>;
    createCircle(params: CreateCircleParams): KernelResult<RawHandle>;
    createEllipse(params: CreateEllipseParams): KernelResult<RawHandle>;
    createRectangle(params: CreateRectangleParams): KernelResult<RawHandle>;
    createPolygon(params: CreatePolygonParams): KernelResult<RawHandle>;
    createInterpolatedSpline(params: CreateInterpolatedSplineParams): KernelResult<RawHandle>;
    createSpiral(params: CreateSpiralParams): KernelResult<RawHandle>;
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
    extrude(params: {
        readonly profileHandle: RawHandle;
        readonly direction: Vec3;
        readonly distance: number;
        readonly distanceBack?: number;
        readonly draftAngleRad?: number;
        readonly capEnds?: boolean;
        readonly faceId?: number;
    }): KernelResult<SolidOperationOutput>;
    revolve(params: {
        readonly profileHandle: RawHandle;
        readonly axisOrigin: Vec3;
        readonly axisDir: Vec3;
        readonly angleRad: number;
        readonly capEnds?: boolean;
        readonly faceId?: number;
    }): KernelResult<SolidOperationOutput>;
    booleanUnion(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput>;
    booleanSubtract(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput>;
    booleanIntersect(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput>;
    cutBrep(params: {
        readonly target: RawHandle;
        readonly cutter?: RawHandle;
        readonly planeOrigin?: Vec3;
        readonly planeNormal?: Vec3;
        readonly removeCutPortions?: boolean;
    }): KernelResult<SolidOperationOutput>;
    imprintBrep(params: {
        readonly target: RawHandle;
        readonly tool: RawHandle;
    }): KernelResult<SolidOperationOutput>;
    mirrorHandle(params: {
        readonly handle: RawHandle;
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
    }): KernelResult<SolidOperationOutput>;
    filletEdges(params: {
        readonly handle: RawHandle;
        readonly edgeIds: readonly number[];
        readonly radius: number;
        readonly crossSectionType?: number;
        readonly continuity?: number;
        readonly thumbweight?: number;
    }): KernelResult<SolidOperationOutput>;
    chamferEdges(params: {
        readonly handle: RawHandle;
        readonly edgeIds: readonly number[];
        readonly distance: number;
    }): KernelResult<SolidOperationOutput>;
    loftCurves(params: {
        readonly profiles: readonly (RawHandle | readonly RawHandle[])[];
        readonly degree?: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput>;
    pipeSweep(params: {
        readonly pathHandle: RawHandle;
        readonly radius: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput>;
    curveSweep(params: {
        readonly profileHandles: readonly RawHandle[];
        readonly pathHandle: RawHandle;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput>;
    shellSolid(params: {
        readonly handle: RawHandle;
        readonly openFaceIds: readonly number[];
        readonly thickness: number;
    }): KernelResult<SolidOperationOutput>;
    offsetBrep(params: {
        readonly handle: RawHandle;
        readonly distance: number;
    }): KernelResult<SolidOperationOutput>;
    createPlanarRegion(params: {
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
        readonly outerLoopCurves: readonly RawHandle[];
        readonly innerHoleLoops?: readonly (readonly RawHandle[])[];
    }): KernelResult<SolidOperationOutput>;
    removeFillet(params: {
        readonly handle: RawHandle;
        readonly faceIds?: readonly number[];
    }): KernelResult<SolidOperationOutput>;
    draftExtrude(params: {
        readonly profileHandles: readonly RawHandle[];
        readonly height: number;
        readonly draftAngleDeg: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput>;
    pushPullPlanarFace(params: {
        readonly handle: RawHandle;
        readonly faceId: number;
        readonly distance: number;
    }): KernelResult<SolidOperationOutput>;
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
    serializeToSmb(handle: RawHandle): KernelResult<Uint8Array>;
    deserializeFromSmb(data: Uint8Array): KernelResult<RawHandle>;
    extractEdgeCurve(params: ExtractEdgeCurveParams): KernelResult<RawHandle>;
    trimCurve(params: TrimCurveParams): KernelResult<RawHandle>;
    splitCurve(params: SplitCurveParams): KernelResult<readonly [RawHandle, RawHandle]>;
    blendCurves(params: BlendCurvesParams): KernelResult<RawHandle>;
    filletCurves(params: FilletCurvesParams): KernelResult<FilletCurvesResult>;
    projectCurveToPlane(params: ProjectCurveToPlaneParams): KernelResult<RawHandle>;
    getCurveControlPoints(params: GetCurveControlPointsParams): KernelResult<CurveControlPointsResult>;
    editCurveControlPoints(params: EditCurveControlPointsParams): KernelResult<RawHandle>;
    extendShell(params: {
        readonly handle: RawHandle;
        readonly distance: number;
        readonly continuity?: number;
    }): KernelResult<SolidOperationOutput>;
    draftFaces(params: {
        readonly handle: RawHandle;
        readonly faceIds: readonly number[];
        readonly neutralOrigin: Vec3;
        readonly pullDirection: Vec3;
        readonly angleRad: number;
    }): KernelResult<SolidOperationOutput>;
    getCurveCanonicalInfo(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
    }): KernelResult<CurveCanonicalInfo>;
    evaluateCurveDerivatives(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
        readonly t: number;
        readonly normalized?: boolean;
    }): KernelResult<CurveDerivativesResult>;
}

let cachedBinding: SmlibNativeBinding | null = null;

export function loadSmlibBinding(): SmlibNativeBinding {
    if (cachedBinding !== null) {
        return cachedBinding;
    }

    const addonPath = path.resolve(__dirname, '../../../build/Release/smlib.node');
    cachedBinding = require(addonPath) as SmlibNativeBinding;
    return cachedBinding;
}
