import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { toVec3, type QuatLike, type Vec3Like } from '../../kernel/types';
import { quatIdentity, v3ApplyQuat, v3Dist } from '../../kernel/math';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { CenterCircleFactory, Mode } from "../circle/CircleFactory";
import { V3_Z } from "../../kernel/math";

export class PolygonFactory extends GeometryFactory {
    mode = Mode.Horizontal;
    toggleMode() {
        this.mode = this.mode === Mode.Vertical ? Mode.Horizontal : Mode.Vertical;
    }

    center!: Vec3Like;
    p2!: Vec3Like;
    private _vertexCount = 5;
    orientation: QuatLike = quatIdentity();

    get vertexCount() { return this._vertexCount }
    set vertexCount(count: number) {
        this._vertexCount = Math.max(0, count);
    }

    async calculate() {
        const { center, p2, vertexCount, normal } = this;
        if (vertexCount < 3) throw new ValidationError("Polygon requires at least 3 vertices");
        const radius = v3Dist(center, p2);
        if (radius < 1e-6) throw new ValidationError("Polygon radius is too small");
        const [, , z] = CenterCircleFactory.orientHorizontalOrVertical(this.p2, this.center, normal, this.mode);

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createPolygonFromCenterPoint({
                center: toVec3(center),
                vertexPoint: toVec3(p2),
                normal: toVec3(z),
                sides: vertexCount,
                inscribed: true,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    private get normal(): Vec3Like {
        return v3ApplyQuat(V3_Z, this.orientation);
    }
}
