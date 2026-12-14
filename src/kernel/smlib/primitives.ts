import type {
    CreateBoxParams,
    CreateConeParams,
    CreateCylinderParams,
    CreateSphereParams,
    CreateTorusParams,
    IKernelPrimitives,
} from '../interfaces';
import type { KernelResult, RawHandle } from '../types';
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
}
