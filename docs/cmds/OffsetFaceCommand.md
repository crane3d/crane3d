# OffsetFaceCommand

## 1. 命令名称

- **命令类名**：`OffsetFaceCommand`
- **工具栏提示**：Offset face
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

export class OffsetFaceCommand extends Command {
    point?: THREE.Vector3;

    async execute(): Promise<void> {
        const selected = this.editor.selection.selected;

        const offset = new MultiOffsetFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        const faces = [...selected.faces];
        offset.faces = faces;

        const gizmo = new OffsetFaceGizmo(offset, this.editor, this.point);
        const dialog = new OffsetFaceDialog(offset, this.agent, this.editor.signals);
        const keyboard = new OffsetFaceKeyboardGizmo(this.editor);

        const objectPicker = new ObjectPicker(this.editor, undefined, 'viewport-selector[quasimode]');
        objectPicker.copy(this.editor.selection);
        const quasimode = new Quasimode("modify-selection", this.editor, offset, objectPicker);

        gizmo.execute(async (params) => {
            await offset.update();
            dialog.render();
        }).resource(this);

        dialog.execute(async (params) => {
            await offset.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        keyboard.execute(s => {
            switch (s) {
                case 'toggle':
                    offset.toggle();
                    offset.update();
            }
        }).resource(this);

        quasimode.execute(delta => {
            offset.faces = [...objectPicker.selection.selected.faces];
        }, 1, Number.MAX_SAFE_INTEGER, SelectionMode.Face).resource(this)

        await this.finished;

        const results = await offset.commit() as visual.Solid[];
        selected.add(results);

        for (const face of selected.faces) selected.removeFace(face);
    }
}
```
