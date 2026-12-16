import { GeometryFactory, NoOpError, KernelOperationError } from '../../command/GeometryFactory';
import { TemporaryObject } from "../../editor/DatabaseLike";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Mat4, type Vec3Like } from '../../kernel/index';
import { V3_X, degToRad, mat4Identity, mat4IsIdentity, mat4MakeRotationAxis, mat4MakeRotationFromQuat, mat4MakeScale, mat4MakeTranslation, mat4Multiply, mat4Transpose, quatFromUnitVectors, radToDeg, v3, v3Clone, v3Dist, v3Len, v3Manhattan, v3Norm, v3Sub } from '../../kernel/math';
import { applyPreviewMatrix, applyPreviewRotation, translate_phantom_mesh } from '../../visual_model/PreviewMaterials';
import * as visual from '../../visual_model/VisualModel';

abstract class TranslateFactory extends GeometryFactory {
    _items!: visual.Item[];
    private models!: gk.Item[];

    get items() { return this._items }
    set items(items: visual.Item[]) {
        this._items = items;
        const models = [];
        for (const item of items) {
            models.push(this.db.lookup(item));
        }
        this.models = models;
    }

    protected _matrix: Mat4 = mat4Identity();
    get matrix(): Mat4 {
        return this._matrix;
    }

    get deunitMatrix(): Mat4 {
        return [...this.matrix] as Mat4;
    }

    async doUpdate(abortEarly: () => boolean) {
        const { db, items, deunitMatrix: mat } = this;
        const result: Promise<TemporaryObject>[] = [];
        for (const item of items) {
            const temps = db.optimization(item, async () => {
                applyPreviewMatrix(item, mat, true);
                const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
                return [temp] as TemporaryObject[];
            }, () => this.doOriginalUpdate(abortEarly, item));
            const temp = temps.then(t => t[0]);
            result.push(temp);
        }
        return await Promise.all(result);
    }

    protected doOriginalUpdate(abortEarly: () => boolean, item?: visual.Item): Promise<TemporaryObject[]> {
        return super.doUpdate(abortEarly, item);
    }

    async calculate(only?: visual.Item) {
        const { matrix } = this;
        let { models } = this;

        if (mat4IsIdentity(matrix)) throw new NoOpError();
        if (only !== undefined) models = [this.db.lookup(only)];

        const result = [];
        for (const model of models) {
            if (!((model as unknown) instanceof HandleRef)) {
                throw new Error("SMLib handle required for TranslateFactory");
            }
            const ref = model as unknown as HandleRef;
            const kernel = getKernel();
            const transformedRef = await getKernelQueue().enqueue(() => {
                const res = kernel.lifecycle.transformHandle(ref.raw, matrix);
                if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            result.push(transformedRef as unknown as gk.Item);
        }
        return Promise.all(result);
    }

    protected async doCommit(): Promise<visual.Item | visual.Item[]> {
        const result = await super.doCommit();
        this.reset();
        return result;
    }

    private reset() {
        for (const phantom of this._phantoms) {
            phantom.cancel();
        }
    }

    doCancel() {
        super.doCancel();
        this.reset();
    }

    get originalItem() { return this.items }

    private _phantoms: TemporaryObject[] = [];
    async showPhantoms() {
        const phantoms = [];
        for (const model of this.models) {
            const phant = this.db.addPhantom(model, { mesh: translate_phantom_mesh, line: this.materials.lineDashed() });
            phantoms.push(phant);
        }
        const finished = await Promise.all(phantoms);
        for (const phantom of finished) {
            phantom.show();
            this._phantoms.push(phantom);
        }
    }
}

export interface MoveParams {
    move: Vec3Like;
}

export interface MoveFactoryLike extends GeometryFactory, MoveParams {
    showPhantoms(): Promise<void>;
    get items(): visual.Item[];
}

export class MoveItemFactory extends TranslateFactory implements MoveFactoryLike {
    move: Vec3Like = v3();
    pivot!: Vec3Like;

    override get matrix(): Mat4 {
        if (v3Manhattan(this.move) < 10e-6) throw new NoOpError();
        return mat4MakeTranslation(this.move.x, this.move.y, this.move.z);
    }
}

export interface RotateParams {
    pivot: Vec3Like;
    axis: Vec3Like;
    angle: number;
    degrees: number;
}

export interface RotateFactoryLike extends GeometryFactory, RotateParams {
    showPhantoms(): Promise<void>;
}

export class RotateItemFactory extends TranslateFactory implements RotateFactoryLike {
    pivot!: Vec3Like;
    axis: Vec3Like = v3(1, 0, 0);
    angle = 0;

    override get matrix(): Mat4 {
        if (this.angle === 0) throw new NoOpError();
        const pv = this.pivot ?? v3();
        const t1 = mat4MakeTranslation(-pv.x, -pv.y, -pv.z);
        const rot = mat4MakeRotationAxis(v3Norm(this.axis), this.angle);
        const t2 = mat4MakeTranslation(pv.x, pv.y, pv.z);
        return mat4Multiply(t2, mat4Multiply(rot, t1));
    }

    get degrees() { return radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = degToRad(degrees);
    }

    async doUpdate(abortEarly: () => boolean) {
        const { items, pivot: point, axis, angle, db } = this;
        const normAxis = v3Norm(axis);
        const result: Promise<TemporaryObject>[] = [];
        for (const item of items) {
            const temps = db.optimization(item, async () => {
                applyPreviewRotation(item, point, normAxis, angle);
                const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
                return [temp] as TemporaryObject[];
            }, () => this.doOriginalUpdate(abortEarly, item));
            const temp = temps.then(t => t[0]);
            result.push(temp);
        }
        return Promise.all(result);
    }
}

export interface ScaleParams {
    scale: Vec3Like;
    pivot: Vec3Like;
}

export class BasicScaleFactory extends TranslateFactory implements ScaleParams {
    pivot: Vec3Like = v3();
    scale: Vec3Like = v3(1, 1, 1);

    override get matrix(): Mat4 {
        const pv = this.pivot ?? v3();
        const t1 = mat4MakeTranslation(-pv.x, -pv.y, -pv.z);
        const sc = mat4MakeScale(this.scale.x, this.scale.y, this.scale.z);
        const t2 = mat4MakeTranslation(pv.x, pv.y, pv.z);
        return mat4Multiply(t2, mat4Multiply(sc, t1));
    }
}

export interface FreestyleScaleFactoryLike extends ScaleParams, GeometryFactory {
    from(p1: Vec3Like, p2: Vec3Like): void;
    to(p1: Vec3Like, p2: Vec3Like): void;
    get ref(): Vec3Like;
    showPhantoms(): Promise<void>;
}

export class FreestyleScaleFactory extends TranslateFactory implements FreestyleScaleFactoryLike {
    get pivot(): Vec3Like { return this._pivot }
    set pivot(pivot: Vec3Like) {
        this._pivot = v3Clone(pivot);
        this.translateFrom = mat4MakeTranslation(-pivot.x, -pivot.y, -pivot.z);
        this.translateTo = mat4MakeTranslation(pivot.x, pivot.y, pivot.z);
    }

    get matrix(): Mat4 { return this._matrix }
    get scale(): Vec3Like {
        const els = this.scalemat;
        return v3(els[0], els[4], els[8]);
    }

    private _ref = v3();
    get ref(): Vec3Like { return this._ref }
    private _pivot = v3();
    private refMagnitude = 1;
    private rotateFrom: Mat4 = mat4Identity();
    private rotateTo: Mat4 = mat4Identity();
    private translateFrom: Mat4 = mat4Identity();
    private translateTo: Mat4 = mat4Identity();
    private scalemat: Mat4 = mat4Identity();

    from(p1: Vec3Like, p2: Vec3Like) {
        this.pivot = p1;

        const diff = v3Sub(p2, p1);
        this.refMagnitude = v3Len(diff);
        this._ref = this.refMagnitude > 1e-12
            ? { x: diff.x / this.refMagnitude, y: diff.y / this.refMagnitude, z: diff.z / this.refMagnitude }
            : v3(1, 0, 0);

        const quat = quatFromUnitVectors(V3_X, this._ref);
        this.rotateTo = mat4MakeRotationFromQuat(quat);
        this.rotateFrom = mat4Transpose(this.rotateTo);
    }

    to(p1: Vec3Like, p3: Vec3Like) {
        const transMagnitude = v3Dist(p3, p1);
        const scaleRatio = transMagnitude / this.refMagnitude;
        this.scalemat = mat4MakeScale(scaleRatio, 1, 1);

        let m = mat4Identity();
        m = mat4Multiply(this.translateFrom, m);
        m = mat4Multiply(this.rotateFrom, m);
        m = mat4Multiply(this.scalemat, m);
        m = mat4Multiply(this.rotateTo, m);
        m = mat4Multiply(this.translateTo, m);
        this._matrix = m;
    }
}
