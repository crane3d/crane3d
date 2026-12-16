import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { PlanarRegionExtractor } from '../../kernel/geometry2d/PlanarRegionExtractor';
import { GeometryFactory, KernelOperationError } from '../../command/GeometryFactory';
import * as visual from '../../visual_model/VisualModel';

export class RegionFactory extends GeometryFactory {
    contours = new Array<visual.SpaceInstance<visual.Curve3D>>();

    async calculate() {
        const kernelRefs: HandleRef[] = [];
        let allKernel = this.contours.length > 0;
        for (const contour of this.contours) {
            const h = this.db.lookupHandle?.(contour);
            if (h !== undefined) kernelRefs.push(h);
            else { allKernel = false; break; }
        }

        if (allKernel && kernelRefs.length > 0) {
            const kernel = getKernel();
            const refs = await getKernelQueue().enqueue(() => {
                const extractor = new PlanarRegionExtractor(kernel);
                const res = extractor.extractRegions(kernelRefs.map(h => h.raw), { buildBreps: true });
                if (!res.ok) throw new KernelOperationError(res.error.message, res.error.code);
                const out: HandleRef[] = [];
                for (const desc of res.value) {
                    if (desc.brepHandle) {
                        out.push(new HandleRef(desc.brepHandle, (h) => { kernel.lifecycle.disposeHandle(h); }));
                    }
                }
                return out;
            });
            return refs as unknown as gk.PlaneInstance[];
        }

        return [];
    }
}
