import * as gk from '../../kernel/kernel';
import * as visual from '../../visual_model/VisualModel';
import { normalizeCurve } from '../../util/Conversion';
import { GeometryFactory } from '../../command/GeometryFactory';

export default class JoinCurvesFactory extends GeometryFactory {
    private curves = new Array<visual.SpaceInstance<visual.Curve3D>>();
    private models = new Array<gk.Curve3D>();

    push(curve: visual.SpaceInstance<visual.Curve3D> | gk.SpaceInstance) {
        if (curve instanceof visual.SpaceInstance) {
            this.curves.push(curve);
            const spaceItem = this.db.lookup(curve).GetSpaceItem()!;
            this.models.push(spaceItem.Cast<gk.Curve3D>(gk.SpaceType.Curve3D));
        } else {
            this.models.push(curve.GetSpaceItem()!.Cast<gk.Curve3D>(gk.SpaceType.Curve3D));
        }
    }

    async calculate(): Promise<gk.SpaceInstance[]> {
        const { models } = this;
        if (models.length < 2) throw new Error("not enough curves");

        const contours = gk.ActionCurve3D.CreateContours(models, 10);
        const promises = [];
        for (const contour of contours) {
            promises.push(normalizeCurve(contour));
        }
        const normalized = await Promise.all(promises);
        const result = [];
        for (const contour of normalized) {
            result.push(new gk.SpaceInstance(contour));
        }
        return result;
    }

    get originalItem() { return this.curves }
}
