import * as THREE from "three";
import { GeometryFactory, NoOpError } from '../../command/GeometryFactory';
import { TemporaryObject } from "../../editor/DatabaseLike";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, Mat4 } from '../../kernel/index';
import { identityMatrix, X } from "../../util/Constants";
import { composeMainName, unit } from "../../util/Conversion";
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

    protected readonly _matrix = new THREE.Matrix4();
    get matrix(): THREE.Matrix4 {
        return this._matrix;
    }

    // SMLib operates in 1:1 world units; return the matrix directly without legacy cm->m scaling.
    private readonly tmp = new THREE.Matrix4();
    get deunitMatrix() {
        return this.tmp.copy(this.matrix);
    }

    async doUpdate(abortEarly: () => boolean) {
        const { db, items, deunitMatrix: mat } = this;
        let result: Promise<TemporaryObject>[] = [];
        for (const item of items) {
            const temps = db.optimization(item, async () => {
                return translateTemporary(item, mat);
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

        if (matrix.equals(identityMatrix)) throw new NoOpError();
        if (only !== undefined) models = [this.db.lookup(only)];

        const result = [];
        for (const model of models) {
            if (!((model as unknown) instanceof HandleRef)) {
                throw new Error("SMLib handle required for TranslateFactory");
            }
            const ref = model as unknown as HandleRef;
            const kernel = getKernel();
            const transformedRef = await getKernelQueue().enqueue(() => {
                const res = kernel.lifecycle.transformHandle(ref.raw, matrix.elements as unknown as Mat4);
                if (!res.ok) throw new Error(res.error.message);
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
            const phant = this.db.addPhantom(model, { mesh: mesh_blue, line: this.materials.lineDashed() });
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
    move: THREE.Vector3;
}

export interface MoveFactoryLike extends GeometryFactory, MoveParams {
    showPhantoms(): Promise<void>;
    get items(): THREE.Object3D[];
}

export class MoveItemFactory extends TranslateFactory implements MoveFactoryLike {
    move = new THREE.Vector3();
    pivot!: THREE.Vector3;

    override get matrix(): THREE.Matrix4 {
        if (this.move.manhattanLength() < 10e-6) throw new NoOpError();
        return new THREE.Matrix4().makeTranslation(this.move.x, this.move.y, this.move.z);
    }

}

export interface RotateParams {
    pivot: THREE.Vector3
    axis: THREE.Vector3;
    angle: number;
    degrees: number;
}

export interface RotateFactoryLike extends GeometryFactory, RotateParams {
    showPhantoms(): Promise<void>;
}

export class RotateItemFactory extends TranslateFactory implements RotateFactoryLike {
    pivot!: THREE.Vector3
    axis = new THREE.Vector3(1, 0, 0);
    angle = 0;

    override get matrix(): THREE.Matrix4 {
        if (this.angle === 0) throw new NoOpError();
        const pv = this.pivot ?? new THREE.Vector3();
        const t1 = new THREE.Matrix4().makeTranslation(-pv.x, -pv.y, -pv.z);
        const rot = new THREE.Matrix4().makeRotationAxis(this.axis.clone().normalize(), this.angle);
        const t2 = new THREE.Matrix4().makeTranslation(pv.x, pv.y, pv.z);
        return t2.multiply(rot).multiply(t1);
    }

    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    // I'm honestly not sure why we can't use apply matrices as in TranslateFactory above,
    // but this works instead.
    async doUpdate(abortEarly: () => boolean) {
        const { items, pivot: point, axis, angle, db } = this;
        axis.normalize();
        let result: Promise<TemporaryObject>[] = [];
        for (const item of items) {
            const temps = db.optimization(item, async () => {
                return rotateTemporary(item, point, axis, angle);
            }, () => this.doOriginalUpdate(abortEarly, item));
            const temp = temps.then(t => t[0]);
            result.push(temp);
        }
        return Promise.all(result);
    }

}

export interface ScaleParams {
    scale: THREE.Vector3;
    pivot: THREE.Vector3;
}

export class BasicScaleFactory extends TranslateFactory implements ScaleParams {
    pivot = new THREE.Vector3();
    scale = new THREE.Vector3(1, 1, 1);

    override get matrix(): THREE.Matrix4 {
        const pv = this.pivot ?? new THREE.Vector3();
        const t1 = new THREE.Matrix4().makeTranslation(-pv.x, -pv.y, -pv.z);
        const sc = new THREE.Matrix4().makeScale(this.scale.x, this.scale.y, this.scale.z);
        const t2 = new THREE.Matrix4().makeTranslation(pv.x, pv.y, pv.z);
        return t2.multiply(sc).multiply(t1);
    }

}

export interface FreestyleScaleFactoryLike extends ScaleParams, GeometryFactory {
    from(p1: THREE.Vector3, p2: THREE.Vector3): void;
    to(p1: THREE.Vector3, p2: THREE.Vector3): void;
    get ref(): THREE.Vector3;
    showPhantoms(): Promise<void>;
}

export class FreestyleScaleFactory extends TranslateFactory implements FreestyleScaleFactoryLike {
    get pivot() { return this._pivot }
    set pivot(pivot: THREE.Vector3) {
        this._pivot.copy(pivot);
        const { translateFrom, translateTo } = this;
        translateFrom.makeTranslation(-unit(pivot.x), -unit(pivot.y), -unit(pivot.z));
        translateTo.makeTranslation(unit(pivot.x), unit(pivot.y), unit(pivot.z));
    }

    get matrix() { return this._matrix }
    get scale() {
        const els = this.scalemat.elements;
        return new THREE.Vector3(els[0], els[4], els[8]);
    }

    readonly ref = new THREE.Vector3();
    private readonly _pivot = new THREE.Vector3();
    private refMagnitude = 1;
    private quat = new THREE.Quaternion();
    private rotateFrom = new THREE.Matrix4();
    private rotateTo = new THREE.Matrix4();
    private translateFrom = new THREE.Matrix4();
    private translateTo = new THREE.Matrix4();
    private scalemat = new THREE.Matrix4();

    from(p1: THREE.Vector3, p2: THREE.Vector3) {
        const { ref, quat, rotateFrom, rotateTo } = this;
        this.pivot = p1;

        ref.copy(p2).sub(p1);
        this.refMagnitude = ref.length();
        ref.divideScalar(this.refMagnitude);

        quat.setFromUnitVectors(X, ref);

        rotateTo.makeRotationFromQuaternion(quat);
        rotateFrom.copy(rotateTo).transpose();
    }

    to(p1: THREE.Vector3, p3: THREE.Vector3) {
        const { _matrix, refMagnitude, rotateFrom, rotateTo, scalemat: scale, translateFrom, translateTo } = this;
        const transMagnitude = p3.distanceTo(p1);

        const scaleRatio = transMagnitude / refMagnitude;
        scale.makeScale(scaleRatio, 1, 1);

        _matrix.identity();
        _matrix.premultiply(translateFrom);
        _matrix.premultiply(rotateFrom);
        _matrix.premultiply(scale);
        _matrix.premultiply(rotateTo);
        _matrix.premultiply(translateTo);
    }

}

function translateTemporary(item: THREE.Object3D, mat: THREE.Matrix4) {
    item.matrixAutoUpdate = false;
    item.matrix.copy(mat);
    item.matrix.decompose(item.position, item.quaternion, item.scale);
    item.updateMatrixWorld(true);

    const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
    return [temp] as TemporaryObject[];
}

function rotateTemporary(item: THREE.Object3D, point: THREE.Vector3, axis: THREE.Vector3, angle: number) {
    if (angle === 0) {
        item.position.set(0, 0, 0);
        item.quaternion.set(0, 0, 0, 1);
        item.updateMatrixWorld();
        const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
        return [temp] as TemporaryObject[];
    }

    item.position.set(0, 0, 0);
    item.position.sub(point);
    item.position.applyAxisAngle(axis, angle);
    item.position.add(point);
    item.quaternion.setFromAxisAngle(axis, angle);
    item.updateMatrixWorld();

    const temp = { underlying: item, show() { }, hide() {}, cancel() { } };
    return [temp] as TemporaryObject[];
}

const mesh_blue = new THREE.MeshBasicMaterial();
mesh_blue.color.setHex(0xff00ff);
mesh_blue.opacity = 0.01;
mesh_blue.transparent = true;
mesh_blue.fog = false;
mesh_blue.polygonOffset = true;
mesh_blue.polygonOffsetFactor = 0.1;
mesh_blue.polygonOffsetUnits = 1;
