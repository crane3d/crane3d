# ViewportMoveControlPointCommand

## 1. 命令名称

- **命令类名**：`MoveControlPointCommand`（视口控制点直接拖拽命令，区别于 `ModifyContourCommand.ts` 中的 `MoveControlPointCommand`）
- **源文件路径**：`src/commands/modify_contour/ViewportMoveControlPointCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import { GizmoLike } from "../../command/AbstractGizmo";
import * as cmd from "../../command/Command";
import * as visual from "../../visual_model/VisualModel";
import { MoveContourPointFactory } from "./ModifyContourPointFactory";

export class MoveControlPointCommand extends cmd.CommandLike {
    controlPoint!: visual.ControlPoint;
    gizmo!: GizmoLike<THREE.Vector3, void>;

    constructor(editor: cmd.EditorLike) { super(editor) }

    async execute(): Promise<void> {
        const { controlPoint, gizmo } = this;
        const modify = new MoveContourPointFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        modify.controlPoints = [controlPoint];
        const curve = controlPoint.parentItem;
        const contour = await modify.prepare(curve);
        modify.contour = contour;
        modify.originalItem = curve;

        await gizmo.execute(delta => {
            modify.move = delta;
            modify.update();
        }).resource(this);

        const result = await modify.commit() as visual.SpaceInstance<visual.Curve3D>;
        this.editor.selection.selected.addCurve(result);
    }
}
```
