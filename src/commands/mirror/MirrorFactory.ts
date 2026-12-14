import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type RawHandle } from '../../kernel/index';
import { delegate } from "../../command/FactoryBuilder";
import { GeometryFactory, NoOpError, PhantomInfo } from '../../command/GeometryFactory';
import { MultiGeometryFactory } from "../../command/MultiFactory";
import { MaterialOverride } from "../../editor/DatabaseLike";
import * as visual from '../../visual_model/VisualModel';

export interface MirrorParams {
    shouldCut: boolean;
    shouldUnion: boolean;
    origin: THREE.Vector3;
    quaternion: THREE.Quaternion;
    normal: THREE.Vector3;
    plane: visual.Face;
    move: number;
}

export interface MirrorFactoryLike extends GeometryFactory, MirrorParams {
}

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

// NOTE: This class works with more than just solids, whereas the others don't.
export class MirrorFactory extends GeometryFactory implements MirrorParams {
    origin!: THREE.Vector3;
    normal!: THREE.Vector3;
    shouldCut = true;
    shouldUnion = false;
    move = 0;

    private _items!: visual.Item[];
    private _models!: gk.Item[];
    get items() { return this._items }
    set items(items: visual.Item[]) {
        this._items = items;
        this._models = items.map(i => this.db.lookup(i));
    }

    set quaternion(orientation: THREE.Quaternion) {
        this.normal = Z.clone().applyQuaternion(orientation);
    }

    set plane(face: visual.Face) {
        const solidRef = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                this.origin = new THREE.Vector3(...info.value.centroid);
                this.normal = new THREE.Vector3(...info.value.normalAtCentroid).normalize();
            }
        }
    }

    async calculate() {
        const { origin, normal, move, _models: models } = this;
        if (origin === undefined || normal === undefined) throw new NoOpError();

        const offset = origin.clone().add(normal.clone().multiplyScalar(move));
        const result: gk.Item[] = [];
        for (const model of models) {
            if ((model as unknown) instanceof HandleRef) {
                const ref = model as unknown as HandleRef;
                const kernel = getKernel();
                const mirroredRef = await getKernelQueue().enqueue(() => {
                    const res = kernel.solids.mirrorHandle({
                        handle: ref.raw,
                        planeOrigin: [offset.x, offset.y, offset.z],
                        planeNormal: [normal.x, normal.y, normal.z],
                    });
                    if (!res.ok) throw new Error(res.error.message);
                    return new HandleRef(res.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                });
                result.push(mirroredRef as unknown as gk.Item);
                continue;
            }
            throw new Error("SMLib handle required for MirrorFactory");
        }

        return result;
    }
}

export class SymmetryFactory extends GeometryFactory {
    origin = new THREE.Vector3();
    shouldCut = true;
    shouldUnion = false;
    move = 0;

    quaternion = new THREE.Quaternion().setFromUnitVectors(Z, X);

    get normal() {
        return Z.clone().applyQuaternion(this.quaternion);
    }
    set normal(normal: THREE.Vector3) {
        normal = normal.clone().normalize();
        Z.set(0, 0, -1);
        this.quaternion.setFromUnitVectors(Z, normal);
    }

    private model!: gk.Solid;
    private _solid!: visual.Solid;
    get solid(): visual.Solid { return this._solid }
    set solid(solid: visual.Solid | gk.Solid) {
        if (solid instanceof visual.Solid) {
            this._solid = solid;
            this.model = this.db.lookup(solid);
        } else {
            this.model = solid;
        }
    }

    set plane(face: visual.Face) {
        const solidRef = this.db.lookupHandle?.(face.parentItem) ?? (this.db.lookup(face.parentItem) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                this.origin = new THREE.Vector3(...info.value.centroid);
                const normal = new THREE.Vector3(...info.value.normalAtCentroid).normalize().negate();
                this.quaternion.setFromUnitVectors(Z, normal);
            }
        }
    }

    private get symmetryPlane() {
        const { origin, quaternion, move } = this;
        const offsetOrigin = new THREE.Vector3(0, 0, move / 2).applyQuaternion(quaternion).add(origin);
        const keepNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion).normalize();
        return { offsetOrigin, keepNormal };
    }

    private clipSolidToHalfSpace(solidHandle: RawHandle, offsetOrigin: THREE.Vector3, keepNormal: THREE.Vector3): RawHandle {
        const kernel = getKernel();
        const bboxRes = kernel.queries.getBoundingBox(solidHandle);
        if (!bboxRes.ok) {
            const cloned = kernel.lifecycle.cloneHandle(solidHandle);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return cloned.value;
        }
        const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
        const corners = [
            [minX, minY, minZ], [maxX, minY, minZ], [minX, maxY, minZ], [maxX, maxY, minZ],
            [minX, minY, maxZ], [maxX, minY, maxZ], [minX, maxY, maxZ], [maxX, maxY, maxZ],
        ];
        let minDot = Infinity;
        let maxDot = -Infinity;
        for (const [cx, cy, cz] of corners) {
            const d = (cx - offsetOrigin.x) * keepNormal.x +
                      (cy - offsetOrigin.y) * keepNormal.y +
                      (cz - offsetOrigin.z) * keepNormal.z;
            if (d < minDot) minDot = d;
            if (d > maxDot) maxDot = d;
        }
        // If solid lies entirely on one side of the plane, cut has no effect
        if (minDot >= -1e-4 || maxDot <= 1e-4) {
            const cloned = kernel.lifecycle.cloneHandle(solidHandle);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return cloned.value;
        }

        // SmPlaneCutter removes the +normal side and retains the -normal side,
        // so pass -keepNormal to retain the keepNormal half-space natively.
        const cutRes = kernel.solids.cutBrep({
            target: solidHandle,
            planeOrigin: [offsetOrigin.x, offsetOrigin.y, offsetOrigin.z],
            planeNormal: [-keepNormal.x, -keepNormal.y, -keepNormal.z],
            removeCutPortions: true,
        });
        if (!cutRes.ok) {
            const cloned = kernel.lifecycle.cloneHandle(solidHandle);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return cloned.value;
        }
        return cutRes.value.handle;
    }

    async calculate() {
        const { shouldCut, shouldUnion, model } = this;
        if ((model as unknown) instanceof HandleRef) {
            const solidRef = model as unknown as HandleRef;
            const { offsetOrigin, keepNormal } = this.symmetryPlane;
            const kernel = getKernel();
            return getKernelQueue().enqueue(() => {
                const cutHandle = shouldCut
                    ? this.clipSolidToHalfSpace(solidRef.raw, offsetOrigin, keepNormal)
                    : (() => {
                        const c = kernel.lifecycle.cloneHandle(solidRef.raw);
                        if (!c.ok) throw new Error(c.error.message);
                        return c.value;
                    })();
                const mirRes = kernel.solids.mirrorHandle({
                    handle: cutHandle,
                    planeOrigin: [offsetOrigin.x, offsetOrigin.y, offsetOrigin.z],
                    planeNormal: [keepNormal.x, keepNormal.y, keepNormal.z],
                });
                if (!mirRes.ok) {
                    kernel.lifecycle.disposeHandle(cutHandle);
                    throw new Error(mirRes.error.message);
                }
                const mirroredHandle = mirRes.value.handle;

                if (!shouldCut && !shouldUnion) {
                    kernel.lifecycle.disposeHandle(cutHandle);
                    return [new HandleRef(mirroredHandle, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Solid];
                }
                if (shouldCut && !shouldUnion) {
                    return [
                        new HandleRef(cutHandle, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Solid,
                        new HandleRef(mirroredHandle, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Solid,
                    ];
                }
                const unionRes = kernel.solids.booleanUnion({
                    target: cutHandle,
                    tools: [mirroredHandle],
                });
                kernel.lifecycle.disposeHandle(cutHandle);
                kernel.lifecycle.disposeHandle(mirroredHandle);
                if (!unionRes.ok) throw new Error(unionRes.error.message);
                return [new HandleRef(unionRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.Solid];
            });
        }
        throw new Error("SMLib handle required for SymmetryFactory");
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        return [];
    }

    get shouldHideOriginalItemDuringUpdate(): boolean {
        return this.shouldCut || this.shouldUnion;
    }

    get shouldRemoveOriginalItemOnCommit(): boolean {
        return this.shouldCut || this.shouldUnion;
    }

    async doUpdate(abortEarly: () => boolean) {
        const { solid, model } = this;
        if ((model as unknown) instanceof HandleRef) {
            const solidRef = model as unknown as HandleRef;
            const { offsetOrigin, keepNormal } = this.symmetryPlane;
            const kernel = getKernel();
            try {
                const previewRef = await getKernelQueue().enqueue(() => {
                    const cutHandle = this.shouldCut
                        ? this.clipSolidToHalfSpace(solidRef.raw, offsetOrigin, keepNormal)
                        : (() => {
                            const c = kernel.lifecycle.cloneHandle(solidRef.raw);
                            if (!c.ok) throw new Error(c.error.message);
                            return c.value;
                        })();
                    const mirRes = kernel.solids.mirrorHandle({
                        handle: cutHandle,
                        planeOrigin: [offsetOrigin.x, offsetOrigin.y, offsetOrigin.z],
                        planeNormal: [keepNormal.x, keepNormal.y, keepNormal.z],
                    });
                    if (!mirRes.ok) {
                        kernel.lifecycle.disposeHandle(cutHandle);
                        throw new Error(mirRes.error.message);
                    }
                    const unionRes = kernel.solids.booleanUnion({
                        target: cutHandle,
                        tools: [mirRes.value.handle],
                    });
                    kernel.lifecycle.disposeHandle(cutHandle);
                    kernel.lifecycle.disposeHandle(mirRes.value.handle);
                    if (!unionRes.ok) throw new Error(unionRes.error.message);
                    return new HandleRef(unionRes.value.handle, (h) => { kernel.lifecycle.disposeHandle(h); });
                });
                const temp = await this.db.replaceWithTemporaryItem(solid, previewRef as unknown as gk.Solid);
                this.cleanupTemps();
                return this.temps = this.showTemps([temp]);
            } catch {
                this.cleanupTemps();
                return [];
            }
        }

        return [];
    }

    get originalItem() { return this.solid }

    toJSON() {
        return {
            dataType: 'SymmetryFactory',
            params: {
                origin: this.origin,
                move: this.move,
                quaternion: this.quaternion,
                shouldCut: this.shouldCut,
                shouldUnion: this.shouldUnion,
            },
        }
    }

    fromJSON(json: any) {
        const origin = new THREE.Vector3();
        Object.assign(origin, json.origin);
        const quaternion = new THREE.Quaternion();
        Object.assign(quaternion, json.quaternion);
        this.origin = origin;
        this.move = json.move;
        this.quaternion = quaternion;
        this.shouldCut = json.shouldCut;
        this.shouldUnion = json.shouldUnion;
    }
}

export class MultiSymmetryFactory extends MultiGeometryFactory<SymmetryFactory> implements MirrorParams {
    get items() { return this.solids }
    private _solids!: visual.Solid[];
    get solids() { return this._solids }
    set solids(solids: visual.Solid[]) {
        this._solids = solids;
        const factories = [];
        for (const solid of solids) {
            const factory = new SymmetryFactory(this.db, this.materials, this.signals);
            factory.solid = solid;
            factories.push(factory);
        }
        this.factories = factories;
    }

    @delegate.get normal!: THREE.Vector3;
    @delegate.get origin!: THREE.Vector3;

    @delegate move!: number;
    @delegate.default(true) shouldCut!: boolean;
    @delegate.default(false) shouldUnion!: boolean;
    @delegate quaternion!: THREE.Quaternion;
    @delegate plane!: visual.Face;

    get shouldHideOriginalItemDuringUpdate() { return this.shouldCut || this.shouldUnion }
    get shouldRemoveOriginalItemOnCommit() { return this.shouldCut || this.shouldUnion }
}

const mesh_blue = new THREE.MeshBasicMaterial();
mesh_blue.color.setHex(0x0000ff);
mesh_blue.opacity = 0.1;
mesh_blue.transparent = true;
mesh_blue.fog = false;
mesh_blue.polygonOffset = true;
mesh_blue.polygonOffsetFactor = 0.1;
mesh_blue.polygonOffsetUnits = 1;

const phantom_blue: MaterialOverride = {
    mesh: mesh_blue
}
