import type {
    CreateArc3PtParams,
    CreateArcParams,
    CreateCircleParams,
    CreateEllipseParams,
    CreateInterpolatedSplineParams,
    CreateLineParams,
    CreatePolygonParams,
    CreateRectangleParams,
    CreateSpiralParams,
    EvaluateCurveParams,
    IKernelCurves,
    JoinCurvesParams,
    OffsetCurveParams,
    ProjectCurveOntoBrepParams,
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
import type { ContourCornerInfo, ContourVertexRadiusParam, CurveControlPointsResult, FilletCurvesResult, KernelResult, Mat4, RawHandle, Vec3 } from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibCurves implements IKernelCurves {
    constructor(private readonly binding: SmlibNativeBinding) {}

    createLine(params: CreateLineParams): KernelResult<RawHandle> {
        return this.binding.createLine(params);
    }

    createArc(params: CreateArcParams): KernelResult<RawHandle> {
        return this.binding.createArc(params);
    }

    createArc3Pt(params: CreateArc3PtParams): KernelResult<RawHandle> {
        return this.binding.createArc3Pt(params);
    }

    createCircle(params: CreateCircleParams): KernelResult<RawHandle> {
        return this.binding.createCircle(params);
    }

    createEllipse(params: CreateEllipseParams): KernelResult<RawHandle> {
        return this.binding.createEllipse(params);
    }

    createRectangle(params: CreateRectangleParams): KernelResult<RawHandle> {
        return this.binding.createRectangle(params);
    }

    createPolygon(params: CreatePolygonParams): KernelResult<RawHandle> {
        return this.binding.createPolygon(params);
    }

    createInterpolatedSpline(params: CreateInterpolatedSplineParams): KernelResult<RawHandle> {
        return this.binding.createInterpolatedSpline(params);
    }

    createSpiral(params: CreateSpiralParams): KernelResult<RawHandle> {
        return this.binding.createSpiral(params);
    }

    offsetCurve(params: OffsetCurveParams): KernelResult<RawHandle> {
        return this.binding.offsetCurve(params);
    }

    projectCurveOntoBrep(params: ProjectCurveOntoBrepParams): KernelResult<RawHandle[]> {
        return this.binding.projectCurveOntoBrep(params);
    }

    joinCurves(params: JoinCurvesParams): KernelResult<RawHandle> {
        return this.binding.joinCurves(params);
    }

    sampleCurve(params: SampleCurveParams): KernelResult<{
        readonly positions: Float32Array;
        readonly length: number;
        readonly isClosed: boolean;
    }> {
        return this.binding.sampleCurve(params);
    }

    evaluateCurve(params: EvaluateCurveParams): KernelResult<{
        readonly point: Vec3;
        readonly tangent: Vec3;
    }> {
        return this.binding.evaluateCurve(params);
    }

    extractEdgeCurve(params: ExtractEdgeCurveParams): KernelResult<RawHandle> {
        return this.binding.extractEdgeCurve(params);
    }

    trimCurve(params: TrimCurveParams): KernelResult<RawHandle> {
        return this.binding.trimCurve(params);
    }

    splitCurve(params: SplitCurveParams): KernelResult<readonly [RawHandle, RawHandle]> {
        return this.binding.splitCurve(params);
    }

    blendCurves(params: BlendCurvesParams): KernelResult<RawHandle> {
        return this.binding.blendCurves(params);
    }

    filletCurves(params: FilletCurvesParams): KernelResult<FilletCurvesResult> {
        return this.binding.filletCurves(params);
    }

    projectCurveToPlane(params: ProjectCurveToPlaneParams): KernelResult<RawHandle> {
        return this.binding.projectCurveToPlane(params);
    }

    getCurveControlPoints(params: GetCurveControlPointsParams): KernelResult<CurveControlPointsResult> {
        return this.binding.getCurveControlPoints(params);
    }

    editCurveControlPoints(params: EditCurveControlPointsParams): KernelResult<RawHandle> {
        return this.binding.editCurveControlPoints(params);
    }

    createCircle3Pt(params: { readonly p1: Vec3; readonly p2: Vec3; readonly p3: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createCircle3Pt(params);
    }

    createCircle2Pt(params: { readonly p1: Vec3; readonly p2: Vec3; readonly normal: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createCircle2Pt(params);
    }

    createArcCenterStartEnd(params: { readonly center: Vec3; readonly start: Vec3; readonly end: Vec3; readonly normalHint?: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createArcCenterStartEnd(params);
    }

    createEllipseFromPoints(params: { readonly center: Vec3; readonly majorPoint: Vec3; readonly minorPoint: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createEllipseFromPoints(params);
    }

    createRectangle3Pt(params: { readonly p1: Vec3; readonly p2: Vec3; readonly p3: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createRectangle3Pt(params);
    }

    createRectangleFromCorners(params: { readonly corner1: Vec3; readonly corner2: Vec3; readonly planeNormal: Vec3; readonly upHint?: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createRectangleFromCorners(params);
    }

    createPolygonFromCenterPoint(params: { readonly center: Vec3; readonly vertexPoint: Vec3; readonly normal: Vec3; readonly sides: number; readonly inscribed?: boolean }): KernelResult<RawHandle> {
        return this.binding.createPolygonFromCenterPoint(params);
    }

    createSpiralFromPoints(params: { readonly axisStart: Vec3; readonly axisEnd: Vec3; readonly startPoint: Vec3; readonly turns: number; readonly taperAngleRad?: number }): KernelResult<RawHandle> {
        return this.binding.createSpiralFromPoints(params);
    }

    getContourCornerInfo(handle: RawHandle): KernelResult<ContourCornerInfo[]> {
        return this.binding.getContourCornerInfo(handle);
    }

    filletContourVertices(params: { readonly handle: RawHandle; readonly vertexRadii: readonly ContourVertexRadiusParam[] }): KernelResult<RawHandle> {
        return this.binding.filletContourVertices(params);
    }

    offsetContourSegment(params: { readonly handle: RawHandle; readonly segmentIndex: number; readonly distance: number }): KernelResult<RawHandle> {
        return this.binding.offsetContourSegment(params);
    }

    transformCurveControlPoints(params: {
        readonly handle: RawHandle;
        readonly indices: readonly number[];
        readonly mat4?: Mat4;
        readonly delta?: Vec3;
        readonly pivot?: Vec3;
        readonly axis?: Vec3;
        readonly angleRad?: number;
        readonly scale?: Vec3;
    }): KernelResult<RawHandle> {
        return this.binding.transformCurveControlPoints(params);
    }
}
