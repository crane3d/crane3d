# ThinSolidCommand

## 1. 命令名称

- **命令类名**：`ThinSolidCommand`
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

export class ThinSolidCommand extends Command {
    async execute(): Promise<void> {
        const thin = new ThinSolidFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        let face;
        if (this.editor.selection.selected.faces.size > 0) {
            const faces = [...this.editor.selection.selected.faces];
            face = faces[0];
            const solid = face.parentItem;
            thin.solid = solid;
            thin.faces = faces;
        } else {
            const solid = this.editor.selection.selected.solids.first;
            thin.solid = solid;
            face = solid.faces.get(0);
        }

        const gizmo = new FilletMagnitudeGizmo("thin-solid:thickness", this.editor);
        const dialog = new ThinSolidDialog(thin, this.editor.signals);

        dialog.execute(async (params) => {
            gizmo.render(params.thickness1);
            await thin.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        const { point, normal } = OffsetFaceGizmo.placement(this.editor.db.lookupTopologyItem(face));
        gizmo.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
        gizmo.position.copy(point);

        gizmo.execute(thickness => {
            thin.thickness1 = thickness;
            dialog.render();
            thin.update();
        }).resource(this);

        await this.finished;

        await thin.commit();
    }
}
```
