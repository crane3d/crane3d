import * as THREE from 'three';
import type { MaterialOverride } from '../editor/DatabaseLike';
import type { Vec3Like } from '../kernel/types';

/**
 * Shared Three.js preview materials and visual-only preview transform helpers
 * for modeling command feedback. Kept in visual_model so geometric modeling
 * Factories under src/commands/ never need to import Three.js directly.
 */
const mesh_red = new THREE.MeshBasicMaterial();
mesh_red.color.setHex(0xff0000);
mesh_red.opacity = 0.1;
mesh_red.transparent = true;
mesh_red.fog = false;
mesh_red.polygonOffset = true;
mesh_red.polygonOffsetFactor = 0.1;
mesh_red.polygonOffsetUnits = 1;

const mesh_green = new THREE.MeshBasicMaterial();
mesh_green.color.setHex(0x00ff00);
mesh_green.opacity = 0.1;
mesh_green.transparent = true;
mesh_green.fog = false;
mesh_green.polygonOffset = true;
mesh_green.polygonOffsetFactor = 0.1;
mesh_green.polygonOffsetUnits = 1;

const mesh_blue = new THREE.MeshBasicMaterial();
mesh_blue.color.setHex(0x0000ff);
mesh_blue.opacity = 0.1;
mesh_blue.transparent = true;
mesh_blue.fog = false;
mesh_blue.polygonOffset = true;
mesh_blue.polygonOffsetFactor = 0.1;
mesh_blue.polygonOffsetUnits = 1;

const mesh_translate = new THREE.MeshBasicMaterial();
mesh_translate.color.setHex(0xff00ff);
mesh_translate.opacity = 0.01;
mesh_translate.transparent = true;
mesh_translate.fog = false;
mesh_translate.polygonOffset = true;
mesh_translate.polygonOffsetFactor = 0.1;
mesh_translate.polygonOffsetUnits = 1;

export const phantom_red: MaterialOverride = { mesh: mesh_red };
export const phantom_green: MaterialOverride = { mesh: mesh_green };
export const phantom_blue: MaterialOverride = { mesh: mesh_blue };
export const translate_phantom_mesh = mesh_translate;

export const BooleanPreviewMaterial = mesh_red;
export const SymmetryMirrorPreviewMaterial = mesh_blue;
export const DraftFacePreviewMaterial = new THREE.MeshBasicMaterial({
    color: 0xffaa00,
    opacity: 0.3,
    transparent: true,
});
export const TranslatePreviewMaterial = mesh_translate;

export function applyPreviewMatrix(item: THREE.Object3D, elements: readonly number[], disableAutoUpdate = false): void {
    const mat = new THREE.Matrix4().fromArray(elements as number[]);
    if (disableAutoUpdate) {
        item.matrixAutoUpdate = false;
        item.matrix.copy(mat);
    }
    mat.decompose(item.position, item.quaternion, item.scale);
    item.updateMatrixWorld(true);
}

export function applyPreviewRotation(item: THREE.Object3D, point: Vec3Like, axis: Vec3Like, angle: number): void {
    if (angle === 0) {
        item.position.set(0, 0, 0);
        item.quaternion.set(0, 0, 0, 1);
        item.updateMatrixWorld();
        return;
    }
    const pv = new THREE.Vector3(point.x, point.y, point.z);
    const ax = new THREE.Vector3(axis.x, axis.y, axis.z).normalize();
    item.position.set(0, 0, 0);
    item.position.sub(pv);
    item.position.applyAxisAngle(ax, angle);
    item.position.add(pv);
    item.quaternion.setFromAxisAngle(ax, angle);
    item.updateMatrixWorld();
}
