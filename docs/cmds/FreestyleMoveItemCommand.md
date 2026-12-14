# FreestyleMoveItemCommand

## 1. 命令名称

- **命令类名**：`FreestyleMoveItemCommand`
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

export abstract class AbstractFreestyleMoveCommand extends Command {
    async execute(): Promise<void> {
        const { editor } = this;

        const move = await this.makeFactory();
        await move.showPhantoms();

        const dialog = new MoveDialog(move, editor.signals);

        dialog.execute(async (params) => {
            await move.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        bbox.makeEmpty();
        for (const item of move.items) bbox.expandByObject(item);
        bbox.getCenter(defaultPosition);

        const line = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        const pointPicker = new PointPicker(editor);
        const { point: p1 } = await pointPicker.execute({ default: { position: defaultPosition, orientation: defaultOrientation } }).resource(this);
        line.p1 = p1;
        const { point: p2 } = await pointPicker.execute(({ point: p2 }) => {
            line.p2 = p2;
            move.move = p2.clone().sub(p1);
            move.update();
            line.update();
            dialog.render();
        }, { default: { position: origin, orientation: defaultOrientation } }).resource(this);
        move.move = p2.clone().sub(p1);
        line.cancel();
        dialog.finish();

        const selection = await move.commit();
        this.editor.selection.selected.add(selection);

        this.editor.enqueue(new MoveItemCommand(this.editor), false);
    }

    protected abstract makeFactory(): Promise<MoveFactoryLike>;
}

export class FreestyleMoveItemCommand extends AbstractFreestyleMoveCommand {
    protected async makeFactory(): Promise<MoveItemFactory> {
        const { editor } = this;
        const objects = [...editor.selection.selected.solids, ...editor.selection.selected.curves];

        const bbox = new THREE.Box3();
        for (const object of objects)
            bbox.expandByObject(object);
        const centroid = new THREE.Vector3();
        bbox.getCenter(centroid);

        const move = new MoveItemFactory(editor.db, editor.materials, editor.signals).resource(this);
        move.pivot = centroid;
        move.items = objects;
        return move;
    }
}
```
