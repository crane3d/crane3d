import * as THREE from "three";
import { AbstractFactory } from "../../command/AbstractFactory";
import { NoOpError } from '../../command/GeometryFactory';
import { TemporaryObject } from "../../editor/DatabaseLike";
import { EditorSignals } from "../../editor/EditorSignals";
import { Empty } from "../../editor/Empties";
import MaterialDatabase from "../../editor/MaterialDatabase";
import { Scene } from "../../editor/Scene";
import { MoveParams, RotateParams, ScaleParams } from "./TranslateItemFactory";

abstract class EmptyFactory extends AbstractFactory<Empty> {
    constructor(
        protected readonly scene: Scene,
        protected readonly materials: MaterialDatabase,
        protected readonly signals: EditorSignals,
    ) { super() }
}

abstract class TranslateFactory extends EmptyFactory {
    _items!: Empty[];
    protected originalTransforms!: THREE.Matrix4[];

    get items() { return this._items }
    set items(items: Empty[]) {
        const originalTransforms = [];
        this._items = items;
        for (const item of items) {
            const tx = this.scene.getTransform(item);
            const mat = new THREE.Matrix4().compose(tx.position, tx.quaternion, tx.scale);
            originalTransforms.push(mat);
        }
        this.originalTransforms = originalTransforms;
    }

    protected readonly _matrix = new THREE.Matrix4();
    get matrix(): THREE.Matrix4 {
        return this.computeMatrix(this._matrix);
    }

    // View units are meters and model units are centimeters; TranslateEmpty operates
    // in view coordinates directly via THREE.Matrix4.
    private readonly tmp = new THREE.Matrix4();
    get deunitMatrix() {
        return this.tmp.copy(this.matrix);
    }

    async doUpdate(abortEarly: () => boolean) {
        const { items, originalTransforms } = this;
        let result: TemporaryObject[] = [];
        let delta: THREE.Matrix4;
        try {
            delta = this.deunitMatrix;
        } catch (e) {
            if (e instanceof NoOpError) {
                delta = new THREE.Matrix4();
            } else {
                throw e;
            }
        }
        const combined = new THREE.Matrix4();
        for (const [i, item] of items.entries()) {
            combined.copy(delta).multiply(originalTransforms[i]);
            const temp = translateTemporary(item, combined);
            result.push(temp);
        }
        return await Promise.all(result);
    }

    protected async doCommit() {
        const { items, originalTransforms } = this;
        const delta = this.deunitMatrix;
        const combined = new THREE.Matrix4();
        const transform = {
            position: new THREE.Vector3(),
            quaternion: new THREE.Quaternion(),
            scale: new THREE.Vector3(1, 1, 1),
        };
        for (const [i, item] of items.entries()) {
            combined.copy(delta).multiply(originalTransforms[i]).decompose(transform.position, transform.quaternion, transform.scale);
            this.scene.setTransform(item, {
                position: transform.position.clone(),
                quaternion: transform.quaternion.clone(),
                scale: transform.scale.clone(),
            });
        }
        return this.items;
    }

    protected abstract computeMatrix(target: THREE.Matrix4): THREE.Matrix4;

    get originalItem() { return this.items }
}

export class MoveEmptyFactory extends TranslateFactory implements MoveParams {
    move = new THREE.Vector3();
    pivot!: THREE.Vector3;

    protected computeMatrix(target: THREE.Matrix4): THREE.Matrix4 {
        const { move } = this;
        if (move.manhattanLength() < 10e-6) throw new NoOpError();
        return target.makeTranslation(move.x, move.y, move.z);
    }
}

export class ScaleEmptyFactory extends TranslateFactory implements ScaleParams {
    pivot = new THREE.Vector3();
    scale = new THREE.Vector3(1, 1, 1);

    protected computeMatrix(target: THREE.Matrix4): THREE.Matrix4 {
        const { scale, pivot } = this;
        if (scale.x === 1 && scale.y === 1 && scale.z === 1) throw new NoOpError();
        _sub.makeTranslation(-pivot.x, -pivot.y, -pivot.z);
        _mul.makeScale(scale.x, scale.y, scale.z);
        _add.makeTranslation(pivot.x, pivot.y, pivot.z);
        return target.copy(_add).multiply(_mul).multiply(_sub);
    }
}

export class RotateEmptyFactory extends TranslateFactory implements RotateParams {
    pivot = new THREE.Vector3();
    axis = new THREE.Vector3(1, 0, 0);
    angle = 0;

    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    async doUpdate(abortEarly: () => boolean) {
        const { items, pivot: point, axis, angle, originalTransforms } = this;
        axis.normalize();
        let result: TemporaryObject[] = [];
        for (const [i, item] of items.entries()) {
            const temp = rotateTemporary(item, point, axis, angle, originalTransforms[i]);
            result.push(temp);
        }
        return await Promise.all(result);
    }

    protected computeMatrix(target: THREE.Matrix4): THREE.Matrix4 {
        const { axis, angle, pivot } = this;
        if (angle === 0) throw new NoOpError();
        const normalizedAxis = axis.clone().normalize();
        _sub.makeTranslation(-pivot.x, -pivot.y, -pivot.z);
        _mul.makeRotationAxis(normalizedAxis, angle);
        _add.makeTranslation(pivot.x, pivot.y, pivot.z);
        return target.copy(_add).multiply(_mul).multiply(_sub);
    }
}

function translateTemporary(item: THREE.Object3D, mat: THREE.Matrix4): TemporaryObject {
    item.matrixAutoUpdate = false;
    item.matrix.copy(mat);
    item.matrix.decompose(item.position, item.quaternion, item.scale);
    item.updateMatrixWorld(true);

    const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
    return temp as TemporaryObject;
}

function rotateTemporary(item: THREE.Object3D, point: THREE.Vector3, axis: THREE.Vector3, angle: number, mat: THREE.Matrix4) {
    if (angle === 0) {
        item.matrix.copy(mat);
        item.updateMatrixWorld(true);
        const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
        return temp as TemporaryObject;
    }

    _sub.makeTranslation(-point.x, -point.y, -point.z);
    _add.makeTranslation(point.x, point.y, point.z);
    _mul.makeRotationAxis(axis, angle);
    item.matrix.copy(mat);
    item.matrix.premultiply(_sub);
    item.matrix.premultiply(_mul);
    item.matrix.premultiply(_add);
    item.matrix.decompose(item.position, item.quaternion, item.scale);
    item.updateMatrixWorld(true);

    const temp = { underlying: item, show() { }, hide() { }, cancel() { } };
    return temp as TemporaryObject;
}

const _add = new THREE.Matrix4();
const _sub = new THREE.Matrix4();
const _mul = new THREE.Matrix4();
