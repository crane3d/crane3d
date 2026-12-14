import * as THREE from 'three';
import { getKernel } from '../../kernel';
import { DatabaseLike } from "../../editor/DatabaseLike";
import { PlaneDatabase } from "../../editor/PlaneDatabase";
import { ConstructionPlaneSnap, FaceConstructionPlaneSnap } from "../../editor/snaps/ConstructionPlaneSnap";
import { FaceSnap } from "../../editor/snaps/Snaps";
import { SnapManager } from "../../editor/snaps/SnapManager";
import { HasSelection } from '../../selection/SelectionDatabase';
import * as visual from '../../visual_model/VisualModel';
import { NavigationTarget } from './ViewportGeometryNavigator';
import { Orientation } from "./ViewportNavigator";

export class ConstructionPlaneGenerator {
    constructor(private readonly db: DatabaseLike, private readonly planes: PlaneDatabase, private readonly snaps: SnapManager) { }

    constructionPlaneForSelection(selection: HasSelection): NavigationTarget | undefined {
        if (selection.faces.size > 0) {
            if (selection.edges.size > 0) {
                return this.constructionPlaneForFaceAndEdge(selection.faces.first, selection.edges.first);
            } else {
                return this.constructionPlaneForFace(selection.faces.first);
            }
        } else if (selection.regions.size > 0) {
            return this.constructionPlaneForRegion(selection.regions.first);
        } else return;
    }

    constructionPlaneForRegion(to: visual.PlaneInstance<visual.Region>): NavigationTarget {
        const { db, planes } = this;
        const handle = db.lookupHandle?.(to);
        let normal = new THREE.Vector3(0, 0, 1);
        let target = new THREE.Vector3();
        if (handle) {
            const kernel = getKernel();
            const bboxRes = kernel.queries.getBoundingBox(handle.raw);
            if (bboxRes.ok) {
                const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
                const min = new THREE.Vector3(minX, minY, minZ);
                const max = new THREE.Vector3(maxX, maxY, maxZ);
                target = min.add(max).multiplyScalar(0.5);
            }
            const faceRes = kernel.queries.getFaceInfo(handle.raw, 0);
            if (faceRes.ok) {
                normal = new THREE.Vector3(...faceRes.value.normalAtCentroid).normalize();
            }
        }
        const cplane = planes.temp(new ConstructionPlaneSnap(normal, target));
        return { tag: 'region', target: to, cplane };
    }

    constructionPlaneForFace(to: visual.Face): NavigationTarget {
        const { db, planes, snaps } = this;
        const handle = db.lookupHandle?.(to.parentItem);
        let normal = new THREE.Vector3(0, 0, 1);
        let target = new THREE.Vector3();
        if (handle) {
            const info = getKernel().queries.getFaceInfo(handle.raw, to.index);
            if (info.ok) {
                normal = new THREE.Vector3(...info.value.normalAtCentroid).normalize();
                target = new THREE.Vector3(...info.value.centroid);
            }
        }
        const faceSnap = snaps.identityMap.lookup(to) as FaceSnap;
        const cplane = planes.temp(new FaceConstructionPlaneSnap(normal, target, undefined, faceSnap));
        return { tag: 'face', targets: new Set([to]), cplane };
    }

    constructionPlaneForFaceAndEdge(faceView: visual.Face, edgeView: visual.CurveEdge): NavigationTarget {
        const { db, planes, snaps } = this;
        const faceHandle = db.lookupHandle?.(faceView.parentItem);
        const edgeHandle = db.lookupHandle?.(edgeView.parentItem);
        let normal = new THREE.Vector3(0, 0, 1);
        let target = new THREE.Vector3();
        let x = new THREE.Vector3(1, 0, 0);
        const kernel = getKernel();
        if (faceHandle) {
            const faceInfo = kernel.queries.getFaceInfo(faceHandle.raw, faceView.index);
            if (faceInfo.ok) {
                normal = new THREE.Vector3(...faceInfo.value.normalAtCentroid).normalize();
                target = new THREE.Vector3(...faceInfo.value.centroid);
            }
        }
        if (edgeHandle) {
            const edgeInfo = kernel.queries.getEdgeInfo(edgeHandle.raw, edgeView.index);
            if (edgeInfo.ok) {
                const start = new THREE.Vector3(...edgeInfo.value.startPoint);
                const end = new THREE.Vector3(...edgeInfo.value.endPoint);
                const dir = end.sub(start);
                if (dir.lengthSq() > 1e-12) {
                    x = dir.normalize();
                } else {
                    const closest = kernel.queries.closestPointOnCurve({
                        handle: edgeHandle.raw,
                        edgeId: edgeView.index,
                        point: edgeInfo.value.startPoint,
                    });
                    if (closest.ok && closest.value.tangent) {
                        x = new THREE.Vector3(...closest.value.tangent).normalize();
                    }
                }
            }
        }
        const faceSnap = snaps.identityMap.lookup(faceView) as FaceSnap;
        const cplane = planes.temp(new FaceConstructionPlaneSnap(normal, target, x, faceSnap));
        return { tag: 'face', targets: new Set([faceView, edgeView]), cplane };
    }

    constructionPlaneForOrientation(to: Orientation): NavigationTarget {
        switch (to) {
            case Orientation.posX: return { tag: 'orientation', cplane: PlaneDatabase.YZ };
            case Orientation.posY: return { tag: 'orientation', cplane: PlaneDatabase.XZ };
            case Orientation.posZ: return { tag: 'orientation', cplane: PlaneDatabase.XY };
            case Orientation.negX: return { tag: 'orientation', cplane: PlaneDatabase._YZ };
            case Orientation.negY: return { tag: 'orientation', cplane: PlaneDatabase._XZ };
            case Orientation.negZ: return { tag: 'orientation', cplane: PlaneDatabase._XY };
        }
    }
}
