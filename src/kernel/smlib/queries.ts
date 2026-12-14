import type { IKernelQueries, PointSolidClassification } from '../interfaces';
import type {
    BoundingBox3,
    ClosestPointResult,
    CurveCanonicalInfo,
    CurveDerivativesResult,
    CurveIntersectionPoint,
    KernelEdgeInfo,
    KernelFaceInfo,
    KernelMassProperties,
    KernelResult,
    RawHandle,
    Vec3,
} from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibQueries implements IKernelQueries {
    constructor(private readonly binding: SmlibNativeBinding) {}

    computeMassProperties(handle: RawHandle): KernelResult<KernelMassProperties> {
        return this.binding.computeMassProperties(handle);
    }

    getBoundingBox(handle: RawHandle): KernelResult<BoundingBox3> {
        return this.binding.getBoundingBox(handle);
    }

    getFaceInfo(handle: RawHandle, faceId: number): KernelResult<KernelFaceInfo> {
        return this.binding.getFaceInfo(handle, faceId);
    }

    getEdgeInfo(handle: RawHandle, edgeId: number): KernelResult<KernelEdgeInfo> {
        return this.binding.getEdgeInfo(handle, edgeId);
    }

    closestPointOnCurve(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
        readonly point: Vec3;
    }): KernelResult<ClosestPointResult> {
        return this.binding.closestPointOnCurve(params);
    }

    closestPointOnFace(params: {
        readonly handle: RawHandle;
        readonly faceId: number;
        readonly point: Vec3;
    }): KernelResult<ClosestPointResult> {
        return this.binding.closestPointOnFace(params);
    }

    intersectCurves(params: {
        readonly curveA: RawHandle;
        readonly curveB: RawHandle;
        readonly tolerance?: number;
    }): KernelResult<CurveIntersectionPoint[]> {
        return this.binding.intersectCurves(params);
    }

    intersectCurveBrep(params: {
        readonly curveHandle: RawHandle;
        readonly brepHandle: RawHandle;
        readonly tolerance?: number;
    }): KernelResult<Vec3[]> {
        return this.binding.intersectCurveBrep(params);
    }

    classifyPointInSolid(params: {
        readonly handle: RawHandle;
        readonly point: Vec3;
    }): KernelResult<PointSolidClassification> {
        return this.binding.classifyPointInSolid(params);
    }

    getCurveCanonicalInfo(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
    }): KernelResult<CurveCanonicalInfo> {
        return this.binding.getCurveCanonicalInfo(params);
    }

    evaluateCurveDerivatives(params: {
        readonly handle: RawHandle;
        readonly edgeId?: number;
        readonly t: number;
        readonly normalized?: boolean;
    }): KernelResult<CurveDerivativesResult> {
        return this.binding.evaluateCurveDerivatives(params);
    }
}
