import { getKernel, HandleRef, type Vec3Like } from '../../kernel/index';
import { atan2Rad, quatFromUnitVectors, quatIdentity, V3_Y, V3_Z, V3_ZERO, v3, v3ApplyQuat, v3Cross, v3Norm, v3Sub } from '../../kernel/math';
import Command from "../../command/Command";
import { AxisHelper } from "../../command/MiniGizmos";
import { PointPicker } from "../../command/point-picker/PointPicker";
import { AxisSnap } from "../../editor/snaps/AxisSnap";
import { PlaneSnap } from "../../editor/snaps/PlaneSnap";
import { PointSnap } from "../../editor/snaps/PointSnap";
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

        const defaultPosition = this.computeCentroid(move.items);
        const defaultOrientation = quatIdentity();

        const line = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        const pointPicker = new PointPicker(editor);
        const { point: p1 } = await pointPicker.execute({ default: { position: defaultPosition, orientation: defaultOrientation } }).resource(this);
        line.p1 = p1;
        const { point: p2 } = await pointPicker.execute(({ point: p2 }) => {
            line.p2 = p2;
            move.move = v3Sub(p2, p1);
            move.update();
            line.update();
            dialog.render();
        }, { default: { position: V3_ZERO, orientation: defaultOrientation } }).resource(this);
        move.move = v3Sub(p2, p1);
        line.cancel();
        dialog.finish();

        const selection = await move.commit();
        this.editor.selection.selected.add(selection);

        this.editor.enqueue(new MoveItemCommand(this.editor), false);
    }

    protected abstract makeFactory(): Promise<MoveFactoryLike>;
}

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

export abstract class AbstractFreestyleRotateCommand extends Command {
    async execute(): Promise<void> {
        const { editor } = this;

        const rotate = await this.makeFactory();
        await rotate.showPhantoms();

        const gizmo = new RotateGizmo(rotate, editor);
        const dialog = new RotateDialog(rotate, editor.signals);

        dialog.execute(async (params) => {
            await rotate.update();
        }).resource(this).then(() => this.finish(), () => this.cancel());

        const axisLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        let pointPicker = new PointPicker(editor);
        const { point: p1 } = await pointPicker.execute().resource(this);
        axisLine.p1 = p1;
        rotate.pivot = p1;
        pointPicker.straightSnaps.delete(AxisSnap.Z);

        const { point: p2 } = await pointPicker.execute(({ point: p2 }) => {
            axisLine.p2 = p2;
            axisLine.update();
        }).resource(this);
        rotate.axis = v3Norm(v3Sub(p2, p1));

        const axisHelper = new AxisHelper(this.editor.gizmos.default.line, true).resource(this);
        axisHelper.position.set(p1.x, p1.y, p1.z);
        const axisQ = quatFromUnitVectors(V3_Y, rotate.axis);
        axisHelper.quaternion.set(axisQ.x, axisQ.y, axisQ.z, axisQ.w);
        this.editor.helpers.add(axisHelper);

        const referenceLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        referenceLine.p1 = p1;
        const { point: p3 } = await pointPicker.execute(({ point: p3 }) => {
            referenceLine.p2 = p3;
            referenceLine.update();
        }).resource(this);
        referenceLine.cancel();
        const reference = v3Norm(v3Sub(p3, p1));

        const angleLine = new PhantomLineFactory(editor.db, editor.materials, editor.signals).resource(this);
        angleLine.p1 = p1;

        pointPicker = new PointPicker(this.editor);
        pointPicker.restrictToPlane(new PlaneSnap(rotate.axis, p1));
        pointPicker.addSnap(new AxisSnap("180", reference, p1));
        pointPicker.addSnap(new AxisSnap("90", v3Norm(v3Cross(reference, rotate.axis)), p1));

        const quat = quatFromUnitVectors(rotate.axis, V3_Z);
        const referenceOnZ = v3Norm(v3ApplyQuat(reference, quat));
        await pointPicker.execute(({ point: p3 }) => {
            angleLine.p2 = p3;
            angleLine.update();
            const transformation = v3ApplyQuat(v3Sub(p3, p1), quat);

            const angle = atan2Rad(transformation.y, transformation.x) - atan2Rad(referenceOnZ.y, referenceOnZ.x);
            rotate.angle = angle;
            rotate.update();
            dialog.render();
            gizmo.render(rotate);
        }).resource(this);

        angleLine.cancel();
        axisLine.cancel();
        dialog.finish();

        const selection = await rotate.commit();
        this.editor.selection.selected.add(selection);

        this.editor.enqueue(new RotateCommand(this.editor), false);
    }

    protected abstract makeFactory(): Promise<RotateFactoryLike>;
}

export class FreestyleMoveItemCommand extends AbstractFreestyleMoveCommand {
    protected async makeFactory(): Promise<MoveItemFactory> {
        const { editor } = this;
        const objects = [...editor.selection.selected.solids, ...editor.selection.selected.curves];
        const centroid = this.computeCentroid(objects);

        const move = new MoveItemFactory(editor.db, editor.materials, editor.signals).resource(this);
        move.pivot = centroid;
        move.items = objects;
        return move;
    }
}

export class FreestyleItemScaleCommand extends AbstractFreestyleScaleCommand {
    protected async makeFactory() {
        const { editor } = this;
        const objects = [...editor.selection.selected.solids, ...editor.selection.selected.curves];

        const scale = new ProjectingFreestyleScaleFactory(editor.db, editor.materials, editor.signals).resource(this);
        scale.items = objects;

        return scale;
    }
}

export class FreestyleRotateItemCommand extends AbstractFreestyleRotateCommand {
    protected async makeFactory(): Promise<RotateItemFactory> {
        const { editor } = this;
        const objects = [...editor.selection.selected.solids, ...editor.selection.selected.curves];

        const rotate = new RotateItemFactory(editor.db, editor.materials, editor.signals).resource(this);
        rotate.items = objects;
        return rotate;
    }
}

export class FreestyleDraftSolidCommand extends AbstractFreestyleRotateCommand {
    protected async makeFactory(): Promise<DraftSolidFactory> {
        const faces = [...this.editor.selection.selected.faces];
        const parent = faces[0].parentItem as visual.Solid;

        const face = faces[0];
        let normal: Vec3Like = V3_Z;
        const solidRef = this.editor.db.lookupHandle?.(parent) ?? (this.editor.db.lookup(parent) as unknown);
        if (solidRef instanceof HandleRef) {
            const info = getKernel().queries.getFaceInfo(solidRef.raw, face.faceId ?? face.index);
            if (info.ok) {
                normal = v3Norm(v3(...info.value.normalAtCentroid));
            }
        }

        const draftSolid = new DraftSolidFactory(this.editor.db, this.editor.materials, this.editor.signals).resource(this);
        draftSolid.solid = parent;
        draftSolid.faces = faces;
        draftSolid.normal = normal;
        return draftSolid;
    }
}