import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef } from '../../kernel/index';
import { GeometryFactory } from '../../command/GeometryFactory';
import { composeMainName, normalizePlacement, point2point } from '../../util/Conversion';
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
    private _names?: gk.SNameMaker;
    protected get names(): gk.SNameMaker { return this._names ??= new gk.SNameMaker(composeMainName(gk.CreatorType.CurveRevolutionSolid, this.db.version), gk.ESides.SideNone, 0); }

    protected surface!: gk.Surface;
    protected contours2d: gk.Contour[] = [];
    protected curves3d: gk.Curve3D[] = [];
    protected _center!: THREE.Vector3;
    protected kernelProfileHandle?: HandleRef;
    protected kernelFaceId?: number;
    protected _faceNormal?: THREE.Vector3;

    protected _placement!: gk.Placement3D;
    get placement() { return this._placement; }

    private _curves!: visual.SpaceInstance<visual.Curve3D>[];
    get curves() { return this._curves; }
    set curves(curves: visual.SpaceInstance<visual.Curve3D>[]) {
        if (curves.length === 0)
            return;

        this._curves = curves;
        const firstHandle = this.db.lookupHandle?.(curves[0]);
        if (firstHandle !== undefined) {
            this.kernelProfileHandle = firstHandle;
            this.kernelFaceId = undefined;
            const bbox = new THREE.Box3();
            for (const curve of curves) bbox.expandByObject(curve);
            this._center = bbox.getCenter(new THREE.Vector3());
            return;
        }
        const contours2d: gk.Contour[] = [];
        const curves3d: gk.Curve3D[] = [];
        const placements = new Set<gk.Placement3D>();

        const bbox = new THREE.Box3();
        for (const curve of curves) {
            bbox.expandByObject(curve);
            const inst = this.db.lookup(curve);
            const item = inst.GetSpaceItem()!;

            if (item.IsA() === gk.SpaceType.ContourOnSurface || item.IsA() === gk.SpaceType.ContourOnPlane) {
                const model = item.Cast<gk.ContourOnSurface>(item.IsA());
                contours2d.push(model.GetContour());
            } else if (item.IsA() === gk.SpaceType.Contour3D) {
                const model = item.Cast<gk.Contour3D>(item.IsA());
                if (model.IsPlanar()) {
                    const { curve2d, placement } = model.GetPlaneCurve(false);
                    normalizePlacement(curve2d, placement, placements);
                    contours2d.push(new gk.Contour([curve2d], true));
                } else {
                    curves3d.push(model);
                }
            } else {
                const model = item.Cast<gk.Curve3D>(gk.SpaceType.Curve3D);
                if (model.IsPlanar()) {
                    const { curve2d, placement } = model.GetPlaneCurve(false);
                    normalizePlacement(curve2d, placement, placements);
                    contours2d.push(new gk.Contour([curve2d], true));
                } else {
                    curves3d.push(model);
                }
            }
        }
        this._center = bbox.getCenter(new THREE.Vector3());
        this.contours2d = contours2d;
        this.curves3d = curves3d;

        const inst = this.db.lookup(curves[0]);
        const item = inst.GetSpaceItem()!;

        let placement;
        if (item.IsA() === gk.SpaceType.ContourOnPlane) {
            const model = item.Cast<gk.ContourOnPlane>(item.IsA());
            this.surface = model.GetSurface();
            placement = model.GetPlacement();
        } else if (item.IsA() === gk.SpaceType.ContourOnSurface) {
            const model = item.Cast<gk.ContourOnSurface>(item.IsA());
            this.surface = model.GetSurface();
            placement = new gk.Placement3D();
        } else {
            const curve = item.Cast<gk.Curve3D>(gk.SpaceType.Curve3D);
            if (curve.IsPlanar()) {
                placement = curve.GetPlaneCurve(false).placement;
                this.surface = new gk.Plane(placement, 0);
            } else {
                placement = new gk.Placement3D();
            }
        }
        this._placement = placement;
    }

    set region(region: visual.PlaneInstance<visual.Region>) {
        this.regions = [region];
    }

    private _regions!: visual.PlaneInstance<visual.Region>[];
    get regions() { return this._regions; }
    set regions(regions: visual.PlaneInstance<visual.Region>[]) {
        if (regions.length === 0)
            return;

        this._regions = regions;
        const firstHandle = this.db.lookupHandle?.(regions[0]);
        if (firstHandle !== undefined) {
            this.kernelProfileHandle = firstHandle;
            this.kernelFaceId = undefined;
            const bbox = new THREE.Box3();
            for (const region of regions) bbox.expandByObject(region);
            this._center = bbox.getCenter(new THREE.Vector3());
            return;
        }
        const contours = [];
        const placements = new Set<gk.Placement3D>();
        for (const region of regions) {
            const inst = this.db.lookup(region);
            const item = inst.GetPlaneItem()!;
            const model = (item as gk.KernelCompatObject).Cast<gk.Region>(gk.PlaneType.Region);
            const placement = inst.GetPlacement();
            for (let i = 0, l = model.GetContoursCount(); i < l; i++) {
                const contour = model.GetContour(i)!;
                normalizePlacement(contour, placement, placements);
                contours.push(contour);
            }
        }
        if (placements.size > 1)
            throw new Error("All regions must be on same placement");
        this.contours2d = contours;
        this.surface = new gk.Plane([...placements][0], 0);

        const bbox = new THREE.Box3();
        for (const region of regions)
            bbox.setFromObject(region);
        this._center = bbox.getCenter(new THREE.Vector3());
    }

    private _face!: visual.Face;
    get face() { return this._face; }
    set face(face: visual.Face) {
        this._face = face;
        const solidRef = this.db.lookupHandle?.(face.parentItem);
        if (solidRef !== undefined) {
            this.kernelProfileHandle = solidRef;
            this.kernelFaceId = face.index;
            const infoRes = getKernel().queries.getFaceInfo(solidRef.raw, face.index);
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
            return;
        }
        const model = this.db.lookupTopologyItem(face);

        const { surface, contours } = model.GetSurfaceCurvesData();
        this.contours2d = contours;
        this.surface = surface;

        const fsurface = model.GetSurface();

        const u = fsurface.GetUMid(), v = fsurface.GetVMid();
        const p = fsurface.PointOn(new gk.CartPoint(u, v));
        this._center = point2point(p);
    }

    get center(): THREE.Vector3 { return this._center; }
}
