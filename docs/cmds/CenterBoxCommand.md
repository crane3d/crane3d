# CenterBoxCommand

## 1. 命令名称

- **命令类名**：`CenterBoxCommand`
- **工具栏提示**：Center box
- **源文件路径**：`src/commands/box/BoxCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import Command from "../../command/Command";
import { PointPicker, PointResult } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import * as visual from "../../visual_model/VisualModel";
import { PossiblyBooleanKeyboardGizmo } from "../boolean/BooleanKeyboardGizmo";
import { PossiblyBooleanCenterBoxFactory, PossiblyBooleanCornerBoxFactory, PossiblyBooleanThreePointBoxFactory } from './BoxFactory';
import LineFactory from '../line/LineFactory';
import { CenterRectangleFactory, CornerRectangleFactory, ThreePointRectangleFactory } from '../rect/RectangleFactory';
import { EditBoxGizmo } from "./BoxGizmo";
import { BoxDialog } from "./BoxDialog";
import { ObjectPicker } from "../../command/ObjectPicker";
import { RectangleModeKeyboardGizmo } from "../rect/RectangleModeKeyboardGizmo";
import { SelectionMode } from "../../selection/SelectionModeSet";

export class CenterBoxCommand extends Command {
    pr1?: PointResult;
    pr2?: PointResult;

    async execute(): Promise<void> {
        const box = new PossiblyBooleanCenterBoxFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        const selection = this.editor.selection.selected;
        box.targets = [...selection.solids];
        let { pr1, pr2 } = this;

        let pointPicker = new PointPicker(this.editor);
        pointPicker.facePreferenceMode = 'strong';
        pointPicker.straightSnaps.delete(AxisSnap.X);
        pointPicker.straightSnaps.delete(AxisSnap.Y);
        pointPicker.straightSnaps.delete(AxisSnap.Z);
        pointPicker.straightSnaps.add(new AxisSnap("Square", new THREE.Vector3(1, 1, 0)));
        pointPicker.straightSnaps.add(new AxisSnap("Square", new THREE.Vector3(1, -1, 0)));
        const { point: p1, info: { snap } } = pr1 = await pointPicker.execute({ result: pr1 }).resource(this);
        pointPicker.restrictToPlaneThroughPoint(p1, snap);

        const mode = new RectangleModeKeyboardGizmo(this.editor);
        const m = mode.execute(e => {
            switch (e) {
                case 'mode':
                    const command = new CornerBoxCommand(this.editor);
                    command.pr1 = pr1;
                    command.pr2 = pr2;
                    this.editor.enqueue(command, true);
            }
        }).resource(this);

        const rect = new CenterRectangleFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        rect.p1 = p1;
        const { point: p2, info: { orientation } } = pr2 = await pointPicker.execute(({ point: p2, info: { orientation } }) => {
            rect.p2 = p2;
            rect.orientation = orientation;
            rect.update();
        }, { result: pr2 }).resource(this);
        rect.cancel();
        m.finish();

        box.p1 = p1;
        box.p2 = p2;
        box.orientation = orientation;

        const keyboard = new PossiblyBooleanKeyboardGizmo("box", this.editor);
        keyboard.prepare(box).resource(this);

        pointPicker = new PointPicker(this.editor);
        pointPicker.restrictToLine(p2, box.heightNormal);
        await pointPicker.execute(({ point: p3 }) => {
            box.p3 = p3;
            box.update();
            keyboard.toggle(box.isOverlapping);
        }).resource(this);

        const results = await box.commit() as visual.Solid[];
        selection.add(results);
    }
}
```
