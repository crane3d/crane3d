# FreestyleItemScaleCommand

## 1. 命令名称

- **命令类名**：`FreestyleItemScaleCommand`
- **源文件路径**：`src/commands/translate/FreestyleTranslateCommand.ts`

## 2. 命令源代码

```ts
import * as THREE from "three";
import { getKernel, HandleRef } from '../../kernel/index';
import Command from "../../command/Command";
import { AxisHelper } from "../../command/MiniGizmos";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import { PlaneSnap } from "../../editor/snaps/PlaneSnap";
import { PointSnap } from "../../editor/snaps/PointSnap";
import { Y, Z } from "../../util/Constants";
import * as visual from "../../visual_model/VisualModel";
import { PhantomLineFactory } from '../line/LineFactory';
import { DraftSolidFactory } from "../modifyface/DraftSolidFactory";
import { MoveDialog } from "./MoveDialog";
import { ProjectingFreestyleScaleFactory } from "./ProjectCurveFactory";
import { RotateDialog } from "./RotateDialog";
import { RotateGizmo } from './RotateGizmo';
import { ScaleDialog } from "./ScaleDialog";
import { MoveItemCommand, RotateCommand, ScaleCommand } from "./TranslateCommand";
import { FreestyleScaleFactoryLike, MoveItemFactory, MoveFactoryLike, RotateItemFactory, RotateFactoryLike } from './TranslateItemFactory';

export abstract class AbstractFreestyleScaleCommand extends Command {
    async execute(): Promise<void> {
        const { editor } = this;

        const scale = await this.makeFactory();
        await scale.showPhantoms();

        const dialog = new ScaleDialog(scale, editor.signals);
        dialog.execute(async (params) => {
            await scale.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        const referenceLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        const pointPicker = new PointPicker(editor);
        const { point: p1 } = await pointPicker.execute().resource(this);
        referenceLine.p1 = p1;
        scale.pivot = p1;

        const { point: p2 } = await pointPicker.execute(({ point: p2 }) => {
            referenceLine.p2 = p2;
            referenceLine.update();
        }).resource(this);
        scale.from(p1, p2);
        pointPicker.addSnap(new PointSnap("zero", p1));

        pointPicker.restrictToLine(p1, scale.ref);
        await pointPicker.execute(({ point: p3 }) => {
            scale.to(p1, p3);
            scale.update();
            dialog.render();
        }).resource(this);

        referenceLine.cancel();
        dialog.finish();

        const selection = await scale.commit();
        this.editor.selection.selected.add(selection);

        this.editor.enqueue(new ScaleCommand(this.editor), false);
    }

    protected abstract makeFactory(): Promise<FreestyleScaleFactoryLike>;
}

export class FreestyleItemScaleCommand extends AbstractFreestyleScaleCommand {
    protected async makeFactory() {
        const { editor } = this;
        const objects = [...editor.selection.selected.solids, ...editor.selection.selected.curves];

        const bbox = new THREE.Box3();
        for (const object of objects)
            bbox.expandByObject(object);
        const centroid = new THREE.Vector3();
        bbox.getCenter(centroid);

        const scale = new ProjectingFreestyleScaleFactory(editor.db, editor.materials, editor.signals).resource(this);
        scale.items = objects;

        return scale;
    }
}
```
