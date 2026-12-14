# FreestyleScaleControlPointCommand

## 1. 命令名称

- **命令类名**：`FreestyleScaleControlPointCommand`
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

export class FreestyleScaleControlPointCommand extends AbstractFreestyleScaleCommand {
    protected async makeFactory() {
        const { editor, editor: { selection: { selected } } } = this;
        const points = [...selected.controlPoints];
        const curve = points[0].parentItem;

        const centroid = new THREE.Vector3();
        for (const point of points)
            centroid.add(point.position);
        centroid.divideScalar(points.length);

        const scale = new FreestyleScaleContourPointFactory(editor.db, editor.materials, editor.signals).resource(this);
        scale.controlPoints = points;
        scale.originalItem = curve;
        scale.contour = await scale.prepare(curve);
        return scale;
    }
}
```
