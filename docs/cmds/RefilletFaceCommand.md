# RefilletFaceCommand

## 1. 命令名称

- **命令类名**：`RefilletFaceCommand`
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

export class RefilletFaceCommand extends Command {
    point?: THREE.Vector3;

    async execute(): Promise<void> {
        const faces = [...this.editor.selection.selected.faces];
        const parent = faces[0].parentItem as visual.Solid;

        const factory = new FilletFaceFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        factory.solid = parent;
        factory.faces = faces;

        const gizmo = new RefilletGizmo(factory, this.editor, this.point);

        gizmo.execute(async (params) => {
            await factory.update();
        }).resource(this);

        await this.finished;

        const result = await factory.commit() as visual.Solid;
        this.editor.selection.selected.addSolid(result);
    }
}
```
