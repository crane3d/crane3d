import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Mat4, type QuatLike, type Vec3Like } from '../../kernel/index';
import { V3_X, V3_Z, degToRad, mat4MakeRotationFromQuat, mat4MakeScale, mat4MakeTranslation, mat4Multiply, quatFromAxisAngle, quatInvert, quatMultiply, radToDeg, v3ApplyQuat } from '../../kernel/math';
import { GeometryFactory, KernelOperationError } from "../../command/GeometryFactory";
import { TemporaryObject } from "../../editor/DatabaseLike";
import { applyPreviewMatrix } from '../../visual_model/PreviewMaterials';
import * as visual from '../../visual_model/VisualModel';

export interface PlaceParams {
    origin: Vec3Like;
    originOrientation: QuatLike;
    flip: boolean;
    angle: number;
    degrees: number;
    scale: number;
    offset: number;

    destination: Vec3Like;
    destinationOrientation: QuatLike;
}

export default class PlaceFactory extends GeometryFactory implements PlaceParams {
    origin!: Vec3Like;
    originOrientation!: QuatLike;
    angle = 0;
    get degrees() { return radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = degToRad(degrees);
    }
    scale = 1;
    offset = 0;

    destination!: Vec3Like;
    destinationOrientation!: QuatLike;
    flip = false;

    _items!: visual.Item[];
    dups!: visual.Item[];
    private models!: gk.Item[];
    get items() { return this._items }
    set items(items: visual.Item[]) {
        this._items = items;
        const dups = [];
        for (const item of items) {
            const dup = item.clone();
            this.db.temporaryObjects.add(dup);
            dups.push(dup);
        }
        this.dups = dups;
        const models = [];
        for (const item of items) {
            models.push(this.db.lookup(item));
        }
        this.models = models;
    }

    mat(factor = 1): Mat4 {
        const { origin, originOrientation, destination, destinationOrientation, flip, scale, angle, offset } = this;

        let qelta = quatInvert(originOrientation);
        if (angle !== 0) qelta = quatMultiply(quatFromAxisAngle(V3_Z, angle), qelta);
        if (flip) qelta = quatMultiply(quatFromAxisAngle(V3_X, Math.PI), qelta);
        qelta = quatMultiply(destinationOrientation, qelta);

        const voffset = v3ApplyQuat({ x: 0, y: 0, z: offset }, destinationOrientation);

        const toOrigin = mat4MakeTranslation(factor * -origin.x, factor * -origin.y, factor * -origin.z);
        const rotate = mat4MakeRotationFromQuat(qelta);
        const scaleMat = mat4MakeScale(scale, scale, scale);
        const toDestination = mat4MakeTranslation(factor * destination.x, factor * destination.y, factor * destination.z);
        const offMat = mat4MakeTranslation(voffset.x, voffset.y, factor * voffset.z);

        let m = mat4Multiply(rotate, toOrigin);
        m = mat4Multiply(scaleMat, m);
        m = mat4Multiply(toDestination, m);
        m = mat4Multiply(offMat, m);
        return m;
    }

    async doUpdate(abortEarly: () => boolean) {
        const { db, dups } = this;
        const mat = this.mat(1);

        const result: Promise<TemporaryObject>[] = [];
        for (const item of dups) {
            const temps = db.optimization(item, async () => {
                applyPreviewMatrix(item, mat, false);

                const temp = {
                    underlying: item,
                    show() { },
                    hide() { },
                    cancel() { }
                };
                return [temp] as TemporaryObject[];
            }, () => super.doUpdate(abortEarly, item));
            const temp = temps.then(t => t[0]);
            result.push(temp);
        }
        return await Promise.all(result);
    }

    async calculate(): Promise<gk.Item[]> {
        const { models, origin, originOrientation, destination, destinationOrientation, angle, flip, scale, offset } = this;
        const kernel = getKernel();
        const result: gk.Item[] = [];
        for (const model of models) {
            if (!((model as unknown) instanceof HandleRef)) {
                throw new Error("SMLib handle required for PlaceFactory");
            }
            const ref = model as unknown as HandleRef;
            const transformedRef = await getKernelQueue().enqueue(() => {
                const fromX = v3ApplyQuat(V3_X, originOrientation);
                const fromZ = v3ApplyQuat(V3_Z, originOrientation);
                const toX = v3ApplyQuat(V3_X, destinationOrientation);
                const toZ = v3ApplyQuat(V3_Z, destinationOrientation);
                const res = kernel.lifecycle.placeHandle({
                    handle: ref.raw,
                    fromOrigin: [origin.x, origin.y, origin.z],
                    fromX: [fromX.x, fromX.y, fromX.z],
                    fromZ: [fromZ.x, fromZ.y, fromZ.z],
                    toOrigin: [destination.x, destination.y, destination.z],
                    toX: [toX.x, toX.y, toX.z],
                    toZ: [toZ.x, toZ.y, toZ.z],
                    angleRad: angle,
                    flip,
                    scale,
                    offset,
                });
                if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            result.push(transformedRef as unknown as gk.Item);
        }
        return result;
    }
}
