import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { derive } from "../../command/FactoryBuilder";
import { GeometryFactory, ValidationError } from "../../command/GeometryFactory";
import { composeMainName, point2point, unit, vec2vec } from '../../util/Conversion';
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
    orientation: THREE.Quaternion;
}

abstract class HoleFactory extends GeometryFactory implements HoleParams {
    placeAngle = 0;
    azimuthAngle = 0;

    protected _solid!: { view: visual.Solid, model: gk.Solid };
    @derive(visual.Solid) get solid(): visual.Solid { throw '' }
    set solid(solid: visual.Solid | gk.Solid) { }

    private _names?: gk.SNameMaker;
    protected get names(): gk.SNameMaker {
        if (!this._names) this._names = new gk.SNameMaker(composeMainName(gk.CreatorType.HoleSolid, this.db.version), gk.ESides.SideNone, 0);
        return this._names;
    }

    abstract get params(): { params: gk.HoleValues, placement: gk.Placement3D };

    async calculate() {
        if ((this._solid?.model as unknown) instanceof HandleRef) {
            return this.calculateKernel(this._solid.model as unknown as HandleRef);
        }
        const { _solid: { model: solid }, params: { params, placement }, names } = this;
        const result = gk.ActionSolid.HoleSolid(solid, gk.CopyMode.Copy, placement, params, names);
        if (result === null) throw new ValidationError();
        return result;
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

    p1!: THREE.Vector3;
    p2!: THREE.Vector3;

    width = 0.5;
    depth = 0.1;
    floorRadius = 0.5;
    tailAngle = 1;
    bottomWidth = 0.5;
    bottomDepth = 0.5;
    type = gk.SlotType.Rectangular;
    orientation!: THREE.Quaternion;

    get tailAngleDegrees() { return THREE.MathUtils.radToDeg(this.tailAngle) }
    set tailAngleDegrees(degrees: number) {
        this.tailAngle = THREE.MathUtils.degToRad(degrees);
    }


    private readonly midpoint = new THREE.Vector3();
    private readonly y = new THREE.Vector3();
    private readonly z = new THREE.Vector3();
    get params(): { params: gk.SlotValues, placement: gk.Placement3D } {
        const { _solid: { model: solid }, _face: { model: face }, p1, p2 } = this;
        const { width, depth, floorRadius, tailAngle, bottomWidth, bottomDepth, orientation, type } = this;
        const { midpoint, y, z } = this;

        z.set(0, 0, 1).applyQuaternion(orientation).normalize();
        midpoint.copy(p1);
        y.subVectors(p2, p1).normalize();
        const placement = new gk.Placement3D();
        placement.InitYZ(point2point(p1), vec2vec(y, 1), vec2vec(z, 1));

        const params = new gk.SlotValues();
        params.length = unit(p1.distanceTo(p2) * 2);
        params.width = unit(width);
        params.depth = unit(depth);
        params.floorRadius = unit(floorRadius);
        params.tailAngle = tailAngle;
        params.bottomWidth = unit(bottomWidth);
        params.bottomDepth = unit(bottomDepth);
        params.type = type;
        params.SetSurface(face.GetSurface().GetSurface());

        return { params, placement }
    }

    protected override async calculateKernel(solidRef: HandleRef): Promise<gk.Solid> {
        const kernel = getKernel();
        const { p1, p2, width, depth, floorRadius, orientation } = this;
        let normal = new THREE.Vector3(0, 0, 1).applyQuaternion(orientation).normalize();
        const faceView = this._face?.view;
        if (faceView !== undefined) {
            const faceInfo = kernel.queries.getFaceInfo(solidRef.raw, faceView.index);
            if (faceInfo.ok) {
                const fn = faceInfo.value.normalAtCentroid;
                normal = new THREE.Vector3(fn[0], fn[1], fn[2]).normalize();
            }
        }
        const yDir = p2.clone().sub(p1);
        const halfLen = yDir.length();
        const slotLen = Math.max(1e-4, halfLen * 2);
        const slotWidth = Math.max(1e-4, width);
        const slotDepth = Math.max(1e-4, depth);
        const yAxis = halfLen > 1e-9 ? yDir.normalize() : new THREE.Vector3(0, 1, 0);
        const xAxis = new THREE.Vector3().crossVectors(yAxis, normal).normalize();

        const resRef = await getKernelQueue().enqueue(() => {
            // Create slot profile rectangle at p1, shifted slightly outward along outward face normal for clean boolean subtract
            const overlap = 1e-3;
            const center: [number, number, number] = [
                p1.x + normal.x * overlap,
                p1.y + normal.y * overlap,
                p1.z + normal.z * overlap,
            ];
            const rectRes = kernel.curves.createRectangle({
                center,
                normal: [normal.x, normal.y, normal.z],
                xAxis: [xAxis.x, xAxis.y, xAxis.z],
                width: slotWidth,
                height: slotLen,
            });
            if (!rectRes.ok) throw new Error(rectRes.error.message);
            const extRes = kernel.solids.extrude({
                profileHandle: rectRes.value,
                direction: [-normal.x, -normal.y, -normal.z],
                distance: slotDepth + overlap,
                capEnds: true,
            });
            kernel.lifecycle.disposeHandle(rectRes.value);
            if (!extRes.ok) throw new Error(extRes.error.message);

            const subRes = kernel.solids.booleanSubtract({
                target: solidRef.raw,
                tools: [extRes.value.handle],
            });
            kernel.lifecycle.disposeHandle(extRes.value.handle);
            if (!subRes.ok) throw new Error(subRes.error.message);

            let currentHandle = subRes.value.handle;
            if (floorRadius > 1e-6) {
                const effRadius = Math.min(floorRadius, slotDepth * 0.45, slotWidth * 0.45);
                if (effRadius > 1e-6) {
                    // Find interior bottom edges of the slot (at depth ~ slotDepth along -normal from p1)
                    const floorEdgeIds: number[] = [];
                    const changes = subRes.value.changes as { createdEdgeIds?: number[]; createdEdges?: number[] } | undefined;
                    const createdEdgeIds = changes?.createdEdgeIds ?? changes?.createdEdges ?? [];
                    for (const eid of createdEdgeIds) {
                        const einfo = kernel.queries.getEdgeInfo(currentHandle, eid);
                        if (!einfo.ok) continue;
                        const s = einfo.value.startPoint;
                        const e = einfo.value.endPoint;
                        const ds = -( (s[0] - p1.x) * normal.x + (s[1] - p1.y) * normal.y + (s[2] - p1.z) * normal.z );
                        const de = -( (e[0] - p1.x) * normal.x + (e[1] - p1.y) * normal.y + (e[2] - p1.z) * normal.z );
                        if (Math.abs(ds - slotDepth) < 1e-3 && Math.abs(de - slotDepth) < 1e-3) {
                            // Check edge is an interior slot wall-to-floor edge (at +/- slotWidth/2 along xAxis, parallel to yAxis)
                            const xs = (s[0] - p1.x) * xAxis.x + (s[1] - p1.y) * xAxis.y + (s[2] - p1.z) * xAxis.z;
                            const dir = new THREE.Vector3(e[0] - s[0], e[1] - s[1], e[2] - s[2]);
                            if (
                                Math.abs(Math.abs(xs) - slotWidth / 2) < 1e-3 &&
                                dir.length() > 1e-4 &&
                                Math.abs(dir.normalize().dot(yAxis)) > 0.99
                            ) {
                                floorEdgeIds.push(eid);
                            }
                        }
                    }
                    if (floorEdgeIds.length > 0) {
                        const filRes = kernel.solids.filletEdges({
                            handle: currentHandle,
                            edgeIds: floorEdgeIds,
                            radius: effRadius,
                        });
                        if (filRes.ok) {
                            kernel.lifecycle.disposeHandle(currentHandle);
                            currentHandle = filRes.value.handle;
                        }
                    }
                }
            }
            return new HandleRef(currentHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
        return resRef as unknown as gk.Solid;
    }
}
