# CenterCircleCommand

## 1. 命令名称

- **命令类名**：`CenterCircleCommand`
- **工具栏提示**：Center and radius circle
- **源文件路径**：`src/commands/circle/CircleCommand.ts`

## 2. 命令源代码

```ts
import Command from "../../command/Command";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import * as visual from "../../visual_model/VisualModel";
import { CenterPointArcFactory } from "../arc/ArcFactory";
import LineFactory from '../line/LineFactory';
import { CircleDialog } from "./CircleDialog";
import { CenterCircleFactory, EditCircleFactory, ThreePointCircleFactory, TwoPointCircleFactory } from './CircleFactory';
import { CircleGizmo } from "./CircleGizmo";
import { CircleKeyboardGizmo } from "./CircleKeyboardGizmo";
import * as THREE from "three";

export class CenterCircleCommand extends Command {
    async execute(): Promise<void> {
        const circle = new CenterCircleFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);

        const pointPicker = new PointPicker(this.editor);
        pointPicker.facePreferenceMode = 'strong';
        pointPicker.straightSnaps.delete(AxisSnap.Z);
        const { point: p1, info: { snap } } = await pointPicker.execute().resource(this);
        circle.center = p1;

        const keyboard = new CircleKeyboardGizmo(this.editor);
        keyboard.execute(e => {
            switch (e) {
                case 'mode':
                    circle.toggleMode();
                    circle.update();
            }
        }).resource(this);

        pointPicker.restrictToPlaneThroughPoint(p1, snap);
        await pointPicker.execute(({ point: p2, info: { orientation, viewport } }) => {
            circle.point = p2;
            circle.orientation = orientation;
            circle.update();
        }).resource(this);

        const result = await circle.commit() as visual.SpaceInstance<visual.Curve3D>;
        this.editor.selection.selected.addCurve(result);

        const next = new EditCircleCommand(this.editor);
        next.circle = result;
        this.editor.enqueue(next, false);
    }
}
```
