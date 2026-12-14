import * as gk from '../../kernel/kernel';
import { GeometryFactory } from '../../command/GeometryFactory';
import { curve3d2curve2d, normalizePlacement } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';

export class RegionFactory extends GeometryFactory {
    contours = new Array<visual.SpaceInstance<visual.Curve3D>>();

    async calculate() {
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
