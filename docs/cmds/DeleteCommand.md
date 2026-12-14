# DeleteCommand

## 1. 命令名称

- **命令类名**：`DeleteCommand`
- **工具栏提示**：Delete
- **源文件路径**：`src/commands/delete/DeleteCommand.ts`

## 2. 命令源代码

```ts
import Command from "../../command/Command";
import * as visual from "../../visual_model/VisualModel";
import { PurifyFaceCommand } from "../modifyface/ModifyFaceCommand";
import { FilletFaceFactory, ModifyEdgeFactory, PurifyFaceFactory, RemoveFaceFactory } from "../modifyface/ModifyFaceFactory";
import { RemoveContourPointFactory } from "../modify_contour/ModifyContourPointFactory";

export class DeleteCommand extends Command {
    readonly remember = false;
    
    async execute(): Promise<void> {
        const selected = this.editor.selection.selected;
        if (selected.faces.size > 0) {
            const faces = [...selected.faces];
            const fillet = new FilletFaceFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
            if (fillet.areFilletOrChamferFaces(faces)) {
                const command = new PurifyFaceCommand(this.editor);
                await command.execute();
            } else {
                const command = new RemoveFaceCommand(this.editor);
                await command.execute();
            }
        }
        if (selected.edges.size > 0) return;
        if (selected.solids.size > 0 || selected.curves.size > 0) {
            const command = new RemoveItemCommand(this.editor);
            await command.execute();
        }
        if (selected.controlPoints.size > 0) {
            const command = new RemoveControlPointCommand(this.editor);
            await command.execute();
        }
        if (selected.groups.size > 0) {
            const command = new RemoveGroupCommand(this.editor);
            await command.execute();
        }
        if (selected.empties.size > 0) {
            const command = new RemoveEmptyCommand(this.editor);
            await command.execute();
        }
    }
}
```
