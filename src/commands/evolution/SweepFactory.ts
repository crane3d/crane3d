import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef } from '../../kernel/index';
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
    protected _center = new THREE.Vector3();
    protected kernelProfileHandle?: HandleRef;
    protected kernelFaceId?: number;
    protected _faceNormal?: THREE.Vector3;

    protected _placement!: gk.Placement3D;
    get placement() { return this._placement; }

    private _curves!: visual.SpaceInstance<visual.Curve3D>[];
    get curves() { return this._curves; }
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        if (curves.length === 0) return;
        this._curves = curves;
        const firstHandle = this.db.lookupHandle?.(curves[0]) ?? (this.db.lookup(curves[0]) as unknown as HandleRef | undefined);
        if (firstHandle instanceof HandleRef) {
            this.kernelProfileHandle = firstHandle;
            this.kernelFaceId = undefined;
        }
        const bbox = new THREE.Box3();
        for (const curve of curves) bbox.expandByObject(curve);
        this._center = bbox.getCenter(new THREE.Vector3());
    }

    set region(region: visual.PlaneInstance<visual.Region>) {
        this.regions = [region];
    }

    private _regions!: visual.PlaneInstance<visual.Region>[];
    get regions() { return this._regions; }
    set regions(regions: visual.PlaneInstance<visual.Region>[]) {
        if (regions.length === 0) return;
        this._regions = regions;
        const firstHandle = this.db.lookupHandle?.(regions[0]) ?? (this.db.lookup(regions[0]) as unknown as HandleRef | undefined);
        if (firstHandle instanceof HandleRef) {
            this.kernelProfileHandle = firstHandle;
            this.kernelFaceId = undefined;
        }
        const bbox = new THREE.Box3();
        for (const region of regions) bbox.expandByObject(region);
        this._center = bbox.getCenter(new THREE.Vector3());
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
                this._center = new THREE.Vector3(c[0], c[1], c[2]);
                this._faceNormal = new THREE.Vector3(n[0], n[1], n[2]).normalize();
            } else {
                const bbox = face.boundingBox ?? new THREE.Box3();
                this._center = bbox.getCenter(new THREE.Vector3());
                this._faceNormal = new THREE.Vector3(0, 0, 1);
            }
        }
    }

    get center(): THREE.Vector3 { return this._center; }
}
