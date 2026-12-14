import type { IKernelTessellation } from '../interfaces';
import type { KernelMeshData, KernelResult, RawHandle, TessellationOptions } from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibTessellation implements IKernelTessellation {
    constructor(private readonly binding: SmlibNativeBinding) {}

    tessellate(handle: RawHandle, options: TessellationOptions): KernelResult<KernelMeshData> {
        return this.binding.tessellate(handle, options);
    }
}
