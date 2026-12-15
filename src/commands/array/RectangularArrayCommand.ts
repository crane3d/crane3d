import Command from "../../command/Command";
import { ObjectPicker } from "../../command/ObjectPicker";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { v3Cross, v3Len, v3Norm, v3Sub } from "../../kernel/math";
import { RectangularArrayFactory } from "./ArrayFactory";
import { ArrayKeyboardGizmo } from "./ArrayKeyboardGizmo";
import { RectangularArrayDialog } from "./RectangularArrayDialog";

export class RectangularArrayCommand extends Command {
    async execute(): Promise<void> {
        const array = new RectangularArrayFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        array.num1 = 8;
        array.num2 = 1;
        array.isAlongAxis = true;

        const dialog = new RectangularArrayDialog(array, this.editor.signals);

        dialog.execute(async params => {
            array.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        const selected = await dialog.prompt("Select solids or curves", () => {
            const objectPicker = new ObjectPicker(this.editor);
            objectPicker.copy(this.editor.selection);
            const min = 1 - objectPicker.selection.selected.curves.size - objectPicker.selection.selected.solids.size;
            return objectPicker.execute(() => { }, min, Number.MAX_SAFE_INTEGER).resource(this)
        })();
        if (selected.solids.size > 0) array.solid = selected.solids.first;
        else if (selected.curves.size > 0) array.curve = selected.curves.first;

        const centroid = this.computeCentroid([array.object]);

        await dialog.prompt("Select endpoint 1", () => {
            const pointPicker = new PointPicker(this.editor);
            pointPicker.addAxesAt(centroid);
            return pointPicker.execute(async ({ point, info: { constructionPlane } }) => {
                const step1 = v3Sub(point, centroid);
                array.step1 = v3Len(step1) / (array.num1 - 1);
                const dir1 = v3Norm(step1);
                array.dir1 = dir1;
                array.dir2 = v3Cross(v3Norm(constructionPlane.n), dir1);
                array.center = point;
                await array.update();
                dialog.render();
            }).resource(this);
        })();

        dialog.prompt("Select endpoint 2", () => {
            const pointPicker = new PointPicker(this.editor);
            pointPicker.addAxesAt(centroid);
            return pointPicker.execute(async ({ point }) => {
                const step2 = v3Sub(point, centroid);
                array.step2 = v3Len(step2) / array.num2;
                array.dir2 = v3Norm(step2);
                await array.update();
                dialog.render();
            }).resource(this);
        });

        const keyboard = new ArrayKeyboardGizmo(this.editor);
        keyboard.execute(e => {
            switch (e) {
                case 'add':
                    array.num1++;
                    break;
                case 'subtract':
                    array.num1--;
                    break;
            }
            dialog.render();
            array.update();
        }).resource(this);

        await this.finished;

        const items = await array.commit();
        this.editor.selection.selected.add(items);
    }
}
