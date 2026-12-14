# FreestyleMirrorCommand

## 1. 命令名称

- **命令类名**：`FreestyleMirrorCommand`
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

export class FreestyleMirrorCommand extends Command {
    async execute(): Promise<void> {
        const mirror = MakeMirrorFactory(this.editor, this.editor.selection.selected).resource(this);
        mirror.origin = new THREE.Vector3();

        const dialog = new MirrorDialog(mirror, this.editor.signals);
        dialog.execute(async (params) => {
            await mirror.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        const pointPicker = new PointPicker(this.editor);
        pointPicker.straightSnaps.delete(AxisSnap.Z);
        const { point: p1, info: { constructionPlane } } = await pointPicker.execute().resource(this);
        pointPicker.restrictToPlaneThroughPoint(p1);

        mirror.origin = p1;

        const line = new PhantomLineFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        line.p1 = p1;

        await pointPicker.execute(({ point: p2 }) => {
            line.p2 = p2;
            line.update();

            mirror.normal = p2.clone().sub(p1).cross(constructionPlane.n).normalize();
            mirror.update();
        }).resource(this);

        line.cancel();

        await mirror.commit();
    }
}
```
