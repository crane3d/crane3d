import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type RawHandle, type Vec3Like } from '../../kernel/index';
import { degToRad, radToDeg, v3, v3AddScaled, v3ApplyAxisAngle, v3Cross, v3Dot, v3LenSq, v3Norm, v3Sub } from '../../kernel/math';
import * as visual from '../../visual_model/VisualModel';
import { translate_phantom_mesh } from '../../visual_model/PreviewMaterials';
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';
import { RotateFactoryLike } from '../translate/TranslateItemFactory';
import { TemporaryObject } from '../../editor/DatabaseLike';

export class DraftSolidFactory extends GeometryFactory implements RotateFactoryLike {
    angle!: number;
    pivot!: Vec3Like;
    axis: Vec3Like = v3(1, 0, 0);
    normal!: Vec3Like;

    get degrees() { return radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = degToRad(degrees);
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

    async calculate() {
        const { solidModel: solid, pivot, axis, angle, normal } = this;
        if ((solid as unknown) instanceof HandleRef) {
            const solidRef = solid as unknown as HandleRef;
            const kernel = getKernel();
            const resRef = await getKernelQueue().enqueue(() => {
                const cloned = kernel.lifecycle.cloneHandle(solidRef.raw);
                if (!cloned.ok) throw new KernelOperationError(cloned.error.message, cloned.error.code);
                let current: RawHandle = cloned.value;

                if (!Number.isFinite(angle) || Math.abs(angle) < 1e-6 || this.faceTopologyIds.length === 0) {
                    return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
                }

                const axisUnit = v3Norm(axis);
                if (v3LenSq(axisUnit) < 1e-12) {
                    return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
                }

                const neutralRaw = v3Cross(axisUnit, normal);
                if (v3LenSq(neutralRaw) < 1e-12) {
                    return new HandleRef(current, (h) => { kernel.lifecycle.disposeHandle(h); });
                }
                const neutralNormal = v3Norm(neutralRaw);

                try {
                    for (const faceId of this.faceTopologyIds) {
                        const infoRes = kernel.queries.getFaceInfo(current, faceId);
                        if (!infoRes.ok || !infoRes.value.isPlanar || !infoRes.value.planeNormal || !infoRes.value.planeOrigin) {
                            continue;
                        }
                        const faceNormal = v3Norm(v3(...infoRes.value.planeNormal));
                        const faceOrigin = v3(...infoRes.value.planeOrigin);

                        if (Math.abs(v3Dot(faceNormal, axisUnit)) > 1 - 1e-4) continue;
                        const c = v3Dot(faceNormal, neutralNormal);
                        const denom = 1 - c * c;
                        if (denom < 1e-6) continue;

                        const dF = v3Dot(v3Sub(faceOrigin, pivot), faceNormal);
                        const a = dF / denom;
                        const b = (-c * dF) / denom;
                        const hingePt = v3AddScaled(v3AddScaled(pivot, faceNormal, a), neutralNormal, b);

                        const bboxRes = kernel.queries.getBoundingBox(current);
                        if (!bboxRes.ok) throw new KernelOperationError(bboxRes.error.message, bboxRes.error.code);
                        const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
                        const diag = Math.max(
                            Math.hypot(maxX - minX, maxY - minY, maxZ - minZ),
                            1.0
                        );

                        const clampedAbsAngle = Math.min(Math.abs(angle), degToRad(85));
                        const extendDist = Math.min(diag * Math.tan(clampedAbsAngle) + diag * 0.5, diag * 20);

                        const extRes = kernel.solids.pushPullPlanarFace({ handle: current, faceId, distance: extendDist });
                        if (!extRes.ok) throw new KernelOperationError(extRes.error.message, extRes.error.code);
                        const extended = extRes.value.handle;

                        const tiltedNormal = v3Norm(v3ApplyAxisAngle(faceNormal, axisUnit, angle));
                        try {
                            const cutRes = kernel.solids.cutBrep({
                                target: extended,
                                planeOrigin: [hingePt.x, hingePt.y, hingePt.z],
                                planeNormal: [tiltedNormal.x, tiltedNormal.y, tiltedNormal.z],
                                removeCutPortions: true,
                            });
                            if (!cutRes.ok) throw new KernelOperationError(cutRes.error.message, cutRes.error.code);

                            kernel.lifecycle.disposeHandle(current);
                            current = cutRes.value.handle;
                        } finally {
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

        throw new Error('DraftSolidFactory: solid missing SMLib HandleRef');
    }

    protected get originalItem() { return this.solid }

    private _phantom?: TemporaryObject;
    async showPhantoms() {
        const phantom = await this.db.addPhantom(this.solidModel, { mesh: translate_phantom_mesh, line: this.materials.lineDashed() });
        phantom.show();
        this._phantom = phantom;
    }

    protected cleanupTemps() {
        super.cleanupTemps();
        this._phantom?.cancel();
    }
}
