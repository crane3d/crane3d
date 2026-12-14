# ThreePointRectangleCommand

## 1. 命令名称

- **命令类名**：`ThreePointRectangleCommand`
- **工具栏提示**：Three point rectangle
- **源文件路径**：`src/commands/rect/RectangleCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import Command from "../../command/Command";
import { PointPicker, PointResult } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import * as visual from "../../visual_model/VisualModel";
import LineFactory from '../line/LineFactory';
import { RectangleDialog } from "./RectangleDialog";
import { CenterRectangleFactory, CornerRectangleFactory, EditCenterRectangleFactory, EditCornerRectangleFactory, EditThreePointRectangleFactory, ThreePointRectangleFactory } from './RectangleFactory';
import { EditRectangleGizmo } from "./RectangleGizmo";
import { RectangleModeKeyboardGizmo } from "./RectangleModeKeyboardGizmo";

export class ThreePointRectangleCommand extends Command {
    async execute(): Promise<void> {
        const pointPicker = new PointPicker(this.editor);

        let pr1, pr2, pr3;
        const line = new LineFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        const { point: p1 } = pr1 = await pointPicker.execute().resource(this);
        line.p1 = p1;
        const { point: p2 } = pr2 = await pointPicker.execute(({ point: p2 }) => {
            line.p2 = p2;
            line.update();
        }).resource(this);
        line.cancel();

        const rect = new ThreePointRectangleFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        rect.constructionPlane = this.editor.activeViewport?.constructionPlane;
        rect.p1 = p1;
        rect.p2 = p2;
        pr3 = await pointPicker.execute(({ point: p3 }) => {
            rect.p3 = p3;
            rect.update();
        }).resource(this);

        const result = await rect.commit() as visual.SpaceInstance<visual.Curve3D>;
        this.editor.selection.selected.addCurve(result);

        const next = new EditThreePointRectangleCommand(this.editor);
        next.pr1 = pr1;
        next.pr2 = pr2;
        next.pr3 = pr3;
        next.rectangle = result;
        this.editor.enqueue(next, false);
    }
}
```
