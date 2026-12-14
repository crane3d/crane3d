# RemoveEdgeCommand

## 1. 命令名称

- **命令类名**：`RemoveEdgeCommand`
- **源文件路径**：`src/commands/delete/DeleteCommand.ts`

## 2. 命令源代码

```ts
import Command from "../../command/Command";
import * as visual from "../../visual_model/VisualModel";
import { PurifyFaceCommand } from "../modifyface/ModifyFaceCommand";
import { FilletFaceFactory, ModifyEdgeFactory, PurifyFaceFactory, RemoveFaceFactory } from "../modifyface/ModifyFaceFactory";
import { RemoveContourPointFactory } from "../modify_contour/ModifyContourPointFactory";

export class RemoveEdgeCommand extends Command {
    async execute(): Promise<void> {
        const edges = [...this.editor.selection.selected.edges];
        const parent = edges[0].parentItem as visual.Solid;

        const removeFace = new ModifyEdgeFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        removeFace.solid = parent;
        removeFace.edges = edges;

        await removeFace.commit();
    }
}
```
