# MirrorCommand

## 1. 命令名称

- **命令类名**：`MirrorCommand`
- **工具栏提示**：Mirror
- **源文件路径**：`src/commands/mirror/MirrorCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import Command, { EditorLike } from "../../command/Command";
import { ObjectPicker } from "../../command/ObjectPicker";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import { ModifiesSelection } from "../../selection/SelectionDatabase";
import { SelectionMode } from "../../selection/SelectionModeSet";
import { PhantomLineFactory } from '../line/LineFactory';
import { MirrorDialog } from "./MirrorDialog";
import { MirrorFactory, MultiSymmetryFactory, SymmetryFactory } from "./MirrorFactory";
import { MirrorGizmo } from "./MirrorGizmo";
import { MirrorKeyboardGizmo } from "./MirrorKeyboardGizmo";

export class MirrorCommand extends Command {
    async execute(): Promise<void> {
        const mirror = MakeMirrorFactory(this.editor, this.editor.selection.selected).resource(this);

        const gizmo = new MirrorGizmo(mirror, this.editor);
        const dialog = new MirrorDialog(mirror, this.editor.signals);
        const keyboard = new MirrorKeyboardGizmo(this.editor);

        dialog.execute(async (params) => {
            await mirror.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        gizmo.execute(s => {
            mirror.update();
        }).resource(this);

        keyboard.execute(async (s) => {
            switch (s) {
                case 'free':
                    this.cancel();
                    this.editor.enqueue(new FreestyleMirrorCommand(this.editor), true);
            }
        }).resource(this);

        const objectPicker = new ObjectPicker(this.editor);
        objectPicker.execute(async delta => {
            const selection = objectPicker.selection.selected;
            if (selection.faces.size === 0) return;
            mirror.move = 0;
            mirror.plane = selection.faces.first;
            gizmo.render(mirror);
            mirror.update();
        }, 1, Number.MAX_SAFE_INTEGER, SelectionMode.Face).resource(this);

        await this.finished;

        const result = await mirror.commit();
        this.editor.selection.selected.add(result);
    }
}
```
