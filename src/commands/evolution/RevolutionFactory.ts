import * as THREE from "three";
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { point2point, unit, vec2vec } from '../../util/Conversion';
import { SweepFactory, SweptParams } from "./SweepFactory";

export interface RevolutionParams extends SweptParams {
    origin: THREE.Vector3;
    axis: THREE.Vector3;

    side1: number;
    side2: number;

    shape: Shape;
}

export enum Shape { Torus = 0, Sphere = 1 }

export class RevolutionFactory extends SweepFactory implements RevolutionParams {
    origin!: THREE.Vector3;
    axis!: THREE.Vector3;

    side1 = 2 * Math.PI;
    side2 = 0;
    shape = Shape.Torus;

    async calculate() {
        const { origin, axis: direction, contours2d, curves3d, thickness1, thickness2, surface, side1: scalarValue1, side2: scalarValue2, shape } = this;

        if (this.kernelProfileHandle !== undefined) {
            const profileRef = this.kernelProfileHandle;
            const faceId = this.kernelFaceId;
            const totalAngle = scalarValue1 + scalarValue2;
            const kernel = getKernel();
            const solidRef = await getKernelQueue().enqueue(() => {
                const revRes = kernel.solids.revolve({
                    profileHandle: profileRef.raw,
                    faceId,
                    axisOrigin: [origin.x, origin.y, origin.z],
                    axisDir: [direction.x, direction.y, direction.z],
                    angleRad: totalAngle,
                    capEnds: true,
                });
                if (!revRes.ok) throw new Error(revRes.error.message);
                let currentHandle = revRes.value.handle;
                const thick = Math.max(thickness1, thickness2);
                if (thick > 1e-9) {
                    const offRes = kernel.solids.offsetBrep({
                        handle: currentHandle,
                        distance: thick,
                    });
                    if (offRes.ok) {
                        kernel.lifecycle.disposeHandle(currentHandle);
                        currentHandle = offRes.value.handle;
                    }
                }
                return new HandleRef(currentHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return solidRef as unknown as gk.Solid;
        }

        const { names } = this;
        const sweptData = contours2d.length > 0
            ? new gk.SweptData(surface, contours2d)
            : new gk.SweptData(curves3d[0]);

        const ns = [new gk.SNameMaker(0, gk.ESides.SidePlus, 0)];

        const axis = new gk.Axis3D(point2point(origin), vec2vec(direction, 1));
        const params = new gk.RevolutionValues();
        params.shellClosed = true;
        params.thickness1 = unit(thickness1);
        params.thickness2 = unit(thickness2);
        params.shape = shape;

        const { side1, side2 } = params;
        side1.way = gk.SweptWay.scalarValue;
        side1.scalarValue = scalarValue1;

        side2.way = gk.SweptWay.scalarValue;
        side2.scalarValue = scalarValue2;
        params.side1 = side1;
        params.side2 = side2;

        return gk.ActionSolid.RevolutionSolid_async(sweptData, axis, params, names, ns);
    }
}
