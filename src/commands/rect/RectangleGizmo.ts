import * as THREE from "three";
import type { Mat4Like } from "../../kernel/math";
import { Mode } from "../../command/AbstractGizmo";
import { CompositeGizmo } from "../../command/CompositeGizmo";
import { DistanceGizmo } from "../../command/MiniGizmos";
import { CancellablePromise } from "../../util/CancellablePromise";
import { EditRectangleParams } from "./RectangleFactory";

const x = new THREE.Vector3();
const y = new THREE.Vector3();
const z = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

export class EditRectangleGizmo extends CompositeGizmo<EditRectangleParams> {
    private readonly widthGizmo = new ExtrudeDistanceGizmo("rectangle:width", this.editor);
    private readonly lengthGizmo = new ExtrudeDistanceGizmo("rectangle:length", this.editor);

    basis!: Mat4Like;

    protected prepare(mode: Mode) {
        const { widthGizmo, lengthGizmo,  params, basis } = this;
        const e = basis.elements;
        x.set(e[0], e[1], e[2]);
        y.set(e[4], e[5], e[6]);
        z.set(e[8], e[9], e[10]);

        widthGizmo.relativeScale.setScalar(0.8);
        lengthGizmo.relativeScale.setScalar(0.8);

        widthGizmo.value = params.width;
        widthGizmo.quaternion.setFromUnitVectors(Y, x);
        lengthGizmo.value = params.length
        lengthGizmo.quaternion.setFromUnitVectors(Y, y);

        this.add(widthGizmo, lengthGizmo);
    }

    execute(cb: (params: EditRectangleParams) => void, finishFast: Mode = Mode.Persistent): CancellablePromise<void> {
        const { widthGizmo, lengthGizmo, params } = this;

        this.addGizmo(widthGizmo, width => {
            params.width = width;
        });

        this.addGizmo(lengthGizmo, length => {
            params.length = length;
        });

        return super.execute(cb, finishFast);
    }

    get shouldRescaleOnZoom() { return false }

    render(params: EditRectangleParams) {
        this.widthGizmo.value = params.width;
        this.lengthGizmo.value = params.length;
    }
}

class ExtrudeDistanceGizmo extends DistanceGizmo {
    protected override minShaft = 0;
    onInterrupt(cb: (radius: number) => void) {
        this.state.push();
    }
}
