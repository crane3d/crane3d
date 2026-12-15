/**
 * @jest-environment ./__tests__/jsdom-env.js
 */
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import * as gk from '../../src/kernel/kernel';
import { AbstractDialog } from '../../src/command/AbstractDialog';
import { EditorSignals } from '../../src/editor/EditorSignals';

import { RadialArrayDialog } from '../../src/commands/array/RadialArrayDialog';
import { RectangularArrayDialog } from '../../src/commands/array/RectangularArrayDialog';
import { BooleanDialog } from '../../src/commands/boolean/BooleanDialog';
import { CutDialog } from '../../src/commands/boolean/CutDialog';
import { BoxDialog } from '../../src/commands/box/BoxDialog';
import { CharacterCurveDialog } from '../../src/commands/character-curve/CharacterCurveDialog';
import { CircleDialog } from '../../src/commands/circle/CircleDialog';
import { BridgeCurvesDialog } from '../../src/commands/curve/BridgeCurvesDialog';
import { TrimDialog } from '../../src/commands/curve/TrimDialog';
import { EditCylinderDialog } from '../../src/commands/cylinder/EditCylinderDialog';
import { EvolutionDialog } from '../../src/commands/evolution/EvolutionDialog';
import { PipeDialog } from '../../src/commands/evolution/PipeDialog';
import { RevolutionDialog } from '../../src/commands/evolution/RevolutionDialog';
import { ExportDialog } from '../../src/commands/export/ExportDialog';
import { ExtensionShellDialog } from '../../src/commands/extend/ExtensionShellDialog';
import { ExtrudeDialog } from '../../src/commands/extrude/ExtrudeDialog';
import { FilletDialog } from '../../src/commands/fillet/FilletDialog';
import { SlotDialog } from '../../src/commands/hole/SlotDialog';
import { LoftDialog } from '../../src/commands/loft/LoftDialog';
import { MaterialDialog } from '../../src/commands/material/MaterialDialog';
import { MirrorDialog } from '../../src/commands/mirror/MirrorDialog';
import { OffsetFaceDialog } from '../../src/commands/modifyface/OffsetFaceDialog';
import { MultilineDialog } from '../../src/commands/multiline/MultilineDialog';
import { RectangleDialog } from '../../src/commands/rect/RectangleDialog';
import { SpiralDialog } from '../../src/commands/spiral/SpiralDialog';
import { ThinSolidDialog } from '../../src/commands/thin-solid/ThinSolidDialog';
import { MoveDialog } from '../../src/commands/translate/MoveDialog';
import { RotateDialog } from '../../src/commands/translate/RotateDialog';
import { ScaleDialog } from '../../src/commands/translate/ScaleDialog';

interface DialogCase {
    id: string;
    create: (signals: EditorSignals) => { dialog: AbstractDialog<any>; params: any };
}

const ALL_COMMAND_DIALOGS: DialogCase[] = [
    {
        id: 'RadialArrayDialog',
        create: (s) => {
            const params = { step1: 1, num1: 1, degrees: 360, num2: 4 } as any;
            return { dialog: new RadialArrayDialog(params, s), params };
        },
    },
    {
        id: 'RectangularArrayDialog',
        create: (s) => {
            const params = { distance1: 2, distance2: 2, num1: 3, num2: 3, step1: 1, step2: 1 } as any;
            return { dialog: new RectangularArrayDialog(params, s), params };
        },
    },
    {
        id: 'BooleanDialog',
        create: (s) => {
            const params = { mergingFaces: true, mergingEdges: true, keepTools: false } as any;
            return { dialog: new BooleanDialog(params, s), params };
        },
    },
    {
        id: 'CutDialog',
        create: (s) => {
            const params = { mergingFaces: true, mergingEdges: false } as any;
            return { dialog: new CutDialog(params, s), params };
        },
    },
    {
        id: 'BoxDialog',
        create: (s) => {
            const params = { width: 2, length: 3, height: 4 } as any;
            return { dialog: new BoxDialog(params, s), params };
        },
    },
    {
        id: 'CharacterCurveDialog',
        create: (s) => {
            const params = { tMin: 0, tMax: 1, argument: 't', xFunction: 't', yFunction: 'sin(t)', zFunction: '0' } as any;
            return { dialog: new CharacterCurveDialog(params, s), params };
        },
    },
    {
        id: 'CircleDialog',
        create: (s) => {
            const params = { radius: 2.5 } as any;
            return { dialog: new CircleDialog(params, s), params };
        },
    },
    {
        id: 'BridgeCurvesDialog',
        create: (s) => {
            const params = { t1: 0, t2: 1, sense1: 1, sense2: 1, tension1: 1, tension2: 1, mating1: 1, mating2: 1, type: 0 } as any;
            return { dialog: new BridgeCurvesDialog(params, s), params };
        },
    },
    {
        id: 'TrimDialog',
        create: (s) => {
            const params = {};
            return { dialog: new TrimDialog(params, s), params };
        },
    },
    {
        id: 'EditCylinderDialog',
        create: (s) => {
            const params = { radius: 1.5, height: 5 } as any;
            return { dialog: new EditCylinderDialog(params, s), params };
        },
    },
    {
        id: 'EvolutionDialog',
        create: (s) => {
            const params = { thickness1: 0, thickness2: 0, mode: 0 } as any;
            return { dialog: new EvolutionDialog(params, s), params };
        },
    },
    {
        id: 'PipeDialog',
        create: (s) => {
            const params = { vertexCount: 8, sectionSize: 0.5, thickness1: 0, thickness2: 0, degrees: 0 } as any;
            return { dialog: new PipeDialog(params, s), params };
        },
    },
    {
        id: 'RevolutionDialog',
        create: (s) => {
            const params = { thickness1: 0, thickness2: 0, side1: 360, side2: 0, shape: 0 } as any;
            return { dialog: new RevolutionDialog(params, s), params };
        },
    },
    {
        id: 'ExportDialog',
        create: (s) => {
            const params = { sag: 0.1, angle: 0.5, length: 0, maxCount: 1000 } as any;
            return { dialog: new ExportDialog(params, s), params };
        },
    },
    {
        id: 'ExtensionShellDialog',
        create: (s) => {
            const params = { distance: 1, type: 0 } as any;
            return { dialog: new ExtensionShellDialog(params, s), params };
        },
    },
    {
        id: 'ExtrudeDialog',
        create: (s) => {
            const params = { distance1: 2, distance2: 0, race1: 0, race2: 0, thickness1: 0, thickness2: 0 } as any;
            return { dialog: new ExtrudeDialog(params, s), params };
        },
    },
    {
        id: 'FilletDialog',
        create: (s) => {
            const params = {
                distance1: 0.5, distance2: 0.5, conic: 0.5, begLength: 0, endLength: 0,
                form: gk.SmoothForm.Fillet, smoothCorner: gk.CornerForm.uniform, prolong: false, keepCant: 0,
            } as any;
            return { dialog: new FilletDialog(params, 'user', s), params };
        },
    },
    {
        id: 'SlotDialog',
        create: (s) => {
            const params = {
                width: 1, depth: 2, floorRadius: 0.2, tailAngle: 0, bottomWidth: 1,
                bottomDepth: 1, placeAngle: 0, azimuthAngle: 0, type: 0,
            } as any;
            return { dialog: new SlotDialog(params, s), params };
        },
    },
    {
        id: 'LoftDialog',
        create: (s) => {
            const params = { thickness1: 0, thickness2: 0, closed: false } as any;
            return { dialog: new LoftDialog(params, s), params };
        },
    },
    {
        id: 'MaterialDialog',
        create: (s) => {
            const params = new THREE.MeshPhysicalMaterial({ color: 0xff8800, metalness: 0.2, roughness: 0.5 });
            return { dialog: new MaterialDialog(params, s), params };
        },
    },
    {
        id: 'MirrorDialog',
        create: (s) => {
            const params = { shouldUnion: false, shouldCut: false } as any;
            return { dialog: new MirrorDialog(params, s), params };
        },
    },
    {
        id: 'OffsetFaceDialog',
        create: (s) => {
            const params = { distance: 1, degrees: 0 } as any;
            return { dialog: new OffsetFaceDialog(params, 'user', s), params };
        },
    },
    {
        id: 'MultilineDialog',
        create: (s) => {
            const params = { begTipType: 0, endTipType: 0, radius: 0.5 } as any;
            return { dialog: new MultilineDialog(params, s), params };
        },
    },
    {
        id: 'RectangleDialog',
        create: (s) => {
            const params = { width: 4, length: 6 } as any;
            return { dialog: new RectangleDialog(params, s), params };
        },
    },
    {
        id: 'SpiralDialog',
        create: (s) => {
            const params = { step: 1, radius: 2, degrees: 720 } as any;
            return { dialog: new SpiralDialog(params, s), params };
        },
    },
    {
        id: 'ThinSolidDialog',
        create: (s) => {
            const params = { thickness1: 0.5, thickness2: 0 } as any;
            return { dialog: new ThinSolidDialog(params, s), params };
        },
    },
    {
        id: 'MoveDialog',
        create: (s) => {
            const params = { move: new THREE.Vector3(1, 2, 3) } as any;
            return { dialog: new MoveDialog(params, s), params };
        },
    },
    {
        id: 'RotateDialog',
        create: (s) => {
            const params = { axis: new THREE.Vector3(0, 0, 1), degrees: 45 } as any;
            return { dialog: new RotateDialog(params, s), params };
        },
    },
    {
        id: 'ScaleDialog',
        create: (s) => {
            const params = { scale: new THREE.Vector3(1, 1, 1) } as any;
            return { dialog: new ScaleDialog(params, s), params };
        },
    },
];

describe('All Command Dialogs UI & Event Handling Suite (29/29 Coverage)', () => {
    test('command dialogs stay outside the scrolling Snaps and Planes panel', () => {
        const html = fs.readFileSync(path.resolve(__dirname, '../../src/index.html'), 'utf8');
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const host = doc.querySelector('crane3d-viewport > crane3d-dialog');
        expect(host).not.toBeNull();
        expect(doc.querySelector('.gui-right-dock-card > .gui-snaps-section + .gui-planes-section')).not.toBeNull();
        expect(host!.closest('.gui-right-dock-card')).toBeNull();
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    test('test registry covers 100% of *Dialog.tsx files in src/commands (sync guard)', () => {
        const commandsRoot = path.resolve(__dirname, '../../src/commands');
        const found: string[] = [];
        const walk = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith('Dialog.tsx')) found.push(entry.name.replace(/\.tsx$/, ''));
            }
        };
        walk(commandsRoot);
        expect(found.sort()).toEqual(ALL_COMMAND_DIALOGS.map(d => d.id).sort());
    });

    test.each(ALL_COMMAND_DIALOGS)('$id mounts, renders controls, handles input events safely, and finishes/cancels cleanly', async ({ create }) => {
        const sigs = new EditorSignals();
        const added = jest.fn();
        const removed = jest.fn();
        sigs.dialogAdded.add(added);
        sigs.dialogRemoved.add(removed);

        const { dialog } = create(sigs);

        // Precondition guard: finish/cancel before execute must throw
        expect(() => dialog.finish()).toThrow('invalid precondition');
        expect(() => dialog.cancel()).toThrow('invalid precondition');

        const onUpdate = jest.fn();
        const execPromise = dialog.execute(onUpdate);
        expect(added).toHaveBeenCalledWith(dialog);

        const container = document.createElement('div');
        container.className = 'gui-dialog-container';
        document.body.appendChild(container);
        container.appendChild(dialog);
        expect(dialog.name.length).toBeGreaterThan(0);

        const controls = dialog.querySelectorAll('input, select, crane3d-number-scrubber, crane3d-prompt');
        expect(controls.length).toBeGreaterThan(0);

        // Exercise interactive controls and verify event propagation is stopped & params callback fires
        const clickBubble = jest.fn();
        container.addEventListener('click', clickBubble);

        for (const el of Array.from(controls)) {
            const tag = el.tagName;
            if (tag === 'CRANE3D-NUMBER-SCRUBBER') {
                el.setAttribute('value', '3.5');
                el.dispatchEvent(new Event('change', { bubbles: true }));
            } else if (el instanceof HTMLInputElement) {
                if (el.type === 'checkbox') {
                    el.checked = !el.checked;
                    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                } else if (el.type === 'radio') {
                    el.checked = true;
                    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                } else if (el.type === 'text') {
                    el.value = '2*t';
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                } else if (el.type === 'color') {
                    el.value = '#336699';
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }
            } else if (el instanceof HTMLSelectElement) {
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }

        const hasMutableControl = Array.from(controls).some(el => el.tagName !== 'CRANE3D-PROMPT');
        if (hasMutableControl) {
            expect(onUpdate).toHaveBeenCalled();
        }
        expect(clickBubble).not.toHaveBeenCalled();
        container.removeEventListener('click', clickBubble);

        // Finish resolves cleanly and dispatches dialogRemoved
        dialog.finish();
        await expect(execPromise).resolves.toBeUndefined();
        expect(removed).toHaveBeenCalledTimes(1);

        // Calling finish/cancel again after finished is a safe no-op (must not crash)
        expect(() => dialog.finish()).not.toThrow();
        expect(() => dialog.cancel()).not.toThrow();
    });

    test('AbstractDialog throws invalid state if input event fires after dialog finishes, and supports cancel()', async () => {
        const sigs = new EditorSignals();
        const params = { radius: 1 } as any;
        const dialog = new CircleDialog(params, sigs);
        const execPromise = dialog.execute(() => { });
        document.body.appendChild(dialog);

        dialog.cancel();
        await expect(execPromise).rejects.toBeDefined();

        const scrubber = dialog.querySelector('crane3d-number-scrubber') as HTMLElement;
        expect(scrubber).not.toBeNull();
        expect(() => {
            (dialog as any).onChange({ target: scrubber, stopPropagation: jest.fn() });
        }).toThrow('invalid state');
    });

    test('MaterialDialog handles MeshBasicMaterial and rejects unsupported material types cleanly', () => {
        const sigs = new EditorSignals();
        const basic = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
        const dlgBasic = new MaterialDialog(basic, sigs);
        document.body.appendChild(dlgBasic);
        expect(dlgBasic.querySelector('input[name="depthFunc"]')).not.toBeNull();
        expect(dlgBasic.querySelector('crane3d-number-scrubber[name="opacity"]')).not.toBeNull();

        const unsupported = new THREE.MeshLambertMaterial() as any;
        const dlgBad = new MaterialDialog(unsupported, sigs);
        expect(() => dlgBad.render()).toThrow('not yet supported');
    });
});
