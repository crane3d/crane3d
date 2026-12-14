import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2";
import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef } from '../../kernel/index';
import { EditorLike, Mode } from "../../command/AbstractGizmo";
import { CompositeGizmo } from "../../command/CompositeGizmo";
import { AbstractAxisGizmo, AngleGizmo, AxisHelper, CompositeHelper, lineGeometry, MagnitudeStateMachine, NumberHelper, sphereGeometry } from "../../command/MiniGizmos";
import { CancellablePromise } from "../../util/CancellablePromise";
import { OffsetFaceParams } from "./OffsetFaceFactory";

export class OffsetFaceGizmo extends CompositeGizmo<OffsetFaceParams> {
    private readonly distance = new ExtrudeLikeGizmo("offset-face:distance", this.editor);
    private readonly angle = new AngleGizmo("offset-face:angle", this.editor, this.editor.gizmos.white);

    constructor(params: OffsetFaceParams, editor: EditorLike, private readonly hint?: THREE.Vector3) {
        super(params, editor);
        this.distance.state.min = Number.NEGATIVE_INFINITY;
    }

    prepare() {
        this.distance.relativeScale.setScalar(0.8);
        this.angle.relativeScale.setScalar(0.3);
    }

    execute(cb: (params: OffsetFaceParams) => void, finishFast: Mode = Mode.Persistent): CancellablePromise<void> {
        const { distance, angle, params } = this;

        const { point, normal } = this.placement(this.hint);
        this.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
        this.position.copy(point);

        this.add(distance);
        distance.add(angle);

        this.addGizmo(distance, distance => {
            params.distance = distance;
            this.position.set(0, distance, 0).applyQuaternion(this.quaternion).add(point);
        });

        this.addGizmo(angle, angle => {
            params.angle = angle;
        });

        return super.execute(cb, finishFast);
    }

    private placement(point?: THREE.Vector3): { point: THREE.Vector3, normal: THREE.Vector3 } {
        const { params: { faces }, editor: { db } } = this;
        const face = faces[faces.length - 1];
        const solidRef = db.lookupHandle?.(face.parentItem) ?? (db.lookup(face.parentItem) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                const center = point ? point.clone() : new THREE.Vector3(...info.value.centroid);
                const normal = new THREE.Vector3(...info.value.normalAtCentroid).normalize();
                return { point: center, normal };
            }
        }
        return { point: point ? point.clone() : new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1) };
    }

    static placement(_face: gk.Face, hint?: THREE.Vector3): { point: THREE.Vector3, normal: THREE.Vector3 } {
        return { point: hint ? hint.clone() : new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1) };
    }
}

export class ExtrudeLikeGizmo extends AbstractAxisGizmo {
    readonly state = new MagnitudeStateMachine(0, false);
    protected material = this.editor.gizmos.default;
    readonly helper = new CompositeHelper([new AxisHelper(this.material.line), new NumberHelper()]);
    readonly tip: THREE.Mesh<any, any> = new THREE.Mesh(sphereGeometry, this.editor.gizmos.default.mesh);
    protected readonly shaft = new Line2(lineGeometry, this.editor.gizmos.default.line2);
    protected readonly knob = new THREE.Mesh(new THREE.SphereGeometry(0.2), this.editor.gizmos.invisible);

    constructor(name: string, editor: EditorLike) {
        super(name, editor);
        this.setup();
        this.add(this.helper);
    }

    // The handle has constant length
    render(length: number) {
        super.render(1);
    }

    protected accumulate(original: number, sign: number, dist: number): number {
        return original + dist
    }
}