import type {
    CreateBoxParams,
    CreateConeParams,
    CreateCylinderParams,
    CreateSphereParams,
    CreateTorusParams,
    IKernelPrimitives,
} from '../interfaces';
import type { KernelResult, RawHandle, Vec3 } from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibPrimitives implements IKernelPrimitives {
    constructor(private readonly binding: SmlibNativeBinding) {}

    createBox(params: CreateBoxParams): KernelResult<RawHandle> {
        return this.binding.createBox(params);
    }

    createSphere(params: CreateSphereParams): KernelResult<RawHandle> {
        return this.binding.createSphere(params);
    }

    createCylinder(params: CreateCylinderParams): KernelResult<RawHandle> {
        return this.binding.createCylinder(params);
    }

    createCone(params: CreateConeParams): KernelResult<RawHandle> {
        return this.binding.createCone(params);
    }

    createTorus(params: CreateTorusParams): KernelResult<RawHandle> {
        return this.binding.createTorus(params);
    }

    createBoxFromCorners(params: { readonly p1: Vec3; readonly p2: Vec3; readonly p3: Vec3; readonly p4: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createBoxFromCorners(params);
    }

    createCylinderFromPoints(params: { readonly baseCenter: Vec3; readonly radiusPoint: Vec3; readonly heightPoint: Vec3 }): KernelResult<RawHandle> {
        return this.binding.createCylinderFromPoints(params);
    }
}
