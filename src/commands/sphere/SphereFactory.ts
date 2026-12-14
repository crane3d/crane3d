import * as THREE from "three";
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
import { GeometryFactory, NoOpError, ValidationError } from '../../command/GeometryFactory';
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanFactory } from "../boolean/PossiblyBooleanFactory";

interface SphereParams {
    center: THREE.Vector3;
    radius: number;
}

export default class SphereFactory extends GeometryFactory implements SphereParams {
    center!: THREE.Vector3;
    radius!: number;

    async calculate(): Promise<HandleRef> {
        const { center, radius } = this;

        if (radius < 10e-6) throw new NoOpError();

        const kernel = getKernel();
        const queue = getKernelQueue();
        return queue.enqueue(() => {
            const res = kernel.primitives.createSphere({
                center: [center.x, center.y, center.z],
                radius,
            });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
        }, { channelId: 'preview:primitive' });
    }
}

export class PossiblyBooleanSphereFactory extends PossiblyBooleanFactory<SphereFactory> implements SphereParams {
    protected bool = new MultiBooleanFactory(this.db, this.materials, this.signals);
    protected fantom = new SphereFactory(this.db, this.materials, this.signals);

    get center() { return this.fantom.center }
    get radius() { return this.fantom.radius }

    set center(center: THREE.Vector3) { this.fantom.center = center }
    set radius(radius: number) { this.fantom.radius = radius }
}
