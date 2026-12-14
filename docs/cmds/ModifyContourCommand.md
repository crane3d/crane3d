# ModifyContourCommand

## 1. 命令名称

- **命令类名**：`ModifyContourCommand`
- **工具栏提示**：ModifyCurve
- **源文件路径**：`src/commands/modify_contour/ModifyContourCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import Command from "../../command/Command";
import * as visual from "../../visual_model/VisualModel";
import { AbstractFreestyleMoveCommand, AbstractFreestyleRotateCommand, AbstractFreestyleScaleCommand } from "../translate/FreestyleTranslateCommand";
import { MoveDialog } from "../translate/MoveDialog";
import { MoveGizmo } from '../translate/MoveGizmo';
import { MoveKeyboardGizmo } from "../translate/MoveKeyboardGizmo";
import { RotateDialog } from "../translate/RotateDialog";
import { RotateGizmo } from '../translate/RotateGizmo';
import { RotateKeyboardGizmo } from "../translate/RotateKeyboardGizmo";
import { ScaleDialog } from "../translate/ScaleDialog";
import { ScaleGizmo } from "../translate/ScaleGizmo";
import { ScaleKeyboardGizmo } from "../translate/ScaleKeyboardGizmo";
import { choosePivot, onKeyPress } from "../translate/TranslateCommand";
import { MoveFactoryLike, RotateFactoryLike } from '../translate/TranslateItemFactory';
import { ModifyContourFactory } from "./ModifyContourFactory";
import { ModifyContourGizmo } from "./ModifyContourGizmo";
import { FreestyleScaleContourPointFactory, MoveContourPointFactory, RotateContourPointFactory, ScaleContourPointFactory } from "./ModifyContourPointFactory";

export class ModifyContourCommand extends Command {
    async execute(): Promise<void> {
        const selected = this.editor.selection.selected;
        let curve = selected.curves.last!;

        const factory = new ModifyContourFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        factory.originalItem = curve;
        factory.contour = await factory.prepare(curve);

        const gizmo = new ModifyContourGizmo(factory, this.editor);
        gizmo.execute(params => {
            factory.update();
        }).resource(this);

        await this.finished;

        const result = await factory.commit() as visual.SpaceInstance<visual.Curve3D>;
        selected.addCurve(result);
    }
}
```
