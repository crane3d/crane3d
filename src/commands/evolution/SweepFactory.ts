import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef, type RawHandle, type Vec3Like } from '../../kernel/index';
import { v3, v3Norm } from '../../kernel/math';
import { GeometryFactory } from '../../command/GeometryFactory';
import * as visual from '../../visual_model/VisualModel';

export interface SweptParams {
    thickness: number;
    thickness1: number;
    thickness2: number;
}

export abstract class SweepFactory extends GeometryFactory implements SweptParams {
    thickness1 = 0;
    thickness2 = 0;
    set thickness(thickness: number) {
        this.thickness1 = this.thickness2 = Math.max(0, thickness);
    }

    protected surface!: gk.Surface;
    protected contours2d: gk.Contour[] = [];
    protected curves3d: gk.Curve3D[] = [];
    protected _center: Vec3Like = v3();
    protected kernelProfileHandle?: HandleRef;
    protected kernelFaceId?: number;
    protected _faceNormal?: Vec3Like;

    protected _placement!: gk.Placement3D;
    get placement() { return this._placement; }

    private computeCenterFromHandles(handles: RawHandle[]) {
        if (handles.length === 0) return;
        const bboxRes = getKernel().queries.getCombinedBoundingBox(handles);
        if (bboxRes.ok) {
            const [cx, cy, cz] = bboxRes.value.center;
            this._center = v3(cx, cy, cz);
        }
    }

    private _curves!: visual.SpaceInstance<visual.Curve3D>[];
    get curves() { return this._curves; }
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        if (curves.length === 0) return;
        this._curves = curves;
        const rawHandles: RawHandle[] = [];
        for (const curve of curves) {
            const h = this.db.lookupHandle?.(curve) ?? (this.db.lookup(curve) as unknown as HandleRef | undefined);
            if (h instanceof HandleRef) {
                if (this.kernelProfileHandle === undefined) {
                    this.kernelProfileHandle = h;
                    this.kernelFaceId = undefined;
                }
                rawHandles.push(h.raw);
            }
        }
        this.computeCenterFromHandles(rawHandles);
    }

    set region(region: visual.PlaneInstance<visual.Region>) {
        this.regions = [region];
    }

    private _regions!: visual.PlaneInstance<visual.Region>[];
    get regions() { return this._regions; }
    set regions(regions: visual.PlaneInstance<visual.Region>[]) {
        if (regions.length === 0) return;
        this._regions = regions;
        const rawHandles: RawHandle[] = [];
        for (const region of regions) {
            const h = this.db.lookupHandle?.(region) ?? (this.db.lookup(region) as unknown as HandleRef | undefined);
            if (h instanceof HandleRef) {
                if (this.kernelProfileHandle === undefined) {
                    this.kernelProfileHandle = h;
                    this.kernelFaceId = undefined;
                }
                rawHandles.push(h.raw);
            }
        }
        this.computeCenterFromHandles(rawHandles);
    }

    private _face!: visual.Face;
    get face() { return this._face; }
    set face(face: visual.Face) {
        this._face = face;
        const solidRef = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown as HandleRef | undefined);
        if (solidRef instanceof HandleRef) {
            this.kernelProfileHandle = solidRef;
            this.kernelFaceId = face.faceId ?? face.index;
            const infoRes = getKernel().queries.getFaceInfo(solidRef.raw, this.kernelFaceId);
            if (infoRes.ok) {
                const c = infoRes.value.centroid;
                const n = infoRes.value.normalAtCentroid;
                this._center = v3(c[0], c[1], c[2]);
                this._faceNormal = v3Norm(v3(n[0], n[1], n[2]));
            } else {
                const bbox = face.boundingBox;
                if (bbox) {
                    this._center = v3(
                        (bbox.min.x + bbox.max.x) * 0.5,
                        (bbox.min.y + bbox.max.y) * 0.5,
                        (bbox.min.z + bbox.max.z) * 0.5
                    );
                } else {
                    this._center = v3();
                }
                this._faceNormal = v3(0, 0, 1);
            }
        }
    }

    get center(): Vec3Like { return this._center; }
}
