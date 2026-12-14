# ModifyFaceCommand

## 1. 命令名称

- **命令类名**：`ModifyFaceCommand`
- **源文件路径**：`src/commands/modifyface/ModifyFaceCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import { getKernel, HandleRef } from "../../kernel/index";
import Command from "../../command/Command";
import { ObjectPicker } from "../../command/ObjectPicker";
import { Quasimode } from "../../command/Quasimode";
import { SelectionMode } from "../../selection/SelectionModeSet";
import * as visual from "../../visual_model/VisualModel";
import { MoveGizmo } from "../translate/MoveGizmo";
import { ActionFaceFactory, PurifyFaceFactory } from "./ModifyFaceFactory";
import { FilletFaceFactory } from "./ModifyFaceFactory";
import { OffsetFaceDialog } from "./OffsetFaceDialog";
import { MultiOffsetFactory } from "./OffsetFaceFactory";
import { OffsetFaceGizmo } from "./OffsetFaceGizmo";
import { OffsetFaceKeyboardGizmo } from "./OffsetFaceKeyboardGizmo";
import { RefilletGizmo } from "./RefilletGizmo";

export class ModifyFaceCommand extends Command {
    point?: THREE.Vector3;

    async execute(): Promise<void> {
        const faces = [...this.editor.selection.selected.faces];
        const fillet = new FilletFaceFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        const shouldRefillet = fillet.areFilletFaces(faces); // TODO: some fillets are missed by this
        const command = shouldRefillet ? new RefilletFaceCommand(this.editor) : new OffsetFaceCommand(this.editor);
        command.point = this.point;
        this.editor.enqueue(command, true);
    }
}
```
