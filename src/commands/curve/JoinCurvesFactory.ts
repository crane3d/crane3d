import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { normalizeCurve } from '../../util/Conversion';
import { GeometryFactory } from '../../command/GeometryFactory';

export default class JoinCurvesFactory extends GeometryFactory {
    private curves = new Array<visual.SpaceInstance<visual.Curve3D>>();
    private models = new Array<gk.Curve3D>();
    private kernelHandles = new Array<HandleRef>();

    push(curve: visual.SpaceInstance<visual.Curve3D> | gk.SpaceInstance) {
        if (curve instanceof visual.SpaceInstance) {
            this.curves.push(curve);
            const h = this.db.lookupHandle?.(curve);
            if (h !== undefined) {
                this.kernelHandles.push(h);
                return;
            }
            const spaceItem = this.db.lookup(curve).GetSpaceItem()!;
            this.models.push(spaceItem.Cast<gk.Curve3D>(gk.SpaceType.Curve3D));
        } else if ((curve as unknown) instanceof HandleRef) {
            this.kernelHandles.push(curve as unknown as HandleRef);
        } else {
            this.models.push(curve.GetSpaceItem()!.Cast<gk.Curve3D>(gk.SpaceType.Curve3D));
        }
    }

    async calculate(): Promise<gk.SpaceInstance[]> {
        if (this.kernelHandles.length > 0) {
            if (this.kernelHandles.length < 2) throw new Error("not enough curves");
            const kernel = getKernel();
            const joinedRef = await getKernelQueue().enqueue(() => {
                const res = kernel.curves.joinCurves({
                    handles: this.kernelHandles.map(h => h.raw),
                    tolerance: 1e-3,
                });
                if (!res.ok) throw new Error(res.error.message);
                return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
            });
            return [joinedRef as unknown as gk.SpaceInstance];
        }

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
