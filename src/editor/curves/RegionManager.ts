import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef } from '../../kernel/index';
import { PlanarRegionExtractor } from '../../kernel/geometry2d/PlanarRegionExtractor';
import { isSamePlacement } from '../../util/Conversion';
import { GeometryDatabase } from '../GeometryDatabase';
import { PlanarCurveDatabase } from './PlanarCurveDatabase';
import * as visual from "../../visual_model/VisualModel";

export class RegionManager {
    constructor(
        private readonly db: GeometryDatabase,
        private readonly curves: PlanarCurveDatabase
    ) { }

    updatePlacement(placement: gk.Placement3D): Promise<void> {
        return this.db.queue.enqueue(async () => {
            this.removeOnPlacement(placement);

            const coplanarCurves = this.curves.findWithSamePlacement(placement);

            // NOTE: per kernel documentation, contours need to be turned into segments before calling
            // OuterContoursBuilder
            const decontour: gk.Curve[] = [];
            for (const curve of coplanarCurves) {
                if (curve.IsA() === gk.PlaneType.Contour) {
                    const contour = curve.Cast<gk.Contour>(gk.PlaneType.Contour);
                    for (let i = 0, l = contour.GetSegmentsCount(); i < l; i++) {
                        const segment = contour.GetSegment(i)!;
                        decontour.push(segment)
                    }
                } else {
                    decontour.push(curve);
                }
            }

            const { contours } = gk.ContourGraph.OuterContoursBuilder(decontour);

            const regions = gk.ActionRegion.GetCorrectRegions(contours, false);
            for (const region of regions) {
                this.db.addItem(new gk.PlaneInstance(region, placement), 'automatic');
            }
        });
    }

    private removeOnPlacement(placement: gk.Placement3D) {
        const oldRegions = this.db.find(visual.PlaneInstance, true);
        for (const { model, view } of oldRegions) {
            const p = model.GetPlacement();
            if (isSamePlacement(p, placement)) {
                this.db.removeItem(view, 'automatic');
            }
        }
    }

    async updateKernelRegions(): Promise<number> {
        const curveRefs = this.curves.getKernelCurveHandles();
        if (curveRefs.length === 0) return 0;
        const kernel = getKernel();
        const extractor = new PlanarRegionExtractor(kernel);
        const res = extractor.extractRegions(curveRefs.map(h => h.raw), { buildBreps: true });
        if (!res.ok) return 0;
        let added = 0;
        for (const desc of res.value) {
            if (desc.brepHandle) {
                const ref = new HandleRef(desc.brepHandle, (h) => { kernel.lifecycle.disposeHandle(h); });
                await this.db.addItem(ref as unknown as gk.Item, 'automatic');
                added++;
            }
        }
        return added;
    }
}
