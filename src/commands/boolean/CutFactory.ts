import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import type { IKernel } from '../../kernel/interfaces';
import type { Mat4, RawHandle, Vec3 } from '../../kernel/types';
import { GeometryFactory, PhantomInfo, ValidationError } from '../../command/GeometryFactory';
import { ConstructionPlane } from "../../editor/snaps/ConstructionPlaneSnap";
import { PlaneSnap } from "../../editor/snaps/PlaneSnap";
import { X, Y, Z } from "../../util/Constants";
import { composeMainName, ContourAndPlacement, curve3d2curve2d, deunit, point2point, vec2vec } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';
import { ExtrudeSurfaceFactory } from "../extrude/ExtrudeSurfaceFactory";

export interface CutParams {
    mergingFaces: boolean;
    mergingEdges: boolean;
    constructionPlane?: ConstructionPlane;
    axes: ('X' | 'Y' | 'Z')[];
}

export interface CutPlaneSpec {
    tag: 'smlib-plane';
    origin: THREE.Vector3;
    normal: THREE.Vector3;
}

export interface CutCurveSpec {
    tag: 'smlib-curve';
    curveRef: HandleRef;
}

type CutMode =
    | { tag: 'contour', contour: gk.Contour, placement: gk.Placement3D, info?: { Z: THREE.Vector3 } }
    | { tag: 'surface', surface: gk.Surface }
    | { tag: 'axis', axisName: AxisName, contour?: gk.Contour, placement?: gk.Placement3D, info?: { Z: THREE.Vector3 } }
    | CutPlaneSpec
    | CutCurveSpec;

type AxisName = 'X' | 'Y' | 'Z';

export interface SimplePlacement3D {
    readonly origin: THREE.Vector3;
    readonly axisZ: THREE.Vector3;
    GetAxisZ(): { x: number; y: number; z: number };
}

function makeSimplePlacement(axisZ: THREE.Vector3): SimplePlacement3D {
    const n = axisZ.clone().normalize();
    return {
        origin: new THREE.Vector3(0, 0, 0),
        axisZ: n,
        GetAxisZ: () => ({ x: n.x, y: n.y, z: n.z }),
    };
}

const x_placement_simple = makeSimplePlacement(X);
const y_placement_simple = makeSimplePlacement(Y);
const z_placement_simple = makeSimplePlacement(Z);

function createHalfSpaceBox(
    kernel: IKernel,
    planeOrigin: THREE.Vector3,
    outwardNormal: THREE.Vector3,
    boxSize: number
): RawHandle {
    const n = outwardNormal.clone().normalize();
    const refUp = Math.abs(n.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    const basisX = new THREE.Vector3().crossVectors(refUp, n).normalize();
    const basisY = new THREE.Vector3().crossVectors(n, basisX).normalize();
    const center = planeOrigin.clone().addScaledVector(n, -boxSize / 2);

    const mat = new THREE.Matrix4().makeBasis(basisX, basisY, n);
    mat.setPosition(center);

    const boxRes = kernel.primitives.createBox({
        center: [0, 0, 0],
        size: [boxSize, boxSize, boxSize],
    });
    if (!boxRes.ok) throw new Error(boxRes.error.message);
    const rawBox = boxRes.value;
    try {
        const trRes = kernel.lifecycle.transformHandle(rawBox, mat.elements as unknown as Mat4);
        if (!trRes.ok) throw new Error(trRes.error.message);
        return trRes.value;
    } finally {
        kernel.lifecycle.disposeHandle(rawBox);
    }
}

function cutSolidByPlaneSmlib(
    kernel: IKernel,
    solidRaw: RawHandle,
    planeOrigin: THREE.Vector3,
    planeNormal: THREE.Vector3
): HandleRef[] {
    const normal = planeNormal.clone().normalize();
    const bboxRes = kernel.queries.getBoundingBox(solidRaw);
    if (!bboxRes.ok) throw new Error(bboxRes.error.message);
    const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
    const box3 = new THREE.Box3(
        new THREE.Vector3(minX, minY, minZ),
        new THREE.Vector3(maxX, maxY, maxZ)
    );
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, planeOrigin);
    if (!wouldCut(box3, plane)) {
        const cloned = kernel.lifecycle.cloneHandle(solidRaw);
        if (!cloned.ok) throw new Error(cloned.error.message);
        return [new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); })];
    }

    const diag = Math.max(box3.getSize(new THREE.Vector3()).length(), 1.0);
    const boxSize = diag * 8;

    const results: HandleRef[] = [];
    for (const sign of [1, -1]) {
        const halfNormal = normal.clone().multiplyScalar(sign);
        let halfBox: RawHandle | undefined;
        try {
            halfBox = createHalfSpaceBox(kernel, planeOrigin, halfNormal, boxSize);
            const inter = kernel.solids.booleanIntersect({ target: solidRaw, tools: [halfBox] });
            if (inter.ok) {
                const mp = kernel.queries.computeMassProperties(inter.value.handle);
                if (mp.ok && mp.value.volume > 1e-9 && mp.value.faceCount > 0) {
                    results.push(new HandleRef(inter.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); }));
                } else {
                    kernel.lifecycle.disposeHandle(inter.value.handle);
                }
            }
        } finally {
            if (halfBox) kernel.lifecycle.disposeHandle(halfBox);
        }
    }

    if (results.length === 0) {
        const cloned = kernel.lifecycle.cloneHandle(solidRaw);
        if (!cloned.ok) throw new Error(cloned.error.message);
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
    const sampleRes = kernel.curves.sampleCurve({ handle: curveRaw, chordTolerance: 0.01 });
    if (!sampleRes.ok) throw new Error(sampleRes.error.message);
    const rawPts = sampleRes.value.positions;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i + 2 < rawPts.length; i += 3) {
        pts.push(new THREE.Vector3(rawPts[i], rawPts[i + 1], rawPts[i + 2]));
    }
    if (pts.length < 2) {
        throw new ValidationError("Cutting curve has insufficient points");
    }

    const p0 = pts[0];
    const pLast = pts[pts.length - 1];
    const chord = pLast.clone().sub(p0);
    const chordLen = chord.length();
    if (chordLen < 1e-7) {
        throw new ValidationError("Cutting curve is degenerate");
    }
    const chordDir = chord.clone().divideScalar(chordLen);

    // Determine whether the curve is straight
    let maxDev = 0;
    let maxDevPt = pts[Math.floor(pts.length / 2)];
    for (const pt of pts) {
        const v = pt.clone().sub(p0);
        const proj = v.dot(chordDir);
        const perp = v.addScaledVector(chordDir, -proj);
        const d = perp.length();
        if (d > maxDev) {
            maxDev = d;
            maxDevPt = pt;
        }
    }

    const bboxRes = kernel.queries.getBoundingBox(solidRaw);
    if (!bboxRes.ok) throw new Error(bboxRes.error.message);
    const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
    const box3 = new THREE.Box3(
        new THREE.Vector3(minX, minY, minZ),
        new THREE.Vector3(maxX, maxY, maxZ)
    );

    if (maxDev < 1e-4) {
        // Straight line cut
        let extDir = constructionPlane?.n?.clone().normalize() ?? new THREE.Vector3(0, 0, 1);
        let plane = new THREE.Plane().setFromCoplanarPoints(p0, pLast, p0.clone().add(extDir));
        if (!wouldCut(box3, plane)) {
            const hint = bestPlacementForCut(box3, p0, pLast);
            if (hint) {
                extDir = hint.axisZ.clone().normalize();
                plane = new THREE.Plane().setFromCoplanarPoints(p0, pLast, p0.clone().add(extDir));
            }
        }
        return cutSolidByPlaneSmlib(kernel, solidRaw, p0, plane.normal);
    }

    // Curved cut: determine curve plane normal from (maxDevPt - p0) x chordDir
    const vMid = maxDevPt.clone().sub(p0);
    const extDir = new THREE.Vector3().crossVectors(vMid, chordDir);
    if (extDir.lengthSq() < 1e-12) {
        extDir.copy(constructionPlane?.n ?? new THREE.Vector3(0, 0, 1));
    }
    extDir.normalize();

    const perpDir = new THREE.Vector3().crossVectors(extDir, chordDir).normalize();
    const diag = Math.max(box3.getSize(new THREE.Vector3()).length(), chordLen, 1.0);
    const R = diag * 6;

    const q1 = pLast.clone().addScaledVector(chordDir, R);
    const q2 = q1.clone().addScaledVector(perpDir, R);
    const q3 = p0.clone().addScaledVector(chordDir, -R).addScaledVector(perpDir, R);
    const q4 = p0.clone().addScaledVector(chordDir, -R);

    const toVec3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
    const tempHandles: RawHandle[] = [];
    try {
        const segPairs: [THREE.Vector3, THREE.Vector3][] = [
            [pLast, q1],
            [q1, q2],
            [q2, q3],
            [q3, q4],
            [q4, p0],
        ];
        const loopCurves: RawHandle[] = [curveRaw];
        for (const [a, b] of segPairs) {
            const lr = kernel.curves.createLine({ start: toVec3(a), end: toVec3(b) });
            if (!lr.ok) throw new Error(lr.error.message);
            tempHandles.push(lr.value);
            loopCurves.push(lr.value);
        }

        const joinRes = kernel.curves.joinCurves({ handles: loopCurves, tolerance: 1e-3 });
        if (!joinRes.ok) throw new Error(joinRes.error.message);
        const closedLoop = joinRes.value;
        tempHandles.push(closedLoop);

        // Compute extrusion range along extDir covering the entire solid bbox
        const corners = [
            new THREE.Vector3(minX, minY, minZ),
            new THREE.Vector3(maxX, minY, minZ),
            new THREE.Vector3(minX, maxY, minZ),
            new THREE.Vector3(maxX, maxY, minZ),
            new THREE.Vector3(minX, minY, maxZ),
            new THREE.Vector3(maxX, minY, maxZ),
            new THREE.Vector3(minX, maxY, maxZ),
            new THREE.Vector3(maxX, maxY, maxZ),
        ];
        let minProj = Infinity;
        let maxProj = -Infinity;
        for (const c of corners) {
            const d = c.clone().sub(p0).dot(extDir);
            if (d < minProj) minProj = d;
            if (d > maxProj) maxProj = d;
        }
        const pad = diag * 2;
        const startOffset = minProj - pad;
        const totalHeight = (maxProj - minProj) + 2 * pad;

        // Shift closed loop to startOffset along extDir, then extrude by totalHeight
        const shiftMat = new THREE.Matrix4().makeTranslation(
            extDir.x * startOffset,
            extDir.y * startOffset,
            extDir.z * startOffset
        );
        const shiftedRes = kernel.lifecycle.transformHandle(closedLoop, shiftMat.elements as unknown as Mat4);
        if (!shiftedRes.ok) throw new Error(shiftedRes.error.message);
        const shiftedLoop = shiftedRes.value;
        tempHandles.push(shiftedLoop);

        const extRes = kernel.solids.extrude({
            profileHandle: shiftedLoop,
            direction: toVec3(extDir),
            distance: totalHeight,
            capEnds: true,
        });
        if (!extRes.ok) throw new Error(extRes.error.message);
        const halfSolid = extRes.value.handle;
        tempHandles.push(halfSolid);

        const results: HandleRef[] = [];
        const interRes = kernel.solids.booleanIntersect({ target: solidRaw, tools: [halfSolid] });
        if (interRes.ok) {
            const mp = kernel.queries.computeMassProperties(interRes.value.handle);
            if (mp.ok && mp.value.volume > 1e-9 && mp.value.faceCount > 0) {
                results.push(new HandleRef(interRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); }));
            } else {
                kernel.lifecycle.disposeHandle(interRes.value.handle);
            }
        }
        const subRes = kernel.solids.booleanSubtract({ target: solidRaw, tools: [halfSolid] });
        if (subRes.ok) {
            const mp = kernel.queries.computeMassProperties(subRes.value.handle);
            if (mp.ok && mp.value.volume > 1e-9 && mp.value.faceCount > 0) {
                results.push(new HandleRef(subRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); }));
            } else {
                kernel.lifecycle.disposeHandle(subRes.value.handle);
            }
        }
        if (results.length === 0) {
            const cloned = kernel.lifecycle.cloneHandle(solidRaw);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return [new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); })];
        }
        return results;
    } finally {
        for (const h of tempHandles) {
            kernel.lifecycle.disposeHandle(h);
        }
    }
}

abstract class AbstractCutFactory extends GeometryFactory {
    constructionPlane?: ConstructionPlane | PlaneSnap;
    mergingFaces = true;
    mergingEdges = true;
    protected mode!: CutMode;

    private fantom = new ExtrudeSurfaceFactory(this.db, this.materials, this.signals);
    protected abstract get names(): gk.SNameMaker;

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

    set cutter(cutter: gk.Surface | string | ContourAndPlacement | CutPlaneSpec | CutCurveSpec) {
        if (typeof cutter === "string") {
            this.axis = cutter as AxisName;
        } else if (cutter && typeof cutter === "object" && "tag" in cutter && (cutter.tag === 'smlib-plane' || cutter.tag === 'smlib-curve')) {
            this.mode = cutter as CutPlaneSpec | CutCurveSpec;
        } else if (cutter instanceof gk.Surface) {
            this.surface = cutter;
        } else {
            this.curve = cutter as ContourAndPlacement;
        }
    }

    set curve(inst: visual.SpaceInstance<visual.Curve3D> | ContourAndPlacement) {
        if (inst instanceof visual.SpaceInstance) {
            const handle = this.db.lookupHandle?.(inst) ?? (this.db.lookup(inst) as unknown);
            if (handle instanceof HandleRef) {
                this.mode = { tag: 'smlib-curve', curveRef: handle };
                return;
            }
            const instance = this.db.lookup(inst);
            const item = instance.GetSpaceItem()!;
            const curve3d = item.Cast<gk.Curve3D>(item.IsA());
            const planar = curve3d2curve2d(curve3d, this.constructionPlane?.placement ?? new gk.Placement3D());
            if (planar === undefined) throw new ValidationError("Curve cannot be converted to planar");
            this.mode = { tag: 'contour', contour: new gk.Contour([planar.curve], true), placement: planar.placement };
        } else {
            const planar = inst;
            this.mode = { tag: 'contour', contour: new gk.Contour([planar.curve], true), placement: planar.placement };
        }
    }

    set surface(surface: visual.Face | gk.Surface) {
        if (surface instanceof visual.Face) {
            const parentHandle = this.db.lookupHandle?.(surface.parentItem) ?? (this.db.lookup(surface.parentItem) as unknown);
            if (parentHandle instanceof HandleRef) {
                const kernel = getKernel();
                const faceId = surface.faceId ?? surface.index;
                const infoRes = kernel.queries.getFaceInfo(parentHandle.raw, faceId);
                if (!infoRes.ok || !infoRes.value.isPlanar || !infoRes.value.planeOrigin || !infoRes.value.planeNormal) {
                    throw new ValidationError("Cutting face must be planar");
                }
                this.mode = {
                    tag: 'smlib-plane',
                    origin: new THREE.Vector3(...infoRes.value.planeOrigin),
                    normal: new THREE.Vector3(...infoRes.value.planeNormal).normalize(),
                };
                return;
            }
            const model = this.db.lookupTopologyItem(surface);
            this.mode = { tag: 'surface', surface: model.GetSurface().GetSurface() };
        } else {
            this.mode = { tag: 'surface', surface };
        }
    }

    set axis(axis: AxisName) {
        this.mode = { tag: 'axis', axisName: axis };
    }

    protected computeInfo() {
        switch (this.mode.tag) {
            case 'contour': {
                let { placement, contour } = this.mode;

                if (contour.IsStraight()) {
                    const bbox = new gk.Cube();
                    this.model.AddYourGabaritTo(bbox);
                    const inout_min = bbox.pmin, inout_max = bbox.pmax;

                    const limit1 = contour.GetLimitPoint(1), limit2 = contour.GetLimitPoint(2);
                    const limit1_world = placement.GetPointFrom(limit1.x, limit1.y, 0);
                    const limit2_world = placement.GetPointFrom(limit2.x, limit2.y, 0);

                    const l1 = point2point(limit1_world);
                    const l2 = point2point(limit2_world);
                    const box3 = new THREE.Box3(point2point(inout_min), point2point(inout_max));
                    const z = vec2vec(this.mode.placement.GetAxisZ(), 1);
                    const plane = new THREE.Plane().setFromCoplanarPoints(l1, l2, l1.clone().add(z));
                    if (!wouldCut(box3, plane)) {
                        const hint = bestPlacementForCut(box3, l1, l2);
                        if (hint !== undefined) {
                            const curve3d = new gk.PlaneCurve(placement, contour, true);
                            const { curve, placement: newPlacement } = curve3d2curve2d(curve3d, hint as unknown as gk.Placement3D)!;
                            this.mode.contour = new gk.Contour([curve], true);
                            this.mode.placement = newPlacement;
                        }
                    }
                }
                placement = this.mode.placement;
                const Z = vec2vec(placement.GetAxisZ(), 1);
                const { dPlus, dMinus } = gk.Action.GetDistanceToCube(placement, this.model.GetShell()!);
                const d = Math.abs(dPlus) > Math.abs(dMinus) ? dPlus : dMinus;
                Z.multiplyScalar(deunit(d));
                this.mode.info = { Z };
                break;
            }
        }
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        if ((this.model as unknown) instanceof HandleRef) {
            return [];
        }
        const { mode, fantom } = this;
        const material = { surface: surface_red };

        switch (mode.tag) {
            case 'contour': {
                const { placement, contour } = mode;
                if (mode.info === undefined) this.computeInfo();
                const { Z } = mode.info!;

                fantom.model = new gk.PlaneCurve(placement, contour, true);
                fantom.direction = Z;
                const phantom = await fantom.calculate();
                return [{ phantom, material }];
            }
            case 'surface': {
                const phantom = new gk.SpaceInstance(mode.surface);
                return [{ phantom, material }];
            }
            default:
                return [];
        }
    }

    get originalItem() { return this.solid }
}

export class CutFactory extends AbstractCutFactory {
    private _names?: gk.SNameMaker;
    protected get names(): gk.SNameMaker {
        if (!this._names) this._names = new gk.SNameMaker(composeMainName(gk.CreatorType.CuttingSolid, this.db.version), gk.ESides.SideNone, 0);
        return this._names;
    }

    async calculate() {
        const { model: solid, mode } = this;
        if ((solid as unknown) instanceof HandleRef) {
            const solidRef = solid as unknown as HandleRef;
            const kernel = getKernel();
            const refs = await getKernelQueue().enqueue(() => {
                if (mode.tag === 'axis') {
                    const normal = mode.axisName === 'X' ? X : mode.axisName === 'Y' ? Y : Z;
                    return cutSolidByPlaneSmlib(kernel, solidRef.raw, new THREE.Vector3(0, 0, 0), normal);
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

        const { params } = this;
        const results = await gk.ActionSolid.SolidCutting_async(solid, gk.CopyMode.Copy, params);
        return [...results];
    }

    get params() {
        const { mode, names } = this;
        const flags = new gk.MergingFlags(true, true);
        const direction = new gk.Vector3D(0, 0, 0);

        switch (mode.tag) {
            case 'contour':
                if (mode.info === undefined) this.computeInfo();
                const result = new gk.ShellCuttingParams(mode.placement, mode.contour, false, direction, flags, true, names);
                result.AddSurfaceProlongType(gk.SurfaceProlongType.Contour);
                return result;
            case 'surface':
                const params = new gk.ShellCuttingParams(mode.surface, false, flags, true, names);
                params.AddSurfaceProlongType(gk.SurfaceProlongType.Extrusion);
                return params;
            default:
                throw new ValidationError("Legacy cut params unavailable for SMLib mode");
        }
    }
}

export class SplitFactory extends AbstractCutFactory {
    private _faces!: visual.Face[];
    private models: gk.Face[] = [];
    private faceTopologyIds: number[] = [];
    get faces() { return this._faces; }
    set faces(faces: visual.Face[]) {
        this._faces = faces;
        this.faceTopologyIds = faces.map(f => f.faceId ?? f.index);
        this.solid = faces[0].parentItem;
        if ((this.model as unknown) instanceof HandleRef) {
            this.models = [];
            return;
        }
        const models = [];
        for (const face of faces) {
            models.push(this.db.lookupTopologyItem(face));
        }
        this.models = models;
    }

    private _names?: gk.SNameMaker;
    protected get names(): gk.SNameMaker {
        if (!this._names) this._names = new gk.SNameMaker(composeMainName(gk.CreatorType.CuttingSolid, this.db.version), gk.ESides.SideNone, 0);
        return this._names;
    }

    async calculate() {
        const { mode, model: solid } = this;
        if ((solid as unknown) instanceof HandleRef) {
            const solidRef = solid as unknown as HandleRef;
            const kernel = getKernel();
            const resRef = await getKernelQueue().enqueue(() => {
                if (!kernel.solids.imprintBrep) {
                    throw new Error("imprintBrep is not available on current kernel");
                }
                const cloned = kernel.lifecycle.cloneHandle(solidRef.raw);
                if (!cloned.ok) throw new Error(cloned.error.message);
                let current: RawHandle = cloned.value;

                const toVec3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
                try {
                    const targetFaceIds = this.faceTopologyIds.length > 0 ? this.faceTopologyIds : [1];
                    for (const faceId of targetFaceIds) {
                        const infoRes = kernel.queries.getFaceInfo(current, faceId);
                        if (!infoRes.ok || !infoRes.value.isPlanar || !infoRes.value.planeOrigin || !infoRes.value.planeNormal) {
                            continue;
                        }
                        const faceOrigin = new THREE.Vector3(...infoRes.value.planeOrigin);
                        const faceNormal = new THREE.Vector3(...infoRes.value.planeNormal).normalize();

                        const tempHandles: RawHandle[] = [];
                        try {
                            let toolSheet: RawHandle | undefined;
                            if (mode.tag === 'smlib-curve') {
                                // Shift the cutting curve so its extrusion band only crosses the target face plane
                                const sampleRes = kernel.curves.sampleCurve({ handle: mode.curveRef.raw, chordTolerance: 0.05 });
                                if (!sampleRes.ok) throw new Error(sampleRes.error.message);
                                const pos = sampleRes.value.positions;
                                const pStart = new THREE.Vector3(pos[0], pos[1], pos[2]);
                                const distToFace = faceOrigin.clone().sub(pStart).dot(faceNormal);
                                const bandHalf = 0.05;
                                const shift = distToFace - bandHalf;
                                const shiftMat = new THREE.Matrix4().makeTranslation(
                                    faceNormal.x * shift,
                                    faceNormal.y * shift,
                                    faceNormal.z * shift
                                );
                                const shiftedRes = kernel.lifecycle.transformHandle(mode.curveRef.raw, shiftMat.elements as unknown as Mat4);
                                if (!shiftedRes.ok) throw new Error(shiftedRes.error.message);
                                tempHandles.push(shiftedRes.value);

                                const extRes = kernel.solids.extrude({
                                    profileHandle: shiftedRes.value,
                                    direction: toVec3(faceNormal),
                                    distance: bandHalf * 2,
                                    capEnds: false,
                                });
                                if (!extRes.ok) throw new Error(extRes.error.message);
                                toolSheet = extRes.value.handle;
                                tempHandles.push(toolSheet);
                            } else if (mode.tag === 'smlib-plane' || mode.tag === 'axis') {
                                const cutNormal = mode.tag === 'smlib-plane'
                                    ? mode.normal.clone().normalize()
                                    : (mode.axisName === 'X' ? X : mode.axisName === 'Y' ? Y : Z).clone();
                                const cutOrigin = mode.tag === 'smlib-plane' ? mode.origin : new THREE.Vector3(0, 0, 0);
                                const lineDir = new THREE.Vector3().crossVectors(faceNormal, cutNormal);
                                if (lineDir.lengthSq() < 1e-10) continue;
                                lineDir.normalize();

                                const c = faceNormal.dot(cutNormal);
                                const denom = 1 - c * c;
                                if (denom < 1e-8) continue;
                                const d1 = faceOrigin.dot(faceNormal);
                                const d2 = cutOrigin.dot(cutNormal);
                                const c1 = (d1 - c * d2) / denom;
                                const c2 = (d2 - c * d1) / denom;
                                const linePt = faceNormal.clone().multiplyScalar(c1).addScaledVector(cutNormal, c2);

                                const bboxRes = kernel.queries.getBoundingBox(current);
                                if (!bboxRes.ok) throw new Error(bboxRes.error.message);
                                const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
                                const diag = Math.max(
                                    new THREE.Vector3(maxX - minX, maxY - minY, maxZ - minZ).length(),
                                    1.0
                                );
                                const halfLen = diag * 4;
                                const bandHalf = 0.05;
                                const segStart = linePt.clone().addScaledVector(lineDir, -halfLen).addScaledVector(faceNormal, -bandHalf);
                                const segEnd = linePt.clone().addScaledVector(lineDir, halfLen).addScaledVector(faceNormal, -bandHalf);

                                const lr = kernel.curves.createLine({ start: toVec3(segStart), end: toVec3(segEnd) });
                                if (!lr.ok) throw new Error(lr.error.message);
                                tempHandles.push(lr.value);

                                const extRes = kernel.solids.extrude({
                                    profileHandle: lr.value,
                                    direction: toVec3(faceNormal),
                                    distance: bandHalf * 2,
                                    capEnds: false,
                                });
                                if (!extRes.ok) throw new Error(extRes.error.message);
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

        const { names, models: faces } = this;
        const flags = new gk.MergingFlags(true, true);

        switch (mode.tag) {
            case 'contour':
                return gk.ActionSolid.SplitSolid_async(solid, gk.CopyMode.Copy, mode.placement, gk.SenseValue.BOTH, [mode.contour], false, faces, flags, names);
            case 'surface':
                return gk.ActionSolid.SplitSolidBySpaceItem_async(solid, gk.CopyMode.Copy, [mode.surface], false, faces, flags, names);
            default:
                throw new ValidationError("Unsupported split mode");
        }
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

    private _surfaces: (gk.Surface | CutPlaneSpec)[] = [];
    set surfaces(faces: visual.Face[]) {
        const result: (gk.Surface | CutPlaneSpec)[] = [];
        for (const face of faces) {
            const parentHandle = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
            if (parentHandle instanceof HandleRef) {
                const kernel = getKernel();
                const faceId = face.faceId ?? face.index;
                const infoRes = kernel.queries.getFaceInfo(parentHandle.raw, faceId);
                if (infoRes.ok && infoRes.value.isPlanar && infoRes.value.planeOrigin && infoRes.value.planeNormal) {
                    result.push({
                        tag: 'smlib-plane',
                        origin: new THREE.Vector3(...infoRes.value.planeOrigin),
                        normal: new THREE.Vector3(...infoRes.value.planeNormal).normalize(),
                    });
                }
            } else {
                result.push(this.db.lookupTopologyItem(face).GetSurface().GetSurface());
            }
        }
        this._surfaces = result;
        this._faces = faces;
    }

    private _faces: visual.Face[] = [];
    get faces() { return this._faces }

    private contours_placements: (ContourAndPlacement | CutCurveSpec)[] = [];
    private _curves: visual.SpaceInstance<visual.Curve3D>[] = [];
    get curves() { return this._curves }
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        this._curves = curves;
        const result: (ContourAndPlacement | CutCurveSpec)[] = [];
        for (const inst of curves) {
            const handle = this.db.lookupHandle?.(inst) ?? (this.db.lookup(inst) as unknown);
            if (handle instanceof HandleRef) {
                result.push({ tag: 'smlib-curve', curveRef: handle });
                continue;
            }
            const instance = this.db.lookup(inst);
            const item = instance.GetSpaceItem()!;
            const curve3d = item.Cast<gk.Curve3D>(item.IsA());
            let planar = curve3d2curve2d(curve3d, this.constructionPlane?.placement);
            if (planar === undefined) planar = curve3d2curve2d(curve3d);
            if (planar === undefined) planar = curve3d2curve2d(curve3d, new gk.Placement3D());
            if (planar === undefined) throw new ValidationError("Curve cannot be converted to planar");
            result.push(planar);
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
                    // Release intermediate HandleRefs produced in earlier passes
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
        const { _surfaces: surfaces, contours_placements: curves, models: solids, _axes: axes } = this;
        if (solids.length === 0) return [];
        const cutters = [...surfaces, ...curves, ...axes];

        const first = solids[0];
        const promises = [];
        for (const cutter of cutters) {
            const cut = new CutFactory(this.db, this.materials, this.signals);
            cut.solid = first;
            cut.cutter = cutter;
            promises.push(cut.calculatePhantoms());
        }
        return (await Promise.all(promises)).flat();
    }

    protected get originalItem() {
        return this.solids;
    }
}

const mesh_red = new THREE.MeshBasicMaterial();
mesh_red.color.setHex(0xff0000);
mesh_red.opacity = 0.1;
mesh_red.transparent = true;
mesh_red.fog = false;
mesh_red.polygonOffset = true;
mesh_red.polygonOffsetFactor = 0.1;
mesh_red.polygonOffsetUnits = 1;

const surface_red = mesh_red.clone();
surface_red.side = THREE.DoubleSide;

export function bestPlacementForCut(bbox: THREE.Box3, limit1: THREE.Vector3, limit2: THREE.Vector3): SimplePlacement3D | undefined {
    const plane = new THREE.Plane();
    const x = plane.setFromCoplanarPoints(limit1, limit2, limit2.clone().add(X));
    if (wouldCut(bbox, x)) return x_placement_simple;
    const y = plane.setFromCoplanarPoints(limit1, limit2, limit2.clone().add(Y));
    if (wouldCut(bbox, y)) return y_placement_simple;
    const z = plane.setFromCoplanarPoints(limit1, limit2, limit2.clone().add(Z));
    if (wouldCut(bbox, z)) return z_placement_simple;
    return undefined;
}

export function wouldCut(bbox: THREE.Box3, plane: THREE.Plane): boolean {
    return plane.normal.manhattanLength() > 0 && plane.intersectsBox(bbox);
}
