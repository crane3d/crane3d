import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type RawHandle, type Vec3, type Vec3Like } from '../../kernel/index';
import { v3, v3Cross, v3LenSq, v3Norm } from '../../kernel/math';
import { GeometryFactory, ValidationError, KernelOperationError } from '../../command/GeometryFactory';
import { ConstructionPlane, ConstructionPlaneSnap } from "../../editor/snaps/ConstructionPlaneSnap";
import * as visual from '../../visual_model/VisualModel';

export interface OffsetCurveParams {
    distance: number;
}

export default class OffsetCurveFactory extends GeometryFactory {
    private readonly offsetFace = new OffsetFaceFactory(this.db, this.materials, this.signals);
    private readonly offsetCurve = new OffsetSpaceCurveFactory(this.db, this.materials, this.signals);

    set constructionPlane(constructionPlane: ConstructionPlane | undefined) {
        if (constructionPlane === undefined) return;
        this.offsetCurve.constructionPlane = constructionPlane;
    }

    set distance(d: number) {
        this.offsetFace.distance = d;
        this.offsetCurve.distance = d;
    }

    set face(f: visual.Face) { this.offsetFace.face = f }
    set curve(c: visual.SpaceInstance<visual.Curve3D>) { this.offsetCurve.curve = c }
    set edges(edges: visual.CurveEdge[]) { this.offsetCurve.edges = edges }

    get center(): Vec3Like {
        const { offsetCurve, offsetFace } = this;
        if (offsetCurve.hasCurve) return offsetCurve.center;
        if (offsetFace.hasCurve) return offsetFace.center;
        throw new ValidationError("no face or curve");
    }

    get normal(): Vec3Like {
        const { offsetCurve, offsetFace } = this;
        if (offsetCurve.hasCurve) return offsetCurve.normal;
        if (offsetFace.hasCurve) return offsetFace.normal;
        throw new ValidationError("no face or curve");
    }

    async calculate() {
        const { offsetCurve, offsetFace } = this;
        if (offsetCurve.hasCurve) return offsetCurve.calculate();
        if (offsetFace.hasCurve) return offsetFace.calculate();
        throw new ValidationError("no face or curve");
    }
}

export class OffsetFaceFactory extends GeometryFactory {
    distance = 0;

    _center: Vec3Like = v3();
    get center(): Vec3Like { return this._center }

    _normal: Vec3Like = v3(0, 0, 1);
    get normal(): Vec3Like { return this._normal }

    get hasCurve() { return this.solidHandle !== undefined }

    private solidHandle?: HandleRef;
    private faceId = 0;
    private boundaryEdges: visual.CurveEdge[] = [];

    set face(face: visual.Face) {
        const solidRef = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
        if (!(solidRef instanceof HandleRef)) {
            throw new ValidationError("SMLib solid handle required for OffsetFaceFactory");
        }
        this.solidHandle = solidRef;
        this.faceId = face.faceId ?? face.index;
        const infoRes = getKernel().queries.getFaceInfo(solidRef.raw, this.faceId);
        if (infoRes.ok) {
            this._center = v3(...infoRes.value.centroid);
            this._normal = v3Norm(v3(...infoRes.value.normalAtCentroid));
        } else {
            const bbox = face.boundingBox;
            this._center = bbox
                ? v3((bbox.min.x + bbox.max.x) * 0.5, (bbox.min.y + bbox.max.y) * 0.5, (bbox.min.z + bbox.max.z) * 0.5)
                : v3();
            this._normal = v3(0, 0, 1);
        }
        const solid = face.parentItem;
        const edges: visual.CurveEdge[] = [];
        for (const edge of solid.edges) {
            const edgeInfo = getKernel().queries.getEdgeInfo(solidRef.raw, edge.edgeId ?? edge.index);
            if (edgeInfo.ok && edgeInfo.value.adjacentFaceIds.includes(this.faceId)) {
                edges.push(edge);
            }
        }
        this.boundaryEdges = edges;
    }

    async calculate() {
        if (!this.solidHandle) throw new ValidationError("No face set");
        const kernel = getKernel();
        const solidRaw = this.solidHandle.raw;
        const dist = this.distance;
        const normal = v3Norm(this._normal);
        const edgeIds = this.boundaryEdges.map(e => e.edgeId ?? e.index);

        const ref = await getKernelQueue().enqueue(() => {
            const curveHandles: RawHandle[] = [];
            try {
                for (const eid of edgeIds) {
                    const edgeCurve = kernel.curves.extractEdgeCurve({ handle: solidRaw, edgeId: eid });
                    if (edgeCurve.ok) curveHandles.push(edgeCurve.value);
                }
                if (curveHandles.length === 0) {
                    throw new ValidationError("Face has no extractable boundary edges");
                }
                let joinedHandle: RawHandle = curveHandles[0];
                if (curveHandles.length > 1) {
                    const joinRes = kernel.curves.joinCurves({ handles: curveHandles, tolerance: 1e-3 });
                    if (joinRes.ok) {
                        joinedHandle = joinRes.value;
                    }
                }
                const offsetRes = kernel.curves.offsetCurve({
                    handle: joinedHandle,
                    distance: -dist,
                    planeNormal: [normal.x, normal.y, normal.z] as Vec3,
                });
                if (joinedHandle !== curveHandles[0]) kernel.lifecycle.disposeHandle(joinedHandle);
                for (const h of curveHandles) kernel.lifecycle.disposeHandle(h);
                if (!offsetRes.ok) throw new KernelOperationError(offsetRes.error.message, offsetRes.error.code);
                return new HandleRef(offsetRes.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            } catch (err) {
                for (const h of curveHandles) kernel.lifecycle.disposeHandle(h);
                throw err;
            }
        });
        return ref as unknown as gk.SpaceInstance;
    }
}

export class OffsetSpaceCurveFactory extends GeometryFactory {
    constructionPlane: ConstructionPlane = new ConstructionPlaneSnap();
    distance = 0;

    private _center: Vec3Like = v3();
    get center(): Vec3Like { return this._center }

    private _normal: Vec3Like = v3(0, 0, 1);
    get normal(): Vec3Like { return this._normal }

    get hasCurve() { return this.curveHandle !== undefined }

    private curveHandle?: HandleRef;
    private ownedHandle = false;
    private _curve!: visual.SpaceInstance<visual.Curve3D>;
    get curve() { return this._curve }
    set curve(curve: visual.SpaceInstance<visual.Curve3D>) {
        this._curve = curve;
        const handle = this.db.lookupHandle?.(curve) ?? (this.db.lookup(curve) as unknown);
        if (!(handle instanceof HandleRef)) {
            throw new ValidationError("SMLib curve handle required for OffsetSpaceCurveFactory");
        }
        this.curveHandle = handle;
        this.ownedHandle = false;
        const { center, normal } = this.getCenterAndNormal(handle);
        this._center = center;
        this._normal = normal;
    }

    private getCenterAndNormal(handle: HandleRef): { center: Vec3Like; normal: Vec3Like } {
        const kernel = getKernel();
        const evMid = kernel.curves.evaluateCurve({ handle: handle.raw, t: 0.5 });
        const planeN = v3Norm(this.constructionPlane.n);
        if (evMid.ok) {
            const center = v3(...evMid.value.point);
            const tangent = v3Norm(v3(...evMid.value.tangent));
            const cross = v3Cross(tangent, planeN);
            const normal = v3LenSq(cross) > 1e-8 ? v3Norm(cross) : planeN;
            return { center, normal };
        }
        return { center: v3(), normal: planeN };
    }

    set edges(edges: visual.CurveEdge[]) {
        if (edges.length === 0) return;
        const solidRef = this.db.lookupHandle?.(edges[0].parentItem) ?? (this.db.lookup(edges[0].parentItem) as unknown);
        if (!(solidRef instanceof HandleRef)) {
            throw new ValidationError("SMLib solid handle required for edge offset");
        }
        const kernel = getKernel();
        const curveHandles: RawHandle[] = [];
        for (const edge of edges) {
            const edgeCurve = kernel.curves.extractEdgeCurve({
                handle: solidRef.raw,
                edgeId: edge.edgeId ?? edge.index,
            });
            if (edgeCurve.ok) curveHandles.push(edgeCurve.value);
        }
        if (curveHandles.length === 0) throw new ValidationError("No valid edges");
        let finalHandle = curveHandles[0];
        if (curveHandles.length > 1) {
            const jr = kernel.curves.joinCurves({ handles: curveHandles, tolerance: 1e-3 });
            for (const h of curveHandles) kernel.lifecycle.disposeHandle(h);
            if (!jr.ok) throw new KernelOperationError(jr.error.message, jr.error.code);
            finalHandle = jr.value;
        }
        this.curveHandle = new HandleRef(finalHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
        this.ownedHandle = true;
        const { center, normal } = this.getCenterAndNormal(this.curveHandle);
        this._center = center;
        this._normal = normal;
    }

    async calculate() {
        if (!this.curveHandle) throw new ValidationError("No curve set");
        const kernel = getKernel();
        const handleRaw = this.curveHandle.raw;
        const dist = this.distance;
        const planeN = v3Norm(this.constructionPlane.n);

        const ref = await getKernelQueue().enqueue(() => {
            if (Math.abs(dist) < 1e-9) {
                const cloned = kernel.lifecycle.cloneHandle(handleRaw);
                if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
                return new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            }
            const res = kernel.curves.offsetCurve({
                handle: handleRaw,
                distance: dist,
                planeNormal: [planeN.x, planeN.y, planeN.z] as Vec3,
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return ref as unknown as gk.SpaceInstance;
    }
}
