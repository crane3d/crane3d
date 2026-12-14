import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef } from '../../kernel/index';
import { PlanarRegionExtractor } from '../../kernel/geometry2d/PlanarRegionExtractor';
import { GeometryDatabase } from '../GeometryDatabase';
import { PlanarCurveDatabase } from './PlanarCurveDatabase';
import * as visual from "../../visual_model/VisualModel";

export class RegionManager {
    constructor(
        private readonly db: GeometryDatabase,
        private readonly curves: PlanarCurveDatabase
    ) { }

    updatePlacement(_placement: gk.Placement3D): Promise<void> {
        return this.db.queue.enqueue(async () => {
            const oldRegions = this.db.find(visual.PlaneInstance, true);
            for (const { view } of oldRegions) {
                this.db.removeItem(view, 'automatic');
            }
            await this.updateKernelRegions();
        });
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
