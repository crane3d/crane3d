import * as THREE from "three";
import { CancellablePromise } from "../../util/CancellablePromise";
import { Mode } from "../../command/AbstractGizmo";
import { CompositeGizmo } from "../../command/CompositeGizmo";
import { FilletMagnitudeGizmo } from "../fillet/FilletGizmo";
import { AngleGizmo } from "../../command/MiniGizmos";
import { SpiralParams } from "./SpiralFactory";
import { ExtrudeDistanceGizmo } from "../extrude/ExtrudeGizmo";

const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);

export class SpiralGizmo extends CompositeGizmo<SpiralParams> {
    private readonly angleGizmo = new SpiralAngleGizmo("spiral:angle", this.editor);
    private readonly lengthGizmo = new ExtrudeDistanceGizmo("spiral:length", this.editor);
    private readonly radiusGizmo = new FilletMagnitudeGizmo("spiral:radius", this.editor);

    protected prepare(mode: Mode) {
        const { angleGizmo, lengthGizmo, radiusGizmo, params } = this;
        const { p2, p1, radius } = params;

        const v1 = new THREE.Vector3(p1.x, p1.y, p1.z);
        const v2 = new THREE.Vector3(p2.x, p2.y, p2.z);
        const axis = new THREE.Vector3().copy(v2).sub(v1);

        lengthGizmo.position.copy(v1);
        const quat = new THREE.Quaternion();
        lengthGizmo.value = v2.distanceTo(v1);
        axis.normalize();
        quat.setFromUnitVectors(Y, axis);
        lengthGizmo.quaternion.copy(quat);
        lengthGizmo.relativeScale.setScalar(0.8);

        radiusGizmo.position.copy(v1);
        quat.setFromUnitVectors(X, axis);
        radiusGizmo.quaternion.copy(quat);
        radiusGizmo.relativeScale.setScalar(0.8);
        radiusGizmo.value = radius;

        lengthGizmo.tip.add(angleGizmo);
        angleGizmo.relativeScale.setScalar(0.3);

        this.add(lengthGizmo, radiusGizmo);
    }

    execute(cb: (params: SpiralParams) => void): CancellablePromise<void> {
        const { angleGizmo, lengthGizmo, radiusGizmo, params } = this;
        const { p2, p1 } = params;

        const v1 = new THREE.Vector3(p1.x, p1.y, p1.z);
        const v2 = new THREE.Vector3(p2.x, p2.y, p2.z);
        const axis = new THREE.Vector3().copy(v2).sub(v1).normalize();

        this.addGizmo(angleGizmo, angle => {
            params.angle = angle;
            cb(params);
        });
        this.addGizmo(lengthGizmo, length => {
            const next = axis.clone().multiplyScalar(length).add(v1);
            params.p2 = { x: next.x, y: next.y, z: next.z };
            cb(params);
        });
        this.addGizmo(radiusGizmo, radius => {
            params.radius = radius;
            cb(params);
        });

        return super.execute(cb, Mode.Persistent);
    }

    get shouldRescaleOnZoom() { return false }
}

class SpiralAngleGizmo extends AngleGizmo {
    onInterrupt(cb: (radius: number) => void) {
        this.state.push();
    }
}