import type { IKernel } from './interfaces';
import { KernelExecutionQueue } from './queue';
import { SmlibKernel } from './smlib';

export * from './types';
export { KernelNotMigratedError } from './compat-types';
export * from './interfaces';
export { KernelExecutionQueue, type EnqueueOptions } from './queue';
export { HandleRef, SmlibKernel, type HandleDisposer, type SmlibNativeBinding } from './smlib';
export { MockKernel } from './mock';

let activeKernel: IKernel | null = null;

export function getKernel(): IKernel {
    if (activeKernel === null) {
        activeKernel = new SmlibKernel();
    }
    return activeKernel;
}

export function setKernelForTesting(kernel: IKernel | null): void {
    activeKernel = kernel;
}

let activeQueue: KernelExecutionQueue | null = null;

export function getKernelQueue(): KernelExecutionQueue {
    if (activeQueue === null) {
        activeQueue = new KernelExecutionQueue();
    }
    return activeQueue;
}
