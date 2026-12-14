import type { IKernelIO } from '../interfaces';
import type { KernelResult, RawHandle } from '../types';
import type { SmlibNativeBinding } from './binding';

export class SmlibIO implements IKernelIO {
    constructor(private readonly binding: SmlibNativeBinding) {}

    serializeToSmb(handle: RawHandle): KernelResult<Uint8Array> {
        return this.binding.serializeToSmb(handle);
    }

    deserializeFromSmb(data: Uint8Array): KernelResult<RawHandle> {
        return this.binding.deserializeFromSmb(data);
    }
}
