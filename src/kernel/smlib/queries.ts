import type { IKernelQueries } from '../interfaces';
import type {
    BoundingBox3,
    KernelEdgeInfo,
    KernelFaceInfo,
    KernelMassProperties,
    KernelResult,
    RawHandle,
} from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibQueries implements IKernelQueries {
    constructor(private readonly binding: SmlibNativeBinding) {}

    computeMassProperties(handle: RawHandle): KernelResult<KernelMassProperties> {
        return this.binding.computeMassProperties(handle);
    }

    getBoundingBox(handle: RawHandle): KernelResult<BoundingBox3> {
        return this.binding.getBoundingBox(handle);
    }

    getFaceInfo(handle: RawHandle, faceId: number): KernelResult<KernelFaceInfo> {
        return this.binding.getFaceInfo(handle, faceId);
    }

    getEdgeInfo(handle: RawHandle, edgeId: number): KernelResult<KernelEdgeInfo> {
        return this.binding.getEdgeInfo(handle, edgeId);
    }
}
