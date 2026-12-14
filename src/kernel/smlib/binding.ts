import path from 'path';
import type {
    BoundingBox3,
    HandleStats,
    KernelEdgeInfo,
    KernelFaceInfo,
    KernelMassProperties,
    KernelMeshData,
    KernelResult,
    Mat4,
    RawHandle,
    TessellationOptions,
} from '../types';
import type {
    CreateBoxParams,
    CreateConeParams,
    CreateCylinderParams,
    CreateSphereParams,
    CreateTorusParams,
} from '../interfaces';

export interface SmlibNativeBinding {
    initContext(): KernelResult<{ readonly version: string }>;
    disposeHandle(handle: RawHandle): KernelResult<boolean>;
    disposeAll(): KernelResult<void>;
    getHandleStats(): KernelResult<HandleStats>;
    createBox(params: CreateBoxParams): KernelResult<RawHandle>;
    createSphere(params: CreateSphereParams): KernelResult<RawHandle>;
    createCylinder(params: CreateCylinderParams): KernelResult<RawHandle>;
    createCone(params: CreateConeParams): KernelResult<RawHandle>;
    createTorus(params: CreateTorusParams): KernelResult<RawHandle>;
    tessellate(handle: RawHandle, options: TessellationOptions): KernelResult<KernelMeshData>;
    computeMassProperties(handle: RawHandle): KernelResult<KernelMassProperties>;
    getBoundingBox(handle: RawHandle): KernelResult<BoundingBox3>;
    getFaceInfo(handle: RawHandle, faceId: number): KernelResult<KernelFaceInfo>;
    getEdgeInfo(handle: RawHandle, edgeId: number): KernelResult<KernelEdgeInfo>;
    cloneHandle(handle: RawHandle): KernelResult<RawHandle>;
    transformHandle(handle: RawHandle, matrix: Mat4): KernelResult<RawHandle>;
}

let cachedBinding: SmlibNativeBinding | null = null;

export function loadSmlibBinding(): SmlibNativeBinding {
    if (cachedBinding !== null) {
        return cachedBinding;
    }

    const addonPath = path.resolve(__dirname, '../../../build/Release/smlib.node');
    cachedBinding = require(addonPath) as SmlibNativeBinding;
    return cachedBinding;
}
