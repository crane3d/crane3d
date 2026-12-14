# RemoveFaceCommand

## 1. 命令名称

- **命令类名**：`RemoveFaceCommand`
- **源文件路径**：`src/commands/delete/DeleteCommand.ts`

## 2. 命令源代码

```ts
import Command from "../../command/Command";
import * as visual from "../../visual_model/VisualModel";
import { PurifyFaceCommand } from "../modifyface/ModifyFaceCommand";
import { FilletFaceFactory, ModifyEdgeFactory, PurifyFaceFactory, RemoveFaceFactory } from "../modifyface/ModifyFaceFactory";
import { RemoveContourPointFactory } from "../modify_contour/ModifyContourPointFactory";

export class RemoveFaceCommand extends Command {
    async execute(): Promise<void> {
        const faces = [...this.editor.selection.selected.faces];
        const parent = faces[0].parentItem as visual.Solid;

        try {
            const removeFace = new RemoveFaceFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
            removeFace.solid = parent;
            removeFace.faces = faces;
            await removeFace.commit();
        } catch {
            const removeFace = new PurifyFaceFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
            removeFace.solid = parent;
            removeFace.faces = faces;
            await removeFace.commit();
        }
    }
}
```
