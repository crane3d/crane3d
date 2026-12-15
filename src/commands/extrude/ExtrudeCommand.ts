import Command, { EditorLike } from "../../command/Command";
import { ObjectPicker } from "../../command/ObjectPicker";
import { PointPicker } from "../../command/point-picker/PointPicker";
import type { Vec3Like } from "../../kernel/types";
import { V3_Y, V3_Z, quatFromUnitVectors, quatMultiply, v3ApplyQuat, v3Len, v3Norm, v3Sub } from "../../kernel/math";
import { SelectionMode } from "../../selection/SelectionModeSet";
import * as visual from "../../visual_model/VisualModel";
import { MultiBooleanFactory } from "../boolean/BooleanFactory";
import { PossiblyBooleanKeyboardGizmo } from "../boolean/BooleanKeyboardGizmo";
import { PhantomLineFactory } from "../line/LineFactory";
import { ExtrudeDialog } from "./ExtrudeDialog";
import { CurveExtrudeFactory, FaceExtrudeFactory, MultiExtrudeFactory, PossiblyBooleanExtrudeFactory, RegionExtrudeFactory } from "./ExtrudeFactory";
import { ExtrudeGizmo } from "./ExtrudeGizmo";
import { ExtrudeKeyboardGizmo } from "./ExtrudeKeyboardGizmo";

const Y2Z = quatFromUnitVectors(V3_Y, V3_Z);

export class ExtrudeCommand extends Command {
    point?: Vec3Like;

    async execute(): Promise<void> {
        const { selection: { selected } } = this.editor;

        const extrude = ExtrudeFactory(this.editor).resource(this);

        const gizmo = new ExtrudeGizmo(extrude, this.editor);
        const booleanKeyboard = new PossiblyBooleanKeyboardGizmo("extrude", this.editor);
        const directionKeyboard = new ExtrudeKeyboardGizmo(this.editor);
        const dialog = new ExtrudeDialog(extrude, this.editor.signals);

        booleanKeyboard.prepare(extrude).resource(this);
        directionKeyboard.execute(onKeyPress(extrude, gizmo, dialog).bind(this)).resource(this);

        gizmo.setPosition(this.point ?? extrude.center);
        gizmo.alignToAxis(extrude.direction, V3_Y);

        gizmo.execute(async params => {
            await extrude.update();
            booleanKeyboard.toggle(extrude.isOverlapping);
            dialog.render();
        }).resource(this);

        dialog.execute(params => {
            gizmo.render(params);
            extrude.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        dialog.prompt("Select target bodies", () => {
            const objectPicker = new ObjectPicker(this.editor);
            objectPicker.selection.selected.add(extrude.targets);
            return objectPicker.execute(async delta => {
                const targets = [...objectPicker.selection.selected.solids];
                extrude.targets = targets;
                await extrude.update();
                booleanKeyboard.toggle(extrude.isOverlapping);
            }, 1, Number.MAX_SAFE_INTEGER, SelectionMode.Solid).resource(this)
        }, async () => {
            extrude.targets = [];
            await extrude.update();
            booleanKeyboard.toggle(extrude.isOverlapping);
        });

        await this.finished;

        const results = await extrude.commit() as visual.Solid[];
        selected.add(results);

        for (const face of selected.faces) { selected.removeFace(face) }
        for (const region of selected.regions) { selected.removeRegion(region) }
    }
}

function ExtrudeFactory(editor: EditorLike) {
    const { db, materials, signals, selection: { selected } } = editor;

    const factories = [];
    const targets = [...selected.solids];
    for (const region of selected.regions) {
        const phantom = new RegionExtrudeFactory(db, materials, signals);
        phantom.regions = [region];
        factories.push(phantom);
    }
    const faceParents = new Set<visual.Solid>();
    for (const face of selected.faces) {
        const phantom = new FaceExtrudeFactory(db, materials, signals);
        phantom.face = face;
        faceParents.add(face.parentItem);
        factories.push(phantom);
    }
    for (const curve of selected.curves) {
        const phantom = new CurveExtrudeFactory(db, materials, signals);
        phantom.curves = [curve];
        factories.push(phantom);
    }
    const phantom = new MultiExtrudeFactory(factories);
    const bool = new MultiBooleanFactory(db, materials, signals);
    const extrude = new PossiblyBooleanExtrudeFactory(bool, phantom);
    extrude.targets = [...faceParents, ...targets];
    return extrude;
}

export function onKeyPress(factory: PossiblyBooleanExtrudeFactory, gizmo: ExtrudeGizmo, dialog: ExtrudeDialog) {
    return async function (this: Command, s: string) {
        switch (s) {
            case 'pivot': {
                gizmo.disable();
                const pointPicker = new PointPicker(this.editor);
                await pointPicker.execute(({ point: pivot, info: { snap } }) => {
                    const { orientation } = snap.project(pivot);
                    factory.direction = v3ApplyQuat(V3_Z, orientation);
                    gizmo.setPosition(pivot);
                    gizmo.setOrientation(quatMultiply(orientation, Y2Z));
                }).resource(this);
                gizmo.enable();
                break;
            }
            case 'free':
                const editor = this.editor;
                const line = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
                const pointPicker = new PointPicker(editor);
                const center = factory.center;
                pointPicker.addAxesAt(center);
                gizmo.disable();
                line.p1 = center;
                await pointPicker.execute(({ point: p2 }) => {
                    line.p2 = p2;
                    const delta = v3Sub(p2, center);
                    factory.distance1 = v3Len(delta);
                    factory.direction = v3Norm(delta);
                    line.update();
                    factory.update();
                    dialog.render();
                    gizmo.alignToAxis(factory.direction, V3_Y);
                    gizmo.render(factory);
                }).resource(this);
                line.cancel();
                gizmo.enable();
        }
    }
}