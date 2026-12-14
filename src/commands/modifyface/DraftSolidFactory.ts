import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import type { Mat4, RawHandle } from '../../kernel/types';
import { composeMainName, point2point, vec2vec } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';
import { GeometryFactory } from '../../command/GeometryFactory';
import { RotateFactoryLike } from '../translate/TranslateItemFactory';
import { TemporaryObject } from '../../editor/DatabaseLike';

export class DraftSolidFactory extends GeometryFactory implements RotateFactoryLike {
    angle!: number;
    pivot!: THREE.Vector3;
    axis = new THREE.Vector3(1, 0, 0);
    normal!: THREE.Vector3;

    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    private _names?: gk.SNameMaker;
    private get names(): gk.SNameMaker {
        if (!this._names) this._names = new gk.SNameMaker(composeMainName(gk.CreatorType.DraftSolid, this.db.version), gk.ESides.SideNone, 0);
        return this._names;
    }

    private _solid!: visual.Solid;
    private solidModel!: gk.Solid;
    get solid() { return this._solid }
    set solid(obj: visual.Solid) {
        this._solid = obj;
        this.solidModel = this.db.lookup(this.solid);
    }

    private _faces = new Array<visual.Face>();
    protected facesModel!: gk.Face[];
    get faces() { return this._faces }
    protected faceTopologyIds: number[] = [];
    set faces(faces: visual.Face[]) {
        this._faces = faces;
        this.faceTopologyIds = faces.map(f => f.faceId ?? f.index);
        if ((this.solidModel as unknown) instanceof HandleRef) {
            this.facesModel = [];
            return;
        }
        const facesModel = [];
        for (const face of faces) {
            const model = this.db.lookupTopologyItem(face);
            facesModel.push(model);
        }
        this.facesModel = facesModel;
    }

    private readonly z = new THREE.Vector3();
    private readonly x = new THREE.Vector3();
    async calculate() {
        const { solidModel: solid, facesModel: faces, pivot, axis, angle, normal, x, z } = this;
        if ((solid as unknown) instanceof HandleRef) {
            const solidRef = solid as unknown as HandleRef;
            const kernel = getKernel();
            const resRef = await getKernelQueue().enqueue(() => {
                const cloned = kernel.lifecycle.cloneHandle(solidRef.raw);
                if (!cloned.ok) throw new Error(cloned.error.message);
                let current: RawHandle = cloned.value;

                if (!Number.isFinite(angle) || Math.abs(angle) < 1e-6 || this.faceTopologyIds.length === 0) {
                    return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
                }

                const axisUnit = axis.clone().normalize();
                if (axisUnit.lengthSq() < 1e-12) {
                    return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
                }

                const neutralNormal = new THREE.Vector3().crossVectors(axisUnit, normal);
                if (neutralNormal.lengthSq() < 1e-12) {
                    return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
                }
                neutralNormal.normalize();

                try {
                    for (const faceId of this.faceTopologyIds) {
                        const infoRes = kernel.queries.getFaceInfo(current, faceId);
                        if (!infoRes.ok || !infoRes.value.isPlanar || !infoRes.value.planeNormal || !infoRes.value.planeOrigin) {
                            continue;
                        }
                        const faceNormal = new THREE.Vector3(...infoRes.value.planeNormal).normalize();
                        const faceOrigin = new THREE.Vector3(...infoRes.value.planeOrigin);

                        // Skip faces parallel to the rotation axis or neutral plane
                        if (Math.abs(faceNormal.dot(axisUnit)) > 1 - 1e-4) continue;
                        const c = faceNormal.dot(neutralNormal);
                        const denom = 1 - c * c;
                        if (denom < 1e-6) continue;

                        // Point on intersection line of face plane and neutral plane through pivot
                        const dF = faceOrigin.clone().sub(pivot).dot(faceNormal);
                        const a = dF / denom;
                        const b = (-c * dF) / denom;
                        const hingePt = pivot.clone()
                            .addScaledVector(faceNormal, a)
                            .addScaledVector(neutralNormal, b);

                        const bboxRes = kernel.queries.getBoundingBox(current);
                        if (!bboxRes.ok) throw new Error(bboxRes.error.message);
                        const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
                        const bmin = new THREE.Vector3(minX, minY, minZ);
                        const bmax = new THREE.Vector3(maxX, maxY, maxZ);
                        const diag = Math.max(bmax.distanceTo(bmin), 1.0);

                        const clampedAbsAngle = Math.min(Math.abs(angle), THREE.MathUtils.degToRad(85));
                        const extendDist = Math.min(diag * Math.tan(clampedAbsAngle) + diag * 0.5, diag * 20);

                        // Extend the planar face outward so drafting both adds and removes material cleanly
                        const extRes = kernel.solids.pushPullPlanarFace({ handle: current, faceId, distance: extendDist });
                        if (!extRes.ok) throw new Error(extRes.error.message);
                        const extended = extRes.value.handle;

                        const tiltedNormal = faceNormal.clone().applyAxisAngle(axisUnit, angle).normalize();
                        const refUp = Math.abs(tiltedNormal.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
                        const basisX = new THREE.Vector3().crossVectors(refUp, tiltedNormal).normalize();
                        const basisY = new THREE.Vector3().crossVectors(tiltedNormal, basisX).normalize();

                        const boxSize = diag * 8 + extendDist * 2;
                        const boxCenter = hingePt.clone().addScaledVector(tiltedNormal, -boxSize / 2);
                        const mat = new THREE.Matrix4().makeBasis(basisX, basisY, tiltedNormal);
                        mat.setPosition(boxCenter);

                        let rawBox: RawHandle | undefined;
                        let halfSpace: RawHandle | undefined;
                        try {
                            const boxRes = kernel.primitives.createBox({
                                center: [0, 0, 0],
                                size: [boxSize, boxSize, boxSize],
                            });
                            if (!boxRes.ok) throw new Error(boxRes.error.message);
                            rawBox = boxRes.value;

                            const trRes = kernel.lifecycle.transformHandle(rawBox, mat.elements as unknown as Mat4);
                            if (!trRes.ok) throw new Error(trRes.error.message);
                            halfSpace = trRes.value;

                            const interRes = kernel.solids.booleanIntersect({ target: extended, tools: [halfSpace] });
                            if (!interRes.ok) throw new Error(interRes.error.message);

                            kernel.lifecycle.disposeHandle(current);
                            current = interRes.value.handle;
                        } finally {
                            if (halfSpace) kernel.lifecycle.disposeHandle(halfSpace);
                            if (rawBox) kernel.lifecycle.disposeHandle(rawBox);
                            kernel.lifecycle.disposeHandle(extended);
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

        z.crossVectors(axis, normal);
        x.crossVectors(z, axis);
        const placement = new gk.Placement3D(point2point(pivot), vec2vec(z, 1), vec2vec(x, 1), false);

        const { names } = this;
        return await gk.ActionSolid.DraftSolid_async(solid, gk.CopyMode.Copy, placement, angle, faces, gk.FacePropagation.All, false, names);
    }

    protected get originalItem() { return this.solid }

    private _phantom?: TemporaryObject;
    async showPhantoms() {
        const phantom = await this.db.addPhantom(this.solidModel, { mesh: mesh_blue, line: this.materials.lineDashed() });
        phantom.show();
        this._phantom = phantom;
    }

    protected cleanupTemps() {
        super.cleanupTemps();
        this._phantom?.cancel();
    }
}

const mesh_blue = new THREE.MeshBasicMaterial();
mesh_blue.color.setHex(0xff00ff);
mesh_blue.opacity = 0.01;
mesh_blue.transparent = true;
mesh_blue.fog = false;
mesh_blue.polygonOffset = true;
mesh_blue.polygonOffsetFactor = 0.1;
mesh_blue.polygonOffsetUnits = 1;
