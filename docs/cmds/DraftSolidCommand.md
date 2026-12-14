# DraftSolidCommand

## 1. 命令名称

- **命令类名**：`DraftSolidCommand`
- **工具栏提示**：Draft solid
- **源文件路径**：`src/commands/translate/TranslateCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import { getKernel, HandleRef } from '../../kernel/index';
import Command from "../../command/Command";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { GConstructor } from "../../util/Util";
import * as visual from "../../visual_model/VisualModel";
import { DraftSolidFactory } from "../modifyface/DraftSolidFactory";
import { ActionFaceCommand } from "../modifyface/ModifyFaceCommand";
import { MoveControlPointCommand, RotateControlPointCommand, ScaleControlPointCommand } from "../modify_contour/ModifyContourCommand";
import { FreestyleDraftSolidCommand, FreestyleItemScaleCommand, FreestyleMoveItemCommand, FreestyleRotateItemCommand } from "./FreestyleTranslateCommand";
import { MoveDialog } from "./MoveDialog";
import { MoveGizmo } from './MoveGizmo';
import { MoveKeyboardGizmo } from "./MoveKeyboardGizmo";
import { ProjectingBasicScaleFactory } from "./ProjectCurveFactory";
import { RotateDialog } from "./RotateDialog";
import { RotateGizmo } from './RotateGizmo';
import { RotateKeyboardGizmo } from "./RotateKeyboardGizmo";
import { ScaleDialog } from "./ScaleDialog";
import { ScaleGizmo } from "./ScaleGizmo";
import { ScaleKeyboardGizmo } from "./ScaleKeyboardGizmo";
import { MoveEmptyFactory, RotateEmptyFactory, ScaleEmptyFactory } from "./TranslateEmptyFactory";
import { MoveItemFactory, RotateItemFactory } from './TranslateItemFactory';

export class DraftSolidCommand extends Command implements PivotCommand {
    choosePivot = false;

    async execute(): Promise<void> {
        const faces = [...this.editor.selection.selected.faces];
        const parent = faces[0].parentItem as visual.Solid;

        const face = faces[0];
        let midpoint = new THREE.Vector3();
        let normal = new THREE.Vector3(0, 0, 1);
        const solidRef = this.editor.db.lookupHandle?.(parent) ?? (this.editor.db.lookup(parent) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                midpoint = new THREE.Vector3(...info.value.centroid);
                normal = new THREE.Vector3(...info.value.normalAtCentroid).normalize();
            }
        }

        const draft = new DraftSolidFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        draft.solid = parent;
        draft.faces = faces;
        draft.pivot = midpoint;
        draft.normal = normal;

        const gizmo = new RotateGizmo(draft, this.editor);
        const keyboard = new RotateKeyboardGizmo(this.editor);

        gizmo.execute(params => {
            draft.update();
        }).resource(this);

        await choosePivot.call(this, this.choosePivot, midpoint, draft, gizmo);
        keyboard.execute(onKeyPress(DraftSolidCommand, gizmo, FreestyleDraftSolidCommand).bind(this)).resource(this);

        await this.finished;

        await draft.commit();
    }
}
```
