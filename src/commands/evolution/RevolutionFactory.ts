import { KernelOperationError } from '../../command/GeometryFactory';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3Like } from '../../kernel/index';
import { SweepFactory, SweptParams } from "./SweepFactory";

export interface RevolutionParams extends SweptParams {
    origin: Vec3Like;
    axis: Vec3Like;

    side1: number;
    side2: number;

    shape: Shape;
}

export enum Shape { Torus = 0, Sphere = 1 }

export class RevolutionFactory extends SweepFactory implements RevolutionParams {
    origin!: Vec3Like;
    axis!: Vec3Like;

    side1 = 2 * Math.PI;
    side2 = 0;
    shape = Shape.Torus;

    async calculate() {
        const { origin, axis: direction, thickness1, thickness2, side1: scalarValue1, side2: scalarValue2 } = this;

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
                if (!revRes.ok) throw new KernelOperationError(revRes.error.message, revRes.error.code);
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

        throw new Error('RevolutionFactory: profile missing SMLib HandleRef');
    }
}
