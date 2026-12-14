import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { delegate } from "../../command/FactoryBuilder";
import { GeometryFactory, NoOpError, PhantomInfo } from '../../command/GeometryFactory';
import { MultiGeometryFactory } from "../../command/MultiFactory";
import { MaterialOverride } from "../../editor/DatabaseLike";
import { composeMainName, point2point, vec2vec } from '../../util/Conversion';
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
        const model = this.db.lookupTopologyItem(face);
        const placement = model.GetControlPlacement();
        model.OrientPlacement(placement);
        placement.Normalize(); // FIXME: a kernel quirk? necessary with curved faces
        this.origin = point2point(placement.GetOrigin());
        this.normal = vec2vec(placement.GetAxisY(), 1);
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
            const transformed = model.Duplicate().Cast<gk.Item>(model.IsA());
            const mat = new gk.Matrix3D();
            mat.Symmetry(point2point(offset), vec2vec(normal, 1));
            transformed.Transform(mat)!;
            result.push(transformed);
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
        const model = this.db.lookupTopologyItem(face);
        const placement = model.GetControlPlacement();
        model.OrientPlacement(placement);
        placement.Normalize(); // FIXME: a kernel quirk? necessary with curved faces
        const normal = vec2vec(placement.GetAxisY(), -1);
        this.origin = point2point(model.Point(0.5, 0.5));
        this.quaternion.setFromUnitVectors(Z, normal);
    }

    private readonly X = new THREE.Vector3(1, 0, 0);
    private readonly Y = new THREE.Vector3(0, 1, 0);
    private readonly Z = new THREE.Vector3(0, 0, 1);

    private _names?: gk.SNameMaker;
    private get names() { return this._names ??= new gk.SNameMaker(composeMainName(gk.CreatorType.SymmetrySolid, this.db.version), gk.ESides.SideNone, 0); }

    private get symmetryPlane() {
        const { origin, quaternion, move } = this;
        const offsetOrigin = new THREE.Vector3(0, 0, move / 2).applyQuaternion(quaternion).add(origin);
        const keepNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion).normalize();
        return { offsetOrigin, keepNormal };
    }

    private clipSolidToHalfSpace(solidHandle: any, offsetOrigin: THREE.Vector3, keepNormal: THREE.Vector3) {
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
        // If solid lies entirely on the kept side (or entirely on the discarded side), cut has no effect
        if (minDot >= -1e-4 || maxDot <= 1e-4) {
            const cloned = kernel.lifecycle.cloneHandle(solidHandle);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return cloned.value;
        }
        const dx = maxX - minX;
        const dy = maxY - minY;
        const dz = maxZ - minZ;
        const extent = Math.max(Math.hypot(dx, dy, dz) * 4, 100);
        const ref = Math.abs(keepNormal.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        const xAxis = new THREE.Vector3().crossVectors(ref, keepNormal).normalize();

        const rectRes = kernel.curves.createRectangle({
            center: [offsetOrigin.x, offsetOrigin.y, offsetOrigin.z],
            normal: [keepNormal.x, keepNormal.y, keepNormal.z],
            xAxis: [xAxis.x, xAxis.y, xAxis.z],
            width: extent * 2,
            height: extent * 2,
        });
        if (!rectRes.ok) throw new Error(rectRes.error.message);
        const boxRes = kernel.solids.extrude({
            profileHandle: rectRes.value,
            direction: [-keepNormal.x, -keepNormal.y, -keepNormal.z],
            distance: extent,
            capEnds: true,
        });
        kernel.lifecycle.disposeHandle(rectRes.value);
        if (!boxRes.ok) throw new Error(boxRes.error.message);

        const subRes = kernel.solids.booleanSubtract({
            target: solidHandle,
            tools: [boxRes.value.handle],
        });
        kernel.lifecycle.disposeHandle(boxRes.value.handle);
        if (!subRes.ok) {
            const cloned = kernel.lifecycle.cloneHandle(solidHandle);
            if (!cloned.ok) throw new Error(cloned.error.message);
            return cloned.value;
        }
        return subRes.value.handle;
    }

    async beforeCalculate() {
        const { shouldCut, model, names } = this;
        const { params, mirrorPlacement } = this.shellCuttingParams;

        let original = model;
        let cutAndMirrored = model
        if (shouldCut) {
            try {
                const results = await gk.ActionSolid.SolidCutting_async(model, gk.CopyMode.Copy, params);
                cutAndMirrored = results[1] ?? results[0];
                original = cutAndMirrored;
            } catch (e) {
                console.info(e);
            }
        }
        cutAndMirrored = await gk.ActionSolid.MirrorSolid_async(cutAndMirrored, mirrorPlacement, names);

        return { cutAndMirrored, cut: original, mirrorPlacement };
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
        const { names } = this;

        const { cutAndMirrored, cut, mirrorPlacement } = await this.beforeCalculate();

        const mergeFlags = new gk.MergingFlags(true, true);

        if (shouldCut && shouldUnion) {
            try {
                return [await gk.ActionSolid.SymmetrySolid_async(model, gk.CopyMode.Copy, mirrorPlacement, names)];
            } catch (e) {
                const mirrored = await gk.ActionSolid.MirrorSolid_async(model, mirrorPlacement, names);
                const { result } = await gk.ActionSolid.UnionResult_async(mirrored, gk.CopyMode.Copy, [model], gk.CopyMode.Copy, gk.OperationType.Union, false, mergeFlags, names, false);
                return [result];
            }
        } else {
            if (!shouldCut && !shouldUnion) return [cutAndMirrored]; // actually, its just mirrored in this case
            else if (shouldCut && !shouldUnion) return [cut, cutAndMirrored];
            else if (!shouldCut && shouldUnion) {
                const { result: unioned } = await gk.ActionSolid.UnionResult_async(cutAndMirrored, gk.CopyMode.Copy, [cut], gk.CopyMode.Copy, gk.OperationType.Union, false, mergeFlags, names, false);
                return [unioned];
            }
            throw new Error("unreachable");
        }
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        if ((this.model as unknown) instanceof HandleRef) return [];
        const { cutAndMirrored } = await this.beforeCalculate();
        const material = phantom_blue;
        return [{ phantom: cutAndMirrored, material }];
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

        return this.db.optimization(solid, async () => {
            const { Z, params } = this.shellCuttingParams;
            try {
                let result = model;
                if (this.shouldCut) {
                    const results = await gk.ActionSolid.SolidCutting_async(model, gk.CopyMode.Copy, params);
                    result = results[1] ?? results[0];
                }

                const temp = await this.db.replaceWithTemporaryItem(solid, result);
                // TODO: this mirrored object isn't temporarily invisible. Have to eventually
                // investigate how it interacts with modifiers.
                const mirrored = temp.underlying.clone();
                mirrored.scale.reflect(Z.normalize());
                temp.underlying.add(mirrored);
                // mirrored.visible = true;

                this.cleanupTemps();
                return this.temps = this.showTemps([temp]);
            } catch {
                this.cleanupTemps();
                return [];
            }
        }, () => super.doUpdate(abortEarly));
    }

    private readonly offsetOrigin = new THREE.Vector3();
    get shellCuttingParams() {
        const { origin, quaternion, move, names } = this;
        const { offsetOrigin } = this;
        offsetOrigin.set(0, 0, move / 2).applyQuaternion(quaternion).add(origin);

        const point1 = new gk.CartPoint(0, -100_000);
        const point2 = new gk.CartPoint(0, 100_000);
        const line = gk.ActionCurve.Segment(point1, point2);

        const { X, Z } = this;
        X.set(1, 0, 0).applyQuaternion(quaternion);
        Z.set(0, 0, -1).applyQuaternion(quaternion);
        const z = vec2vec(Z, 1);
        const x = vec2vec(X, 1);
        const kernelOffsetOrigin = point2point(offsetOrigin);
        const cutPlacement = new gk.Placement3D(kernelOffsetOrigin, x, z, false);
        const mirrorPlacement = new gk.Placement3D(kernelOffsetOrigin, z, x, false);

        const contour = new gk.Contour([line], false);
        const direction = new gk.Vector3D(0, 0, 0);
        const flags = new gk.MergingFlags(true, true);
        const params = new gk.ShellCuttingParams(cutPlacement, contour, false, direction, flags, true, names);
        return { Z, mirrorPlacement, params };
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
