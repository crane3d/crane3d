import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { PlanarRegionExtractor } from '../../kernel/geometry2d/PlanarRegionExtractor';
import { GeometryFactory } from '../../command/GeometryFactory';
import { curve3d2curve2d, normalizePlacement } from '../../util/Conversion';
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
                if (!res.ok) throw new Error(res.error.message);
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

        const curves = [];
        let hint = new gk.Placement3D();
        for (const contour of this.contours) {
            const inst = this.db.lookup(contour);
            const item = inst.GetSpaceItem()!;

            const curve = item.Cast<gk.Curve3D>(gk.SpaceType.Curve3D);
            const { curve: curve2d, placement } = curve3d2curve2d(curve, hint)!;
            hint = placement;
            normalizePlacement(curve2d, placement, new Set([hint]));
            curves.push(curve2d);
        }

        const { contours } = gk.ContourGraph.OuterContoursBuilder(curves);
        const regions = gk.ActionRegion.GetCorrectRegions(contours, false);
        return [...regions].map(r => new gk.PlaneInstance(r, hint));
    }
}
