import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type QuatLike, type Vec3Like } from '../../kernel/index';
import { V3_Z, degToRad, radToDeg, v3, v3ApplyQuat, v3Norm } from '../../kernel/math';
import { derive } from "../../command/FactoryBuilder";
import { GeometryFactory, ValidationError, KernelOperationError } from "../../command/GeometryFactory";
import * as visual from '../../visual_model/VisualModel';

export interface HoleParams {
    placeAngle: number;
    azimuthAngle: number;
}

export interface SlotParams extends HoleParams {
    width: number;
    depth: number;
    floorRadius: number;
    tailAngle: number;
    tailAngleDegrees: number;
    bottomWidth: number;
    bottomDepth: number;
    type: gk.SlotType;
    orientation: QuatLike;
}

abstract class HoleFactory extends GeometryFactory implements HoleParams {
    placeAngle = 0;
    azimuthAngle = 0;

    protected _solid!: { view: visual.Solid, model: gk.Solid };
    @derive(visual.Solid) get solid(): visual.Solid { throw '' }
    set solid(solid: visual.Solid | gk.Solid) { }

    async calculate() {
        if ((this._solid?.model as unknown) instanceof HandleRef) {
            return this.calculateKernel(this._solid.model as unknown as HandleRef);
        }
        throw new ValidationError('HoleFactory: solid missing SMLib HandleRef');
    }

    protected async calculateKernel(_solidRef: HandleRef): Promise<gk.Solid> {
        throw new ValidationError("Hole kernel implementation required in subclass");
    }

    protected get originalItem() {
        return this.solid;
    }
}

export class SlotFactory extends HoleFactory implements SlotParams {
    private _face!: { view: visual.Face, model: gk.Face };
    @derive(visual.Face) get face(): visual.Face { throw '' }
    set face(face: visual.Face | gk.Face) { }

    p1!: Vec3Like;
    p2!: Vec3Like;

    width = 0.5;
    depth = 0.1;
    floorRadius = 0.5;
    tailAngle = 1;
    bottomWidth = 0.5;
    bottomDepth = 0.5;
    type = gk.SlotType.Rectangular;
    orientation!: QuatLike;

    get tailAngleDegrees() { return radToDeg(this.tailAngle) }
    set tailAngleDegrees(degrees: number) {
        this.tailAngle = degToRad(degrees);
    }

    protected override async calculateKernel(solidRef: HandleRef): Promise<gk.Solid> {
        const kernel = getKernel();
        const { p1, p2, width, depth, floorRadius, orientation } = this;
        let normal = v3Norm(v3ApplyQuat(V3_Z, orientation));
        const faceView = this._face?.view;
        let faceId: number | undefined;
        if (faceView !== undefined) {
            faceId = faceView.faceId ?? faceView.index;
            const faceInfo = kernel.queries.getFaceInfo(solidRef.raw, faceId);
            if (faceInfo.ok) {
                const fn = faceInfo.value.normalAtCentroid;
                normal = v3Norm(v3(fn[0], fn[1], fn[2]));
            }
        }

        const resRef = await getKernelQueue().enqueue(() => {
            const res = kernel.solids.createSlotOnFace({
                targetHandle: solidRef.raw,
                faceId: faceId ?? 0,
                p1: [p1.x, p1.y, p1.z],
                p2: [p2.x, p2.y, p2.z],
                width: Math.max(1e-4, width),
                depth: Math.max(1e-4, depth),
                floorRadius: Math.max(0, floorRadius),
            });
            if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
            return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return resRef as unknown as gk.Solid;
    }
}
