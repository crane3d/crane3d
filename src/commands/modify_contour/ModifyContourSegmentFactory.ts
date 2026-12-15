import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3, type Vec3Like } from '../../kernel/index';
import { v3, v3Add, v3Clone, v3Cross, v3LenSq, v3Mid, v3Norm, v3Scale, v3Sub } from '../../kernel/math';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory, NoOpError, ValidationError } from '../../command/GeometryFactory';
import { buildCurveFromVertices, extractContourVertices, SegmentAngle } from "./ContourFilletFactory";

export interface ModifyContourSegmentParams {
    distance: number;
    segment: number;
}

export interface OffsetResult {
    before_extended: gk.Curve3D;
    active_new: gk.Curve3D | undefined;
    after_extended: gk.Curve3D;
    radius: number;
}

export interface OffsetPrecomputeRadiusInfo {
    radiusBefore: number;
    radiusAfter: number;
}

export class ModifyContourSegmentFactory extends GeometryFactory {
    distance = 0;

    private _segment = 0;
    get segment() { return this._segment; }
    set segment(segment: number) {
        this._segment = segment;
    }

    private _handle?: HandleRef;
    private _vertices: Vec3Like[] = [];
    private _isClosed = false;
    private _planeNormal: Vec3Like = v3(0, 0, 1);
    private _rawControlPointCount = 0;

    private _contour!: gk.Contour3D;
    get contour(): gk.Contour3D { return this._contour; }
    set contour(inst: gk.Contour3D | gk.SpaceInstance | visual.SpaceInstance<visual.Curve3D> | HandleRef) {
        if (inst instanceof visual.SpaceInstance) {
            this.originalItem = inst;
            this._handle = this.db.lookupHandle?.(inst);
        } else if (inst instanceof HandleRef) {
            this._handle = inst;
        } else {
            this._contour = inst as gk.Contour3D;
        }

        if (this._handle) {
            const kernel = getKernel();
            const cpRes = kernel.curves.getCurveControlPoints({ handle: this._handle.raw });
            this._rawControlPointCount = cpRes.ok ? cpRes.value.points.length : 0;

            const { vertices, isClosed } = extractContourVertices(this._handle);
            this._vertices = vertices;
            this._isClosed = isClosed;

            const infoRes = kernel.queries.getCurveCanonicalInfo({ handle: this._handle.raw });
            if (infoRes.ok && infoRes.value.planeNormal) {
                const pn = infoRes.value.planeNormal;
                this._planeNormal = v3Norm(v3(pn[0], pn[1], pn[2]));
            } else {
                this._planeNormal = this.computePlaneNormal(vertices);
            }
            this._segmentAngles = this.computeSegmentAngles();
        } else {
            this._rawControlPointCount = 0;
            this._segmentAngles = [];
        }
    }

    private computePlaneNormal(verts: Vec3Like[]): Vec3Like {
        if (verts.length < 3) return v3(0, 0, 1);
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < verts.length; i++) {
            const curr = verts[i];
            const next = verts[(i + 1) % verts.length];
            nx += (curr.y - next.y) * (curr.z + next.z);
            ny += (curr.z - next.z) * (curr.x + next.x);
            nz += (curr.x - next.x) * (curr.y + next.y);
        }
        const normal = v3(nx, ny, nz);
        return v3LenSq(normal) > 1e-8 ? v3Norm(normal) : v3(0, 0, 1);
    }

    private _segmentAngles: SegmentAngle[] = [];
    get segmentAngles() { return this._segmentAngles; }
    private computeSegmentAngles(): SegmentAngle[] {
        const result: SegmentAngle[] = [];
        const { _vertices: verts, _isClosed: isClosed, _planeNormal: planeNormal } = this;
        const segCount = isClosed ? verts.length : Math.max(0, verts.length - 1);

        for (let i = 0; i < segCount; i++) {
            const a = verts[i];
            const b = verts[(i + 1) % verts.length];
            const origin = v3Mid(a, b);
            const dir = v3Norm(v3Sub(b, a));
            const raw = v3Cross(planeNormal, dir);
            const normal = v3LenSq(raw) > 1e-8 ? v3Norm(raw) : v3(0, 1, 0);
            result.push({ origin, normal });
        }
        return result;
    }

    async calculate() {
        const { _vertices: verts, _isClosed: isClosed, _segment: segIdx, distance, _segmentAngles, _handle, _rawControlPointCount } = this;
        if (Math.abs(distance) < 1e-6) throw new NoOpError();
        if (verts.length < 2) throw new ValidationError('Contour has fewer than 2 vertices');

        const segCount = isClosed ? verts.length : verts.length - 1;
        if (segIdx < 0 || segIdx >= segCount) throw new ValidationError('Invalid segment index');

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            if (_handle) {
                const offRes = kernel.curves.offsetContourSegment({
                    handle: _handle.raw,
                    segmentIndex: segIdx,
                    distance,
                });
                if (offRes.ok) {
                    return new HandleRef(offRes.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
                }
            }

            const segAngle = _segmentAngles[segIdx];
            const offsetVec = v3Scale(segAngle ? segAngle.normal : v3(0, 1, 0), distance);
            const updated = verts.map(v => v3Clone(v));
            const i0 = segIdx;
            const i1 = (segIdx + 1) % verts.length;
            updated[i0] = v3Add(updated[i0], offsetVec);
            updated[i1] = v3Add(updated[i1], offsetVec);

            if (_handle && (_rawControlPointCount === updated.length || (isClosed && _rawControlPointCount === updated.length + 1))) {
                const pts: Vec3[] = updated.map(v => [v.x, v.y, v.z]);
                if (isClosed && _rawControlPointCount === updated.length + 1) {
                    pts.push([updated[0].x, updated[0].y, updated[0].z]);
                }
                const editRes = kernel.curves.editCurveControlPoints({
                    handle: _handle.raw,
                    points: pts,
                });
                if (editRes.ok) {
                    return new HandleRef(editRes.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
                }
            }
            return buildCurveFromVertices(updated, isClosed) as unknown as gk.SpaceInstance;
        });
    }

    private _original!: visual.SpaceInstance<visual.Curve3D>;
    set originalItem(original: visual.SpaceInstance<visual.Curve3D>) { this._original = original; }
    get originalItem() { return this._original; }
}

export class ContourRebuilder {
    constructor(readonly contour: gk.Contour3D) { }
    rebuild(): gk.Contour3D {
        return this.contour;
    }
}