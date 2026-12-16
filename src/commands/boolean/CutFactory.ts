import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3Like } from '../../kernel/index';
import type { IKernel } from '../../kernel/interfaces';
import type { RawHandle, Vec3 } from '../../kernel/types';
import { V3_X, V3_Y, V3_Z, V3_ZERO, v3, v3Add, v3AddScaled, v3Cross, v3Dot, v3Len, v3LenSq, v3Manhattan, v3Norm, v3Scale, v3Sub } from '../../kernel/math';
import { GeometryFactory, PhantomInfo, ValidationError, KernelOperationError } from '../../command/GeometryFactory';
import { ConstructionPlane } from "../../editor/snaps/ConstructionPlaneSnap";
import { PlaneSnap } from "../../editor/snaps/PlaneSnap";
import * as visual from '../../visual_model/VisualModel';

export interface CutParams {
    mergingFaces: boolean;
    mergingEdges: boolean;
    constructionPlane?: ConstructionPlane;
    axes: ('X' | 'Y' | 'Z')[];
}

export interface CutPlaneSpec {
    tag: 'smlib-plane';
    origin: Vec3Like;
    normal: Vec3Like;
}

export interface CutCurveSpec {
    tag: 'smlib-curve';
    curveRef: HandleRef;
}

type CutMode =
    | { tag: 'contour', contour: gk.Contour, placement: gk.Placement3D, info?: { Z: Vec3Like } }
    | { tag: 'surface', surface: gk.Surface }
    | { tag: 'axis', axisName: AxisName, contour?: gk.Contour, placement?: gk.Placement3D, info?: { Z: Vec3Like } }
    | CutPlaneSpec
    | CutCurveSpec;

type AxisName = 'X' | 'Y' | 'Z';

export interface SimplePlacement3D {
    readonly origin: Vec3Like;
    readonly axisZ: Vec3Like;
    GetAxisZ(): { x: number; y: number; z: number };
}

export interface Box3Like {
    min: Vec3Like;
    max: Vec3Like;
}

export interface PlaneLike {
    normal: Vec3Like;
    constant: number;
}

function makePlaneFromCoplanarPoints(a: Vec3Like, b: Vec3Like, c: Vec3Like): PlaneLike {
    const n = v3Norm(v3Cross(v3Sub(c, b), v3Sub(a, b)));
    return { normal: n, constant: -v3Dot(n, a) };
}

function makePlaneFromNormalAndPoint(normal: Vec3Like, point: Vec3Like): PlaneLike {
    const n = v3Norm(normal);
    return { normal: n, constant: -v3Dot(n, point) };
}

function planeIntersectsBox(plane: PlaneLike, bbox: Box3Like): boolean {
    let minVal = 0;
    let maxVal = 0;
    const { normal, constant } = plane;
    if (normal.x > 0) {
        minVal += normal.x * bbox.min.x;
        maxVal += normal.x * bbox.max.x;
    } else {
        minVal += normal.x * bbox.max.x;
        maxVal += normal.x * bbox.min.x;
    }
    if (normal.y > 0) {
        minVal += normal.y * bbox.min.y;
        maxVal += normal.y * bbox.max.y;
    } else {
        minVal += normal.y * bbox.max.y;
        maxVal += normal.y * bbox.min.y;
    }
    if (normal.z > 0) {
        minVal += normal.z * bbox.min.z;
        maxVal += normal.z * bbox.max.z;
    } else {
        minVal += normal.z * bbox.max.z;
        maxVal += normal.z * bbox.min.z;
    }
    return minVal + constant <= 0 && maxVal + constant >= 0;
}

function makeSimplePlacement(axisZ: Vec3Like): SimplePlacement3D {
    const n = v3Norm(axisZ);
    return {
        origin: v3(0, 0, 0),
        axisZ: n,
        GetAxisZ: () => ({ x: n.x, y: n.y, z: n.z }),
    };
}

const x_placement_simple = makeSimplePlacement(V3_X);
const y_placement_simple = makeSimplePlacement(V3_Y);
const z_placement_simple = makeSimplePlacement(V3_Z);

function cutSolidByPlaneSmlib(
    kernel: IKernel,
    solidRaw: RawHandle,
    planeOrigin: Vec3Like,
    planeNormal: Vec3Like
): HandleRef[] {
    const normal = v3Norm(planeNormal);
    const bboxRes = kernel.queries.getBoundingBox(solidRaw);
    if (!bboxRes.ok) throw new KernelOperationError(bboxRes.error.message, bboxRes.error.code);
    const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
    const box3: Box3Like = { min: v3(minX, minY, minZ), max: v3(maxX, maxY, maxZ) };
    const plane = makePlaneFromNormalAndPoint(normal, planeOrigin);
    if (!wouldCut(box3, plane)) {
        const cloned = kernel.lifecycle.cloneHandle(solidRaw);
        if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
        return [new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); })];
    }

    const originVec: Vec3 = [planeOrigin.x, planeOrigin.y, planeOrigin.z];
    const results: HandleRef[] = [];
    for (const sign of [1, -1]) {
        const cutNormal: Vec3 = [normal.x * sign, normal.y * sign, normal.z * sign];
        const cutRes = kernel.solids.cutBrep({
            target: solidRaw,
            planeOrigin: originVec,
            planeNormal: cutNormal,
            removeCutPortions: true,
        });
        if (cutRes.ok) {
            const mp = kernel.queries.computeMassProperties(cutRes.value.handle);
            if (mp.ok && mp.value.volume > 1e-9 && mp.value.faceCount > 0) {
                results.push(new HandleRef(cutRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); }));
            } else {
                kernel.lifecycle.disposeHandle(cutRes.value.handle);
            }
        }
    }

    if (results.length === 0) {
        const cloned = kernel.lifecycle.cloneHandle(solidRaw);
        if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
        return [new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); })];
    }
    return results;
}

function cutSolidByCurveSmlib(
    kernel: IKernel,
    solidRaw: RawHandle,
    curveRaw: RawHandle,
    constructionPlane?: ConstructionPlane | PlaneSnap
): HandleRef[] {
    const infoRes = kernel.queries.getCurveCanonicalInfo({ handle: curveRaw });
    if (!infoRes.ok) throw new KernelOperationError(infoRes.error.message, infoRes.error.code);
    const info = infoRes.value;

    const p0 = v3(...info.startPoint);
    const pLast = v3(...info.endPoint);
    const chord = v3Sub(pLast, p0);
    const chordLen = v3Len(chord);
    if (chordLen < 1e-7 && !info.isClosed) {
        throw new ValidationError("Cutting curve is degenerate");
    }

    const bboxRes = kernel.queries.getBoundingBox(solidRaw);
    if (!bboxRes.ok) throw new KernelOperationError(bboxRes.error.message, bboxRes.error.code);
    const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
    const box3: Box3Like = { min: v3(minX, minY, minZ), max: v3(maxX, maxY, maxZ) };

    if (info.curveType === 'line') {
        let extDir = constructionPlane?.n ? v3Norm(constructionPlane.n) : V3_Z;
        let plane = makePlaneFromCoplanarPoints(p0, pLast, v3Add(p0, extDir));
        if (!wouldCut(box3, plane)) {
            const hint = bestPlacementForCut(box3, p0, pLast);
            if (hint) {
                extDir = v3Norm(hint.axisZ);
                plane = makePlaneFromCoplanarPoints(p0, pLast, v3Add(p0, extDir));
            }
        }
        return cutSolidByPlaneSmlib(kernel, solidRaw, p0, plane.normal);
    }

    const extHint: Vec3 | undefined = constructionPlane?.n
        ? [constructionPlane.n.x, constructionPlane.n.y, constructionPlane.n.z]
        : undefined;
    const cutRes = kernel.solids.cutBrepByCurve({
        targetHandle: solidRaw,
        curveHandle: curveRaw,
        extrudeDirHint: extHint,
    });
    if (cutRes.ok && cutRes.value.length > 0) {
        return cutRes.value.map(o => new HandleRef(o.handle, (raw) => { kernel.lifecycle.disposeHandle(raw); }));
    }

    const cloned = kernel.lifecycle.cloneHandle(solidRaw);
    if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
    return [new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); })];
}

abstract class AbstractCutFactory extends GeometryFactory {
    constructionPlane?: ConstructionPlane | PlaneSnap;
    mergingFaces = true;
    mergingEdges = true;
    protected mode!: CutMode;

    private _solid!: visual.Solid;
    protected model!: gk.Solid;
    get solid(): visual.Solid { return this._solid }
    set solid(solid: visual.Solid | gk.Solid) {
        if (solid instanceof visual.Solid) {
            this.model = this.db.lookup(solid);
            this._solid = solid;
        } else {
            this.model = solid;
        }
    }

    set cutter(cutter: string | CutPlaneSpec | CutCurveSpec) {
        if (typeof cutter === "string") {
            this.axis = cutter as AxisName;
        } else if (cutter && typeof cutter === "object" && "tag" in cutter && (cutter.tag === 'smlib-plane' || cutter.tag === 'smlib-curve')) {
            this.mode = cutter as CutPlaneSpec | CutCurveSpec;
        }
    }

    set curve(inst: visual.SpaceInstance<visual.Curve3D>) {
        const handle = this.db.lookupHandle?.(inst) ?? (this.db.lookup(inst) as unknown);
        if (!(handle instanceof HandleRef)) {
            throw new ValidationError("SMLib curve handle required for cut");
        }
        this.mode = { tag: 'smlib-curve', curveRef: handle };
    }

    set surface(surface: visual.Face) {
        const parentHandle = this.db.lookupHandle?.(surface.parentItem) ?? (this.db.lookup(surface.parentItem) as unknown);
        if (!(parentHandle instanceof HandleRef)) {
            throw new ValidationError("SMLib face handle required for cut");
        }
        const kernel = getKernel();
        const faceId = surface.faceId ?? surface.index;
        const infoRes = kernel.queries.getFaceInfo(parentHandle.raw, faceId);
        if (!infoRes.ok || !infoRes.value.isPlanar || !infoRes.value.planeOrigin || !infoRes.value.planeNormal) {
            throw new ValidationError("Cutting face must be planar");
        }
        this.mode = {
            tag: 'smlib-plane',
            origin: v3(...infoRes.value.planeOrigin),
            normal: v3Norm(v3(...infoRes.value.planeNormal)),
        };
    }

    set axis(axis: AxisName) {
        this.mode = { tag: 'axis', axisName: axis };
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        return [];
    }

    get originalItem() { return this.solid }
}

export class CutFactory extends AbstractCutFactory {
    async calculate() {
        const { model: solid, mode } = this;
        if (!((solid as unknown) instanceof HandleRef)) {
            throw new ValidationError("SMLib solid handle required for CutFactory");
        }
        const solidRef = solid as unknown as HandleRef;
        const kernel = getKernel();
        const refs = await getKernelQueue().enqueue(() => {
            if (mode.tag === 'axis') {
                const normal = mode.axisName === 'X' ? V3_X : mode.axisName === 'Y' ? V3_Y : V3_Z;
                return cutSolidByPlaneSmlib(kernel, solidRef.raw, V3_ZERO, normal);
            }
            if (mode.tag === 'smlib-plane') {
                return cutSolidByPlaneSmlib(kernel, solidRef.raw, mode.origin, mode.normal);
            }
            if (mode.tag === 'smlib-curve') {
                return cutSolidByCurveSmlib(kernel, solidRef.raw, mode.curveRef.raw, this.constructionPlane);
            }
            throw new ValidationError("Unsupported cut mode for SMLib solid");
        });
        return refs as unknown as gk.Solid[];
    }
}

export class SplitFactory extends AbstractCutFactory {
    private _faces!: visual.Face[];
    private faceTopologyIds: number[] = [];
    get faces() { return this._faces; }
    set faces(faces: visual.Face[]) {
        this._faces = faces;
        this.faceTopologyIds = faces.map(f => f.faceId ?? f.index);
        this.solid = faces[0].parentItem;
    }

    async calculate() {
        const { mode, model: solid } = this;
        if (!((solid as unknown) instanceof HandleRef)) {
            throw new ValidationError("SMLib solid handle required for SplitFactory");
        }
        const solidRef = solid as unknown as HandleRef;
        const kernel = getKernel();
        const resRef = await getKernelQueue().enqueue(() => {
            if (!kernel.solids.imprintBrep) {
                throw new Error("imprintBrep is not available on current kernel");
            }
            const cloned = kernel.lifecycle.cloneHandle(solidRef.raw);
            if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
            let current: RawHandle = cloned.value;

            const toVec3 = (v: Vec3Like): Vec3 => [v.x, v.y, v.z];
            try {
                const targetFaceIds = this.faceTopologyIds.length > 0 ? this.faceTopologyIds : [1];
                for (const faceId of targetFaceIds) {
                    const infoRes = kernel.queries.getFaceInfo(current, faceId);
                    if (!infoRes.ok || !infoRes.value.isPlanar || !infoRes.value.planeOrigin || !infoRes.value.planeNormal) {
                        continue;
                    }
                    const faceOrigin = v3(...infoRes.value.planeOrigin);
                    const faceNormal = v3Norm(v3(...infoRes.value.planeNormal));

                    const tempHandles: RawHandle[] = [];
                    try {
                        let toolSheet: RawHandle | undefined;
                        if (mode.tag === 'smlib-curve') {
                            const evStart = kernel.curves.evaluateCurve({ handle: mode.curveRef.raw, t: 0 });
                            if (!evStart.ok) throw new KernelOperationError(evStart.error.message, evStart.error.code);
                            const pStart = v3(...evStart.value.point);
                            const distToFace = v3Dot(v3Sub(faceOrigin, pStart), faceNormal);
                            const bandHalf = 0.05;
                            const shift = distToFace - bandHalf;
                            const shiftedRes = kernel.lifecycle.translateHandle({
                                handle: mode.curveRef.raw,
                                delta: [
                                    faceNormal.x * shift,
                                    faceNormal.y * shift,
                                    faceNormal.z * shift,
                                ],
                            });
                            if (!shiftedRes.ok) throw new KernelOperationError(shiftedRes.error.message, shiftedRes.error.code);
                            tempHandles.push(shiftedRes.value);

                            const extRes = kernel.solids.extrude({
                                profileHandle: shiftedRes.value,
                                direction: toVec3(faceNormal),
                                distance: bandHalf * 2,
                                capEnds: false,
                            });
                            if (!extRes.ok) throw new KernelOperationError(extRes.error.message, extRes.error.code);
                            toolSheet = extRes.value.handle;
                            tempHandles.push(toolSheet);
                        } else if (mode.tag === 'smlib-plane' || mode.tag === 'axis') {
                            const cutNormal = mode.tag === 'smlib-plane'
                                ? v3Norm(mode.normal)
                                : (mode.axisName === 'X' ? V3_X : mode.axisName === 'Y' ? V3_Y : V3_Z);
                            const cutOrigin = mode.tag === 'smlib-plane' ? mode.origin : V3_ZERO;
                            const lineDirRaw = v3Cross(faceNormal, cutNormal);
                            if (v3LenSq(lineDirRaw) < 1e-10) continue;
                            const lineDir = v3Norm(lineDirRaw);

                            const c = v3Dot(faceNormal, cutNormal);
                            const denom = 1 - c * c;
                            if (denom < 1e-8) continue;
                            const d1 = v3Dot(faceOrigin, faceNormal);
                            const d2 = v3Dot(cutOrigin, cutNormal);
                            const c1 = (d1 - c * d2) / denom;
                            const c2 = (d2 - c * d1) / denom;
                            const linePt = v3AddScaled(v3Scale(faceNormal, c1), cutNormal, c2);

                            const bboxRes = kernel.queries.getBoundingBox(current);
                            if (!bboxRes.ok) throw new KernelOperationError(bboxRes.error.message, bboxRes.error.code);
                            const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
                            const diag = Math.max(
                                Math.hypot(maxX - minX, maxY - minY, maxZ - minZ),
                                1.0
                            );
                            const halfLen = diag * 4;
                            const bandHalf = 0.05;
                            const segStart = v3AddScaled(v3AddScaled(linePt, lineDir, -halfLen), faceNormal, -bandHalf);
                            const segEnd = v3AddScaled(v3AddScaled(linePt, lineDir, halfLen), faceNormal, -bandHalf);

                            const lr = kernel.curves.createLine({ start: toVec3(segStart), end: toVec3(segEnd) });
                            if (!lr.ok) throw new KernelOperationError(lr.error.message, lr.error.code);
                            tempHandles.push(lr.value);

                            const extRes = kernel.solids.extrude({
                                profileHandle: lr.value,
                                direction: toVec3(faceNormal),
                                distance: bandHalf * 2,
                                capEnds: false,
                            });
                            if (!extRes.ok) throw new KernelOperationError(extRes.error.message, extRes.error.code);
                            toolSheet = extRes.value.handle;
                            tempHandles.push(toolSheet);
                        }

                        if (toolSheet) {
                            const impRes = kernel.solids.imprintBrep({ target: current, tool: toolSheet });
                            if (impRes.ok) {
                                kernel.lifecycle.disposeHandle(current);
                                current = impRes.value.handle;
                            }
                        }
                    } finally {
                        for (const h of tempHandles) {
                            kernel.lifecycle.disposeHandle(h);
                        }
                    }
                }
                return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
            } catch (err) {
                kernel.lifecycle.disposeHandle(current);
                throw err;
            }
        });
        return resRef as unknown as gk.Solid;
    }
}

export class CutAndSplitFactory extends GeometryFactory {
    private cut = new CutFactory(this.db, this.materials, this.signals);
    private split = new SplitFactory(this.db, this.materials, this.signals);

    get faces() { return this.split.faces ?? []; }
    set faces(faces: visual.Face[]) {
        if (faces.length > 0) this.split.faces = faces;
    }
    set solid(solid: visual.Solid) { this.cut.solid = solid; }

    set curve(curve: visual.SpaceInstance<visual.Curve3D>) { this.cut.curve = curve; this.split.curve = curve; }
    set surface(plane: visual.Face) { this.cut.surface = plane; this.split.surface = plane; }
    set mergingFaces(mergingFaces: boolean) { this.cut.mergingFaces = mergingFaces; this.split.mergingFaces = mergingFaces; }
    set mergingEdges(mergingEdges: boolean) { this.cut.mergingEdges = mergingEdges; this.split.mergingEdges = mergingEdges; }
    set constructionPlane(constructionPlane: ConstructionPlane | PlaneSnap | undefined) { this.cut.constructionPlane = constructionPlane; this.split.constructionPlane = constructionPlane; }

    async calculate() {
        const { faces, cut, split } = this;
        if (faces.length === 0) return cut.calculate();
        else return [await split.calculate()];
    }

    calculatePhantoms(): Promise<PhantomInfo[]> {
        const { faces, cut, split } = this;
        if (faces.length === 0) return cut.calculatePhantoms();
        else return split.calculatePhantoms();
    }

    get originalItem() {
        const { faces, cut, split } = this;
        if (faces.length === 0) return cut.originalItem;
        else return split.originalItem;
    }
}

export class MultiCutFactory extends GeometryFactory implements CutParams {
    mergingFaces = true;
    mergingEdges = true;
    constructionPlane?: ConstructionPlane | undefined;

    private _solids!: visual.Solid[];
    protected models!: gk.Solid[];
    get solids(): visual.Solid[] { return this._solids }
    set solids(solids: Iterable<visual.Solid>) {
        const array = [...solids];
        this.models = array.map(solid => this.db.lookup(solid));
        this._solids = array;
    }

    private _surfaces: CutPlaneSpec[] = [];
    set surfaces(faces: visual.Face[]) {
        const result: CutPlaneSpec[] = [];
        for (const face of faces) {
            const parentHandle = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
            if (parentHandle instanceof HandleRef) {
                const kernel = getKernel();
                const faceId = face.faceId ?? face.index;
                const infoRes = kernel.queries.getFaceInfo(parentHandle.raw, faceId);
                if (infoRes.ok && infoRes.value.isPlanar && infoRes.value.planeOrigin && infoRes.value.planeNormal) {
                    result.push({
                        tag: 'smlib-plane',
                        origin: v3(...infoRes.value.planeOrigin),
                        normal: v3Norm(v3(...infoRes.value.planeNormal)),
                    });
                }
            }
        }
        this._surfaces = result;
        this._faces = faces;
    }

    private _faces: visual.Face[] = [];
    get faces() { return this._faces }

    private contours_placements: CutCurveSpec[] = [];
    private _curves: visual.SpaceInstance<visual.Curve3D>[] = [];
    get curves() { return this._curves }
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        this._curves = curves;
        const result: CutCurveSpec[] = [];
        for (const inst of curves) {
            const handle = this.db.lookupHandle?.(inst) ?? (this.db.lookup(inst) as unknown);
            if (handle instanceof HandleRef) {
                result.push({ tag: 'smlib-curve', curveRef: handle });
            }
        }
        this.contours_placements = result;
    }

    private _axes: ('X' | 'Y' | 'Z')[] = [];
    set axes(axes: ('X' | 'Y' | 'Z')[]) {
        this._axes = axes;
    }

    async calculate() {
        const { _surfaces: surfaces, contours_placements: curves, models: solids, _axes: axes } = this;
        if (solids.length === 0) return [];

        const cutters = [...surfaces, ...curves, ...axes];
        const initialSet = new Set<unknown>(solids);
        let parts: gk.Solid[] = solids;
        for (const cutter of cutters) {
            const nextParts: gk.Solid[] = [];
            for (const part of parts) {
                const cut = new CutFactory(this.db, this.materials, this.signals);
                cut.constructionPlane = this.constructionPlane;
                cut.solid = part;
                cut.cutter = cutter;
                try {
                    const cutResult = await cut.calculate();
                    nextParts.push(...cutResult);
                    if (!initialSet.has(part) && (part as unknown) instanceof HandleRef) {
                        (part as unknown as HandleRef).release();
                    }
                } catch {
                    nextParts.push(part);
                }
            }
            parts = nextParts;
        }
        return parts;
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        return [];
    }

    protected get originalItem() {
        return this.solids;
    }
}

export function bestPlacementForCut(bbox: Box3Like, limit1: Vec3Like, limit2: Vec3Like): SimplePlacement3D | undefined {
    const x = makePlaneFromCoplanarPoints(limit1, limit2, v3Add(limit2, V3_X));
    if (wouldCut(bbox, x)) return x_placement_simple;
    const y = makePlaneFromCoplanarPoints(limit1, limit2, v3Add(limit2, V3_Y));
    if (wouldCut(bbox, y)) return y_placement_simple;
    const z = makePlaneFromCoplanarPoints(limit1, limit2, v3Add(limit2, V3_Z));
    if (wouldCut(bbox, z)) return z_placement_simple;
    return undefined;
}

export function wouldCut(bbox: Box3Like, plane: PlaneLike): boolean {
    return v3Manhattan(plane.normal) > 0 && planeIntersectsBox(plane, bbox);
}
