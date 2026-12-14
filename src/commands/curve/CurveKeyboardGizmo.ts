import { AbstractCommandKeyboardInput, CommandKeyboardInput, EditorLike } from "../../command/CommandKeyboardInput";
import * as gk from '../../kernel/kernel';

const commands = new Array<string>();
const map: Record<string, number> = {
    // 'gizmo:curve:line-segment': gk.SpaceType.LineSegment3D,
    // 'gizmo:curve:polyline': gk.SpaceType.Polyline3D,
    'gizmo:curve:hermite': gk.SpaceType.Hermit3D,
    'gizmo:curve:bezier': gk.SpaceType.Bezier3D,
    'gizmo:curve:nurbs': gk.SpaceType.Nurbs3D,
    'gizmo:curve:cubic-spline': gk.SpaceType.CubicSpline3D,
    // 'gizmo:curve:arc': gk.SpaceType.Arc3D,
}
for (const key in map) commands.push(key);
commands.push('gizmo:curve:undo');

export type CurveKeyboardEvent = { tag: 'type', type: number } | { tag: 'undo' }

export class CurveKeyboardGizmo extends AbstractCommandKeyboardInput<(e: CurveKeyboardEvent) => void> {
    constructor(editor: EditorLike) {
        super('curve', editor, commands);
    }

    resolve(cb: (e: CurveKeyboardEvent) => void, command: string) {
        switch (command) {
            case 'gizmo:curve:undo':
                cb({ tag: 'undo' });
                break;
            default:
                cb({ tag: 'type', type: map[command] });
        }
    }
}

export type LineKeyboardEvent = { tag: 'undo' };
export class LineKeyboardGizmo extends AbstractCommandKeyboardInput<(e: LineKeyboardEvent) => void> {
    constructor(editor: EditorLike) {
        super('line', editor, ['gizmo:line:undo']);
    }

    resolve(cb: (e: LineKeyboardEvent) => void, command: string) {
        switch (command) {
            case 'gizmo:line:undo':
                cb({ tag: 'undo' });
                break;
        }
    }
}
