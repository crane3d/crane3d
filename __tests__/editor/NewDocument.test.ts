/**
 * @jest-environment jsdom
 */
import * as THREE from 'three';
import { ipcRenderer } from 'electron';
import { ThreePointBoxFactory } from '../../src/commands/box/BoxFactory';
import { Editor } from '../../src/editor/Editor';
import { getKernel } from '../../src/kernel/index';

describe('New Document (file:new / Editor.clear)', () => {
    beforeAll(() => {
        if (typeof performance.mark !== 'function') {
            (performance as unknown as Record<string, unknown>).mark = () => undefined;
        }
        if (typeof performance.measure !== 'function') {
            (performance as unknown as Record<string, unknown>).measure = () => undefined;
        }
    });

    let editor: Editor;

    beforeEach(() => {
        jest.clearAllMocks();
        editor = new Editor();
    });

    afterEach(() => {
        editor.history.clear();
        editor.originator.clear();
        editor.dispose();
    });

    test('clears solids, history, selection, and document state in-process without invoking reload IPC', async () => {
        const kernel = getKernel();
        const baselineHandles = kernel.lifecycle.getHandleStats();

        // Populate document with a solid, history entry, selection, and file metadata
        const before = editor.originator.saveToMemento();
        const box = new ThreePointBoxFactory(editor.db, editor.materials, editor.signals);
        box.p1 = new THREE.Vector3(0, 0, 0);
        box.p2 = new THREE.Vector3(4, 0, 0);
        box.p3 = new THREE.Vector3(4, 4, 0);
        box.p4 = new THREE.Vector3(4, 4, 4);
        const item = await box.commit();

        editor.history.add('Create Box', before);
        editor.selection.selected.addSolid(item);
        editor.setCurrentDocument('/tmp/demo.crane', true);

        expect(editor._db.items.length).toBe(1);
        expect(editor.history.undoStack.length).toBe(1);
        expect(editor.selection.selected.solids.size).toBe(1);
        expect(editor.currentFilePath).toBe('/tmp/demo.crane');
        expect(editor.isDirty).toBe(true);

        const signalsFired: string[] = [];
        const b1 = editor.signals.backupLoaded.add(() => signalsFired.push('backupLoaded'));
        const b2 = editor.signals.sceneGraphChanged.add(() => signalsFired.push('sceneGraphChanged'));
        const b3 = editor.signals.selectionChanged.add(() => signalsFired.push('selectionChanged'));
        const b4 = editor.signals.documentChanged.add(() => signalsFired.push('documentChanged'));

        const invokeMock = jest.fn();
        const prevInvoke = (ipcRenderer as unknown as Record<string, unknown>).invoke;
        (ipcRenderer as unknown as Record<string, unknown>).invoke = invokeMock;

        try {
            await editor.clear();
        } finally {
            (ipcRenderer as unknown as Record<string, unknown>).invoke = prevInvoke;
            b1.detach();
            b2.detach();
            b3.detach();
            b4.detach();
        }

        // Must NOT invoke 'reload' (which previously crashed the renderer in Electron)
        expect(invokeMock).not.toHaveBeenCalledWith('reload');

        // Document state is completely reset
        expect(editor._db.items.length).toBe(0);
        expect(editor.scene.visibleObjects.length).toBe(0);
        expect(editor.history.undoStack.length).toBe(0);
        expect(editor.history.redoStack.length).toBe(0);
        expect(editor.selection.selected.solids.size).toBe(0);
        expect(editor.currentFilePath).toBeUndefined();
        expect(editor.isDirty).toBe(false);

        // UI & viewport update signals were dispatched
        expect(signalsFired).toContain('documentChanged');
        expect(signalsFired).toContain('selectionChanged');
        expect(signalsFired).toContain('sceneGraphChanged');
        expect(signalsFired).toContain('backupLoaded');

        // SMLib native handles from the cleared document and history are released
        const afterClearHandles = kernel.lifecycle.getHandleStats();
        expect(afterClearHandles.activeBrepCount).toBe(baselineHandles.activeBrepCount);

        // Modeling continues cleanly in the new empty document
        const box2 = new ThreePointBoxFactory(editor.db, editor.materials, editor.signals);
        box2.p1 = new THREE.Vector3(0, 0, 0);
        box2.p2 = new THREE.Vector3(2, 0, 0);
        box2.p3 = new THREE.Vector3(2, 2, 0);
        box2.p4 = new THREE.Vector3(2, 2, 2);
        await box2.commit();
        expect(editor._db.items.length).toBe(1);
    });
});
