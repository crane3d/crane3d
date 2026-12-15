import type { IKernelSolids } from '../interfaces';
import type { KernelResult, RawHandle, SolidOperationOutput, Vec3 } from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibSolids implements IKernelSolids {
    constructor(private readonly binding: SmlibNativeBinding) {}

    extrude(params: {
        readonly profileHandle: RawHandle;
        readonly direction: Vec3;
        readonly distance: number;
        readonly distanceBack?: number;
        readonly draftAngleRad?: number;
        readonly capEnds?: boolean;
        readonly faceId?: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.extrude(params);
    }

    revolve(params: {
        readonly profileHandle: RawHandle;
        readonly axisOrigin: Vec3;
        readonly axisDir: Vec3;
        readonly angleRad: number;
        readonly capEnds?: boolean;
        readonly faceId?: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.revolve(params);
    }

    booleanUnion(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput> {
        return this.binding.booleanUnion(params);
    }

    booleanSubtract(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput> {
        return this.binding.booleanSubtract(params);
    }

    booleanIntersect(params: { readonly target: RawHandle; readonly tools: readonly RawHandle[] }): KernelResult<SolidOperationOutput> {
        return this.binding.booleanIntersect(params);
    }

    cutBrep(params: {
        readonly target: RawHandle;
        readonly cutter?: RawHandle;
        readonly planeOrigin?: Vec3;
        readonly planeNormal?: Vec3;
        readonly removeCutPortions?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.cutBrep(params);
    }

    imprintBrep(params: {
        readonly target: RawHandle;
        readonly tool: RawHandle;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.imprintBrep(params);
    }

    mirrorHandle(params: {
        readonly handle: RawHandle;
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.mirrorHandle(params);
    }

    filletEdges(params: {
        readonly handle: RawHandle;
        readonly edgeIds: readonly number[];
        readonly radius: number;
        readonly crossSectionType?: number;
        readonly continuity?: number;
        readonly thumbweight?: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.filletEdges(params);
    }

    chamferEdges(params: {
        readonly handle: RawHandle;
        readonly edgeIds: readonly number[];
        readonly distance: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.chamferEdges(params);
    }

    loftCurves(params: {
        readonly profiles: readonly (RawHandle | readonly RawHandle[])[];
        readonly degree?: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.loftCurves(params);
    }

    pipeSweep(params: {
        readonly pathHandle: RawHandle;
        readonly radius: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.pipeSweep(params);
    }

    curveSweep(params: {
        readonly profileHandles: readonly RawHandle[];
        readonly pathHandle: RawHandle;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.curveSweep(params);
    }

    shellSolid(params: {
        readonly handle: RawHandle;
        readonly openFaceIds: readonly number[];
        readonly thickness: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.shellSolid(params);
    }

    offsetBrep(params: {
        readonly handle: RawHandle;
        readonly distance: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.offsetBrep(params);
    }

    createPlanarRegion(params: {
        readonly planeOrigin: Vec3;
        readonly planeNormal: Vec3;
        readonly outerLoopCurves: readonly RawHandle[];
        readonly innerHoleLoops?: readonly (readonly RawHandle[])[];
    }): KernelResult<SolidOperationOutput> {
        return this.binding.createPlanarRegion(params);
    }

    removeFillet(params: {
        readonly handle: RawHandle;
        readonly faceIds?: readonly number[];
    }): KernelResult<SolidOperationOutput> {
        return this.binding.removeFillet(params);
    }

    draftExtrude(params: {
        readonly profileHandles: readonly RawHandle[];
        readonly height: number;
        readonly draftAngleDeg: number;
        readonly capEnds?: boolean;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.draftExtrude(params);
    }

    pushPullPlanarFace(params: {
        readonly handle: RawHandle;
        readonly faceId: number;
        readonly distance: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.pushPullPlanarFace(params);
    }

    extendShell(params: {
        readonly handle: RawHandle;
        readonly distance: number;
        readonly continuity?: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.extendShell(params);
    }

    draftFaces(params: {
        readonly handle: RawHandle;
        readonly faceIds: readonly number[];
        readonly neutralOrigin: Vec3;
        readonly pullDirection: Vec3;
        readonly angleRad: number;
    }): KernelResult<SolidOperationOutput> {
        return this.binding.draftFaces(params);
    }

    cutBrepByCurve(params: { readonly targetHandle: RawHandle; readonly curveHandle: RawHandle; readonly extrudeDirHint?: Vec3; readonly keepBoth?: boolean }): KernelResult<SolidOperationOutput[]> {
        return this.binding.cutBrepByCurve(params);
    }

    imprintBrepByPlane(params: { readonly targetHandle: RawHandle; readonly faceIds?: readonly number[]; readonly planeOrigin: Vec3; readonly planeNormal: Vec3 }): KernelResult<SolidOperationOutput> {
        return this.binding.imprintBrepByPlane(params);
    }

    imprintBrepByCurve(params: { readonly targetHandle: RawHandle; readonly faceIds?: readonly number[]; readonly curveHandle: RawHandle; readonly direction?: Vec3 }): KernelResult<SolidOperationOutput> {
        return this.binding.imprintBrepByCurve(params);
    }

    createSlotOnFace(params: { readonly targetHandle: RawHandle; readonly faceId: number; readonly p1: Vec3; readonly p2: Vec3; readonly width: number; readonly depth: number; readonly floorRadius?: number; readonly tailAngleRad?: number }): KernelResult<SolidOperationOutput> {
        return this.binding.createSlotOnFace(params);
    }

    symmetryMirrorSolid(params: { readonly handle: RawHandle; readonly planeOrigin: Vec3; readonly planeNormal: Vec3; readonly offset?: number; readonly clipHalfSpace?: boolean; readonly unionResult?: boolean }): KernelResult<SolidOperationOutput[]> {
        return this.binding.symmetryMirrorSolid(params);
    }
}
