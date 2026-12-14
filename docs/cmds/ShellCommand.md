# ShellCommand

## 1. 命令名称

- **命令类名**：`ShellCommand`
- **工具栏提示**：Shell (thicken) solid or stroke (thicken) curve
- **源文件路径**：`src/commands/thin-solid/ShellCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import Command from "../../command/Command";
import { MultilineCommand } from "../curve/MultilineCommand";
import { FilletMagnitudeGizmo } from '../fillet/FilletGizmo';
import { OffsetFaceGizmo } from "../modifyface/OffsetFaceGizmo";
import { ThinSolidDialog } from "./ThinSolidDialog";
import { ThinSolidFactory } from "./ThinSolidFactory";

export class ShellCommand extends Command {
    async execute(): Promise<void> {
        const selected = this.editor.selection.selected;
        if (selected.solids.size > 0 || selected.faces.size > 0) {
            const command = new ThinSolidCommand(this.editor);
            this.editor.enqueue(command, true);
        } else if (selected.curves.size > 0) {
            const command = new MultilineCommand(this.editor);
            this.editor.enqueue(command, true);
        }
    }
}
```
