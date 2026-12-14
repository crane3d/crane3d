# FreestyleDraftSolidCommand

## 1. 命令名称

- **命令类名**：`FreestyleDraftSolidCommand`
- **源文件路径**：`src/commands/translate/FreestyleTranslateCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import { getKernel, HandleRef } from '../../kernel/index';
import Command from "../../command/Command";
import { AxisHelper } from "../../command/MiniGizmos";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import { PlaneSnap } from "../../editor/snaps/PlaneSnap";
import { PointSnap } from "../../editor/snaps/PointSnap";
import { Y, Z } from "../../util/Constants";
import * as visual from "../../visual_model/VisualModel";
import { PhantomLineFactory } from '../line/LineFactory';
import { DraftSolidFactory } from "../modifyface/DraftSolidFactory";
import { MoveDialog } from "./MoveDialog";
import { ProjectingFreestyleScaleFactory } from "./ProjectCurveFactory";
import { RotateDialog } from "./RotateDialog";
import { RotateGizmo } from './RotateGizmo';
import { ScaleDialog } from "./ScaleDialog";
import { MoveItemCommand, RotateCommand, ScaleCommand } from "./TranslateCommand";
import { FreestyleScaleFactoryLike, MoveItemFactory, MoveFactoryLike, RotateItemFactory, RotateFactoryLike } from './TranslateItemFactory';

export abstract class AbstractFreestyleRotateCommand extends Command {
    async execute(): Promise<void> {
        const { editor } = this;

        const rotate = await this.makeFactory();
        await rotate.showPhantoms();

        const gizmo = new RotateGizmo(rotate, editor);
        const dialog = new RotateDialog(rotate, editor.signals);

        dialog.execute(async (params) => {
            await rotate.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        const axisLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        let pointPicker = new PointPicker(editor);
        const { point: p1 } = await pointPicker.execute().resource(this);
        axisLine.p1 = p1;
        rotate.pivot = p1;
        pointPicker.straightSnaps.delete(AxisSnap.Z);

        const { point: p2 } = await pointPicker.execute(({ point: p2 }) => {
            axisLine.p2 = p2;
            axisLine.update();
        }).resource(this);
        rotate.axis = p2.clone().sub(p1).normalize();

        const axisHelper = new AxisHelper(this.editor.gizmos.default.line, true).resource(this);
        axisHelper.position.copy(p1);
        axisHelper.quaternion.setFromUnitVectors(Y, rotate.axis);
        this.editor.helpers.add(axisHelper);

        const referenceLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        referenceLine.p1 = p1;
        const { point: p3 } = await pointPicker.execute(({ point: p3 }) => {
            referenceLine.p2 = p3;
            referenceLine.update();
        }).resource(this);
        referenceLine.cancel();
        const reference = p3.clone().sub(p1).normalize();

        const angleLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        angleLine.p1 = p1;

        pointPicker = new PointPicker(this.editor);
        pointPicker.restrictToPlane(new PlaneSnap(rotate.axis, p1));
        pointPicker.addSnap(new AxisSnap("180", reference, p1));
        pointPicker.addSnap(new AxisSnap("90", reference.clone().cross(rotate.axis).normalize(), p1));

        const transformation = new THREE.Vector3();
        const quat = new THREE.Quaternion().setFromUnitVectors(rotate.axis, Z);
        const referenceOnZ = reference.applyQuaternion(quat).normalize();
        await pointPicker.execute(({ point: p3 }) => {
            angleLine.p2 = p3;
            angleLine.update();
            transformation.copy(p3).sub(p1).applyQuaternion(quat);

            const angle = Math.atan2(transformation.y, transformation.x) - Math.atan2(referenceOnZ.y, referenceOnZ.x);
            rotate.angle = angle;
            rotate.update();
            dialog.render();
            gizmo.render(rotate);
        }).resource(this);

        angleLine.cancel();
        axisLine.cancel();
        dialog.finish();

        const selection = await rotate.commit();
        this.editor.selection.selected.add(selection);

        this.editor.enqueue(new RotateCommand(this.editor), false);
    }

    protected abstract makeFactory(): Promise<RotateFactoryLike>;
}

export class FreestyleDraftSolidCommand extends AbstractFreestyleRotateCommand {
    protected async makeFactory(): Promise<DraftSolidFactory> {
        const faces = [...this.editor.selection.selected.faces];
        const parent = faces[0].parentItem as visual.Solid;

        const face = faces[0];
        let normal = new THREE.Vector3(0, 0, 1);
        const solidRef = this.editor.db.lookupHandle?.(parent) ?? (this.editor.db.lookup(parent) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                normal = new THREE.Vector3(...info.value.normalAtCentroid).normalize();
            }
        }

        const draftSolid = new DraftSolidFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        draftSolid.solid = parent;
        draftSolid.faces = faces;
        draftSolid.normal = normal;
        return draftSolid;
    }
}
```
