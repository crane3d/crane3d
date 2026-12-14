import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { CenterCircleFactory, Mode } from "../circle/CircleFactory";
import { Z } from "../../util/Constants";

export class PolygonFactory extends GeometryFactory {
    mode = Mode.Horizontal;
    toggleMode() {
        this.mode = this.mode === Mode.Vertical ? Mode.Horizontal : Mode.Vertical;
    }

    center!: THREE.Vector3;
    p2!: THREE.Vector3;
    private _vertexCount = 5;
    orientation = new THREE.Quaternion();

    get vertexCount() { return this._vertexCount }
    set vertexCount(count: number) {
        this._vertexCount = Math.max(0, count);
    }

    async calculate() {
        const { center, p2, vertexCount, normal } = this;
        if (vertexCount < 3) throw new ValidationError("Polygon requires at least 3 vertices");
        const radius = center.distanceTo(p2);
        if (radius < 1e-6) throw new ValidationError("Polygon radius is too small");
        const [, , z] = CenterCircleFactory.orientHorizontalOrVertical(this.p2, this.center, normal, this.mode);

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createPolygon({
                center: [center.x, center.y, center.z],
                normal: [z.x, z.y, z.z],
                radius,
                sides: vertexCount,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        });
    }

    private readonly _normal = new THREE.Vector3();
    private get normal() {
        return this._normal.copy(Z).applyQuaternion(this.orientation);
    }
}
