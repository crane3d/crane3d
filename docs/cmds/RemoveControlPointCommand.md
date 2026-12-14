# RemoveControlPointCommand

## 1. 命令名称

- **命令类名**：`RemoveControlPointCommand`
- **源文件路径**：`src/commands/delete/DeleteCommand.ts`

## 2. 命令源代码

```ts
import Command from "../../command/Command";
import * as visual from "../../visual_model/VisualModel";
import { PurifyFaceCommand } from "../modifyface/ModifyFaceCommand";
import { FilletFaceFactory, ModifyEdgeFactory, PurifyFaceFactory, RemoveFaceFactory } from "../modifyface/ModifyFaceFactory";
import { RemoveContourPointFactory } from "../modify_contour/ModifyContourPointFactory";

export class RemoveControlPointCommand extends Command {
    async execute(): Promise<void> {
        const points = [...this.editor.selection.selected.controlPoints];
        const curve = points[0].parentItem;

        const removePoint = new RemoveContourPointFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        removePoint.controlPoints = points;
        removePoint.originalItem = curve;
        removePoint.contour = await removePoint.prepare(curve);

        const newInstances = await removePoint.commit() as visual.SpaceInstance<visual.Curve3D>[];
        for (const inst of newInstances)
            this.editor.selection.selected.addCurve(inst);
    }
}
```
