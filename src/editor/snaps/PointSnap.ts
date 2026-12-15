import * as THREE from "three";
import { type Vec3Like } from "../../kernel/types";
import { Z } from "../../util/Constants";
import { AxisSnap } from "./AxisSnap";
import { Snap } from "./Snap";


export class PointSnap extends Snap {
    readonly position: THREE.Vector3;
    protected readonly normal: THREE.Vector3;

    constructor(readonly name?: string, position: Vec3Like = new THREE.Vector3(), normal: Vec3Like = Z) {
        super();
        this.position = new THREE.Vector3(position.x, position.y, position.z);
        this.normal = new THREE.Vector3(normal.x, normal.y, normal.z);
    }

    project(point: THREE.Vector3) {
        const position = this.position;
        const orientation = new THREE.Quaternion().setFromUnitVectors(Z, this.normal);
        return { position, orientation };
    }

    axes(axisSnaps: Iterable<AxisSnap>) {
        const o = this.position.clone();
        const result = [];
        for (const snap of axisSnaps) {
            result.push(snap.move(o));
        }

        return result;
    }

    isValid(pt: THREE.Vector3): boolean {
        return this.position.manhattanDistanceTo(pt) < 10e-6;
    }
}
