/**
 * @jest-environment ./__tests__/jsdom-env.js
 */
import signals from 'signals';
import * as THREE from 'three';

jest.mock('electron', () => ({
    ipcRenderer: { send: jest.fn(), on: jest.fn() },
}), { virtual: true });

import { ipcRenderer } from 'electron';
import { AbstractDialog } from '../../src/command/AbstractDialog';
import defineDialog from '../../src/components/dialog/Dialog';
import defineMenu from '../../src/components/menu/Menu';
import defineOutliner from '../../src/components/outliner/Outliner';
import definePlanes from '../../src/components/planes/Planes';
import defineSnaps from '../../src/components/snaps/Snaps';
import defineTitleBar from '../../src/components/title-bar/TitleBar';
import definePalette from '../../src/components/toolbar/Palette';
import defineToolbar from '../../src/components/toolbar/Toolbar';
import defineKeybindings from '../../src/components/viewport/Keybindings';
import defineSnapOverlay from '../../src/components/viewport/SnapOverlay';
import defineViewportHeader from '../../src/components/viewport/ViewportHeader';
import { EditorSignals } from '../../src/editor/EditorSignals';
import { PlaneDatabase } from '../../src/editor/PlaneDatabase';
import { SnapType } from '../../src/editor/snaps/SnapManager';
import { SelectionMode } from '../../src/selection/SelectionModeSet';
import * as visual from '../../src/visual_model/VisualModel';

class DummyDialog extends AbstractDialog<{ value: number }> {
    readonly name = 'Dummy';
    constructor(protected readonly params: { value: number }, sigs: EditorSignals) {
        super(sigs);
    }
    render() {
        this.innerHTML = `<div class="dummy-body">Value: ${this.params.value}</div>`;
    }
}
if (!customElements.get('dummy-test-dialog')) {
    customElements.define('dummy-test-dialog', DummyDialog);
}

function createMockEditor() {
    const editorSignals = new EditorSignals();
    const layers = new THREE.Layers();
    layers.enableAll();

    const modeSet = new Set<SelectionMode>([SelectionMode.Solid]);
    const selectionMode = {
        has: (m: SelectionMode) => modeSet.has(m),
        set: jest.fn((...modes: SelectionMode[]) => {
            modeSet.clear();
            for (const m of modes) modeSet.add(m);
            editorSignals.selectionModeChanged.dispatch(selectionMode as any);
        }),
        toggle: jest.fn((...modes: SelectionMode[]) => {
            for (const m of modes) {
                if (modeSet.has(m)) modeSet.delete(m);
                else modeSet.add(m);
            }
            editorSignals.selectionModeChanged.dispatch(selectionMode as any);
        }),
    };

    const viewportChanged = new signals.Signal();
    const fakeViewportModel = {
        changed: viewportChanged,
        camera: { isPerspectiveCamera: true, isOrthographicCamera: false },
        fov: 45,
        constructionPlane: PlaneDatabase.XY,
        isXRay: false,
        showOverlays: true,
        isRenderMode: false,
        isShowingEdges: true,
        isShowingFaces: true,
        togglePerspective: jest.fn(function (this: any) {
            this.camera.isPerspectiveCamera = !this.camera.isPerspectiveCamera;
            this.camera.isOrthographicCamera = !this.camera.isOrthographicCamera;
            viewportChanged.dispatch();
        }),
        toggleXRay: jest.fn(),
        toggleOverlays: jest.fn(),
        toggleEdges: jest.fn(),
        toggleFaces: jest.fn(),
        setMatcap: jest.fn(),
        navigate: jest.fn(),
    };

    const planesList = [PlaneDatabase.XY, PlaneDatabase.XZ, PlaneDatabase.YZ];

    const editor: any = {
        signals: editorSignals,
        enqueue: jest.fn(),
        activeViewport: fakeViewportModel,
        outliners: new Set(),
        registry: {
            addOne: jest.fn(() => ({ dispose: jest.fn() })),
        },
        keymaps: {
            getKeyBindings: jest.fn(() => []),
            findKeyBindings: jest.fn(({ command }: { command: string }) =>
                command.includes('missing') ? [] : [{ keystrokes: 'x' }]
            ),
        },
        selection: {
            mode: selectionMode,
            selected: {
                solids: new Set(),
                faces: new Set(),
                edges: new Set(),
                curves: new Set(),
                regions: new Set(),
                controlPoints: new Set(),
                empties: new Set(),
                groups: new Set(),
                has: () => false,
                [Symbol.iterator]: function* () { },
            },
        },
        db: {
            lookupId: () => 1,
            lookupTopologyItem: () => null,
        },
        scene: {
            root: { id: 0, isRoot: true, simpleName: 'Root' },
            list: () => [],
            visibility: { visibleItems: new Set(), visibleGroups: new Set() },
            parent: () => undefined,
            isVisible: () => true,
            isHidden: () => false,
            isSelectable: () => true,
            getMaterial: () => undefined,
            getName: () => undefined,
            item2key: () => 'Group,0',
            lookupGroupById: () => ({ id: 0, curves: {}, solids: {}, empties: {} }),
            selectable: { solids: new Set(), curves: new Set(), empties: new Set() },
            visibleObjects: new Set(),
            groups: {
                list: () => [],
                lookupById: () => ({ id: 0, curves: {}, solids: {}, empties: {} }),
            },
        },
        snaps: {
            enabled: true,
            snapToGrid: false,
            layers,
            options: SnapType.Basic | SnapType.Crosses,
        },
        planes: {
            all: planesList,
            add: jest.fn(),
        },
        helpers: {
            axes: {},
        },
    };

    return { editor, fakeViewportModel };
}

describe('All Crane3D HUD UI Components (Mount, Events & Exception Safety)', () => {
    let editor: any;
    let fakeViewportModel: any;

    beforeAll(() => {
        const created = createMockEditor();
        editor = created.editor;
        fakeViewportModel = created.fakeViewportModel;

        if (!customElements.get('crane3d-titlebar')) defineTitleBar(editor);
        if (!customElements.get('crane3d-palette')) definePalette(editor);
        if (!customElements.get('crane3d-viewport-header')) defineViewportHeader(editor);
        if (!customElements.get('crane3d-outliner')) defineOutliner(editor);
        if (!customElements.get('crane3d-dialog')) defineDialog(editor);
        if (!customElements.get('crane3d-toolbar')) defineToolbar(editor);
        if (!customElements.get('crane3d-snaps')) defineSnaps(editor);
        if (!customElements.get('crane3d-planes')) definePlanes(editor);
        if (!customElements.get('crane3d-keybindings')) defineKeybindings(editor);
        if (!customElements.get('crane3d-snap-overlay')) defineSnapOverlay(editor);
    });

    afterEach(() => {
        document.body.innerHTML = '';
        jest.clearAllMocks();
    });

    test('TitleBar renders fixed z-40 header, dispatches file/settings commands, and survives missing data-command', () => {
        const el = document.createElement('crane3d-titlebar');
        document.body.appendChild(el);

        const bar = el.firstElementChild as HTMLElement;
        expect(bar.className).toContain('gui-titlebar');
        expect(bar.className).toContain('fixed');
        expect(bar.className).toContain('z-40');
        expect(bar.className).toContain('h-10');
        expect(el.innerHTML).not.toContain('mt-7');

        // Default document title is Untitled with no dirty indicator
        const docEl = el.querySelector('.gui-titlebar-doc') as HTMLElement;
        expect(docEl).not.toBeNull();
        expect(docEl.textContent).toBe('Untitled');
        expect(el.querySelector('.gui-titlebar-dirty')).toBeNull();

        // Opening a Windows or Unix .crane path displays basename + dirty state updates cleanly
        editor.signals.documentChanged.dispatch({ filePath: 'C:\\projects\\housing.crane', isDirty: false });
        expect(el.querySelector('.gui-titlebar-doc')!.textContent).toBe('housing.crane');
        expect(el.querySelector('.gui-titlebar-doc')!.getAttribute('title')).toBe('C:\\projects\\housing.crane');
        expect(el.querySelector('.gui-titlebar-dirty')).toBeNull();

        editor.signals.documentChanged.dispatch({ filePath: '/tmp/bracket.crane', isDirty: true });
        expect(el.querySelector('.gui-titlebar-doc')!.textContent).toBe('bracket.crane');
        expect(el.querySelector('.gui-titlebar-dirty')).not.toBeNull();

        // Re-mounting TitleBar after editor.currentFilePath is already populated syncs immediately
        el.remove();
        editor.currentFilePath = 'D:\\models\\flying-red-crowned-crane.crane';
        editor.isDirty = false;
        const el2 = document.createElement('crane3d-titlebar');
        document.body.appendChild(el2);
        expect(el2.querySelector('.gui-titlebar-doc')!.textContent).toBe('flying-red-crowned-crane.crane');
        expect(el2.querySelector('.gui-titlebar-dirty')).toBeNull();
        editor.currentFilePath = undefined;
        el2.remove();
        document.body.appendChild(el);

        editor.signals.documentChanged.dispatch({ filePath: undefined, isDirty: false });
        expect(el.querySelector('.gui-titlebar-doc')!.textContent).toBe('Untitled');

        const received: string[] = [];
        el.addEventListener('file:new', () => received.push('file:new'));
        const newItem = el.querySelector('li[data-command="file:new"]') as HTMLElement;
        expect(newItem).not.toBeNull();
        newItem.click();
        expect(received).toEqual(['file:new']);

        // Window maximize on double click
        bar.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(ipcRenderer.send).toHaveBeenCalledWith('window-event', 'window-maximize');

        // Missing data-command logs error instead of throwing uncaught exception
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        newItem.removeAttribute('data-command');
        expect(() => newItem.click()).not.toThrow();
        expect(errSpy).toHaveBeenCalled();
        errSpy.mockRestore();
    });

    test('Palette renders horizontal bar with 14 top-level controls, bottom tooltips, downward clamped submenu & safe pointer events', () => {
        const el = document.createElement('crane3d-palette');
        document.body.appendChild(el);

        const bar = el.querySelector('.gui-palette-bar');
        expect(bar).not.toBeNull();

        const sections = el.querySelectorAll('.gui-palette-bar > section');
        expect(sections.length).toBe(2);
        expect(sections[0].children.length).toBe(10); // 10 curve tools
        expect(sections[1].children.length).toBe(4);  // 4 solid primitives

        const firstCmd = el.querySelector('crane3d-command[name="line"]') as any;
        expect(firstCmd.tooltipPlacement).toBe('bottom');

        // Clicking command enqueues command & stops propagation
        const parentClick = jest.fn();
        document.body.addEventListener('click', parentClick);
        (firstCmd.querySelector('div') as HTMLElement).click();
        expect(editor.enqueue).toHaveBeenCalledTimes(1);
        expect(parentClick).not.toHaveBeenCalled();
        document.body.removeEventListener('click', parentClick);

        // ButtonGroup opens downward submenu and cleans up on pointerup (and ignores wrong pointerId)
        const group = el.querySelector('crane3d-button-group') as HTMLElement;
        group.getBoundingClientRect = () => ({
            left: 300, top: 50, right: 332, bottom: 82, width: 32, height: 32, x: 300, y: 50, toJSON: () => ({}),
        });

        const downEvt = new MouseEvent('pointerdown', { bubbles: true, clientX: 316, clientY: 66 });
        Object.defineProperty(downEvt, 'pointerId', { value: 1 });
        group.dispatchEvent(downEvt);

        const moveEvt = new MouseEvent('pointermove', { bubbles: true, clientX: 316, clientY: 90 });
        Object.defineProperty(moveEvt, 'pointerId', { value: 1 });
        window.dispatchEvent(moveEvt);

        const submenu = document.body.querySelector('section.fixed.z-50') as HTMLElement;
        expect(submenu).not.toBeNull();
        expect(parseFloat(submenu.style.top)).toBeGreaterThanOrEqual(86); // pos.bottom + 4
        expect(parseFloat(submenu.style.left)).toBeGreaterThanOrEqual(8);

        // Mismatched pointerId on pointerup must NOT close or throw
        const wrongUp = new MouseEvent('pointerup', { bubbles: true });
        Object.defineProperty(wrongUp, 'pointerId', { value: 99 });
        expect(() => window.dispatchEvent(wrongUp)).not.toThrow();
        expect(document.body.querySelector('section.fixed.z-50')).not.toBeNull();

        // Matching pointerId cleans up submenu
        const upEvt = new MouseEvent('pointerup', { bubbles: true });
        Object.defineProperty(upEvt, 'pointerId', { value: 1 });
        window.dispatchEvent(upEvt);
        expect(document.body.querySelector('section.fixed.z-50')).toBeNull();
    });

    test('ViewportHeader resolves viewport via closest() when nested inside .gui-top-stack and handles selection/ortho/cplane events', () => {
        const vp = document.createElement('crane3d-viewport') as any;
        vp.model = fakeViewportModel;
        const topStack = document.createElement('div');
        topStack.className = 'gui-top-stack';
        const header = document.createElement('crane3d-viewport-header');
        topStack.appendChild(header);
        vp.appendChild(topStack);
        document.body.appendChild(vp);

        expect(header.querySelector('.gui-viewport-header-row')).not.toBeNull();

        // Click Edge selection mode (normal click calls set, shift click calls toggle)
        const edgeInput = header.querySelector('input[id^="edge_"]') as HTMLInputElement;
        edgeInput.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: false }));
        expect(editor.selection.mode.set).toHaveBeenCalledWith(SelectionMode.CurveEdge, SelectionMode.Curve);

        edgeInput.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
        expect(editor.selection.mode.toggle).toHaveBeenCalledWith(SelectionMode.CurveEdge, SelectionMode.Curve);

        // Toggle perspective / orthographic
        const orthoInput = header.querySelector('input[id^="ortho_"]') as HTMLInputElement;
        orthoInput.click();
        expect(fakeViewportModel.togglePerspective).toHaveBeenCalledTimes(1);

        // Non-XY construction plane renders centered .gui-cplane-pill
        fakeViewportModel.constructionPlane = PlaneDatabase.XZ;
        fakeViewportModel.changed.dispatch();
        const pill = header.querySelector('.gui-cplane-pill');
        expect(pill).not.toBeNull();
        expect(pill!.textContent).toContain(PlaneDatabase.XZ.name);
        fakeViewportModel.constructionPlane = PlaneDatabase.XY;
    });

    test('Outliner renders transparent passthrough structure (.gui-outliner-header & .gui-outliner-list)', () => {
        const el = document.createElement('crane3d-outliner');
        document.body.appendChild(el);

        expect(el.querySelector('.gui-outliner-header')).not.toBeNull();
        expect(el.querySelector('.gui-outliner-list')).not.toBeNull();

        // Create group button enqueues GroupSelectedCommand
        const createBtn = el.querySelector('.gui-outliner-header button') as HTMLButtonElement;
        createBtn.click();
        expect(editor.enqueue).toHaveBeenCalledTimes(1);
    });

    test('Dialog shell mounts .gui-dialog-container on dialogAdded, wires OK/Cancel, and updates failure/success classes', async () => {
        const shell = document.createElement('crane3d-dialog');
        document.body.appendChild(shell);

        const dummy = new DummyDialog({ value: 42 }, editor.signals);
        const execPromise = dummy.execute(() => { });

        expect(shell.querySelector('.gui-dialog-container')).not.toBeNull();
        expect(shell.textContent).toContain('Dummy');
        expect(shell.textContent).toContain('Value: 42');

        editor.signals.factoryUpdateFailed.dispatch(new Error('invalid geometry'));
        expect(shell.classList.contains('failure')).toBe(true);

        editor.signals.factoryUpdated.dispatch();
        expect(shell.classList.contains('failure')).toBe(false);
        expect(shell.classList.contains('success')).toBe(true);

        // Clicking OK finishes dialog and removes shell body
        const okBtn = Array.from(shell.querySelectorAll('button')).find(b => b.textContent === 'OK')!;
        okBtn.click();
        await expect(execPromise).resolves.toBeUndefined();
        expect(shell.querySelector('.gui-dialog-container')).toBeNull();
    });

    test('Toolbar renders .gui-toolbar-container and re-renders cleanly on selectionChanged', () => {
        const el = document.createElement('crane3d-toolbar');
        document.body.appendChild(el);
        expect(el.querySelector('.gui-toolbar-container')).not.toBeNull();

        expect(() => editor.signals.selectionChanged.dispatch({ selection: editor.selection.selected })).not.toThrow();
        expect(el.querySelector('.gui-toolbar-container')).not.toBeNull();
    });

    test('Snaps toggles global/grid/layer/type options and stops pointerdown propagation so active commands stay alive', () => {
        const el = document.createElement('crane3d-snaps');
        document.body.appendChild(el);
        expect(el.querySelector('h1')?.textContent).toContain('Snaps');
        expect(el.querySelector('li:last-child')?.textContent).toContain('Crosses');

        // Pointerdown must stopPropagation
        const parentDown = jest.fn();
        document.body.addEventListener('pointerdown', parentDown);
        const wrapper = el.firstElementChild as HTMLElement;
        wrapper.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(parentDown).not.toHaveBeenCalled();
        document.body.removeEventListener('pointerdown', parentDown);

        // Toggle global snaps and grid lock
        const headerButtons = el.querySelectorAll('h1 > div.flex > div');
        expect(headerButtons.length).toBe(2);
        const prevEnabled = editor.snaps.enabled;
        (headerButtons[0] as HTMLElement).click();
        expect(editor.snaps.enabled).toBe(!prevEnabled);

        const prevGrid = editor.snaps.snapToGrid;
        (headerButtons[1] as HTMLElement).click();
        expect(editor.snaps.snapToGrid).toBe(!prevGrid);

        // Toggle Face layer & Basic snapType
        const listItems = el.querySelectorAll('ul > li');
        expect(listItems.length).toBe(5);
        const testLayers = new THREE.Layers();
        testLayers.set(visual.Layers.Face);
        const hadFace = editor.snaps.layers.test(testLayers);
        (listItems[0] as HTMLElement).click();
        expect(editor.snaps.layers.test(testLayers)).toBe(!hadFace);

        const hadBasic = (editor.snaps.options & SnapType.Basic) === SnapType.Basic;
        (listItems[3] as HTMLElement).click();
        expect((editor.snaps.options & SnapType.Basic) === SnapType.Basic).toBe(!hadBasic);

        // Dynamic snapsAdded / snapsCleared
        const fakePointPicker = { isEnabled: jest.fn(() => true), toggle: jest.fn() };
        const fakeSnap = { name: 'CustomSnap' };
        editor.signals.snapsAdded.dispatch({ snaps: [fakeSnap as any], pointPicker: fakePointPicker as any });
        expect(el.textContent).toContain('CustomSnap');
        const customLi = Array.from(el.querySelectorAll('ul > li')).find(li => li.textContent?.includes('CustomSnap')) as HTMLElement;
        customLi.click();
        expect(fakePointPicker.toggle).toHaveBeenCalledWith(fakeSnap);

        editor.signals.snapsCleared.dispatch([]);
        expect(el.textContent).not.toContain('CustomSnap');
    });

    test('Planes sets construction plane on click, aligns camera on dblclick, and stops pointerdown propagation', () => {
        const el = document.createElement('crane3d-planes');
        document.body.appendChild(el);
        expect(el.querySelector('h1 + ul')?.previousElementSibling?.textContent).toBe('Planes');

        const parentDown = jest.fn();
        document.body.addEventListener('pointerdown', parentDown);
        (el.firstElementChild as HTMLElement).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(parentDown).not.toHaveBeenCalled();
        document.body.removeEventListener('pointerdown', parentDown);

        const items = el.querySelectorAll('ul > li');
        expect(items.length).toBe(3);
        (items[1] as HTMLElement).click();
        expect(fakeViewportModel.constructionPlane).toBe(PlaneDatabase.XZ);

        (items[1] as HTMLElement).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(fakeViewportModel.navigate).toHaveBeenCalledTimes(1);
    });

    test('Keybindings renders .gui-keybindings-container and handles missing keymap entries without throwing', () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const el = document.createElement('crane3d-keybindings');
        document.body.appendChild(el);

        expect(() => editor.signals.keybindingsRegistered.dispatch(['gizmo:point-picker:free', 'gizmo:missing:cmd'])).not.toThrow();
        expect(el.querySelector('.gui-keybindings-container')).not.toBeNull();
        expect(() => editor.signals.keybindingsCleared.dispatch(['gizmo:point-picker:free', 'gizmo:missing:cmd'])).not.toThrow();

        warnSpy.mockRestore();
        errSpy.mockRestore();
    });

    test('SnapOverlay mounts cleanly without throwing', () => {
        const el = document.createElement('crane3d-snap-overlay');
        expect(() => document.body.appendChild(el)).not.toThrow();
    });
});

describe('Menu & TitleBar Dropdown Interaction (Regression Guard)', () => {
    let editor: any;

    beforeAll(() => {
        editor = createMockEditor().editor;
        if (!customElements.get('crane3d-menu')) defineMenu(editor);
        if (!customElements.get('crane3d-titlebar')) defineTitleBar(editor);
    });

    afterEach(() => {
        document.body.innerHTML = '';
        jest.clearAllMocks();
    });

    test('TitleBar settings menu stays open on mouseleave, executes item, toggles, switches, and closes on outside click or Escape', async () => {
        const titlebar = document.createElement('crane3d-titlebar');
        document.body.appendChild(titlebar);
        await Promise.resolve();

        const buttons = titlebar.querySelectorAll('button');
        const fileBtn = buttons[0] as HTMLButtonElement;
        const settingsBtn = titlebar.querySelector('button[data-command="preferences:settings"]') as HTMLButtonElement;
        expect(fileBtn).not.toBeNull();
        expect(settingsBtn).not.toBeNull();

        // Click settings button -> opens click-triggered menu
        settingsBtn.click();
        let openMenus = document.body.querySelectorAll('.crane3d-menu.crane3d-menu--click');
        expect(openMenus.length).toBe(1);

        // Moving mouse off the menu (mouseleave) must NOT close the click-triggered settings menu
        openMenus[0].dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
        expect(document.body.querySelectorAll('.crane3d-menu.crane3d-menu--click').length).toBe(1);

        // Clicking an orbit option dispatches command and closes the menu
        const received: string[] = [];
        document.body.addEventListener('settings:orbit-controls:set-blender', () => received.push('blender'));
        const blenderItem = openMenus[0].querySelector('li[data-command="settings:orbit-controls:set-blender"]') as HTMLElement;
        expect(blenderItem).not.toBeNull();
        blenderItem.click();
        expect(received).toEqual(['blender']);
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(0);

        // Reopen and toggle closed by clicking settings button again
        settingsBtn.click();
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(1);
        settingsBtn.click();
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(0);

        // Opening file menu while settings menu is open switches cleanly (only 1 menu open)
        settingsBtn.click();
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(1);
        fileBtn.click();
        openMenus = document.body.querySelectorAll('.crane3d-menu.crane3d-menu--click');
        expect(openMenus.length).toBe(1);
        expect(openMenus[0].querySelector('li[data-command="file:new"]')).not.toBeNull();

        // Clicking outside (pointerdown on body) closes the open menu
        document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(0);

        // Pressing Escape closes the open menu
        settingsBtn.click();
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(1);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(0);
    });

    test('Context-triggered crane3d-menu still opens on contextmenu and closes on mouseleave', () => {
        const host = document.createElement('div');
        host.innerHTML = `<button id="ctx-btn"><crane3d-menu placement="bottom"><div class="ctx-content">Ctx</div></crane3d-menu></button>`;
        document.body.appendChild(host);

        const btn = host.querySelector('#ctx-btn') as HTMLElement;
        btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
        const menuEl = document.body.querySelector('.crane3d-menu') as HTMLElement;
        expect(menuEl).not.toBeNull();
        expect(menuEl.classList.contains('crane3d-menu--click')).toBe(false);

        menuEl.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
        expect(document.body.querySelector('.crane3d-menu')).toBeNull();
    });

    test('Clicking New document in File menu dispatches file:new, closes menu, and resets title', async () => {
        editor.currentFilePath = '/tmp/existing.crane';
        editor.isDirty = true;
        const titlebar = document.createElement('crane3d-titlebar');
        document.body.appendChild(titlebar);
        await Promise.resolve();

        const fileBtn = titlebar.querySelectorAll('button')[0] as HTMLButtonElement;
        fileBtn.click();

        const openMenu = document.body.querySelector('.crane3d-menu.crane3d-menu--click') as HTMLElement;
        expect(openMenu).not.toBeNull();

        const dispatched: string[] = [];
        const onNew = () => {
            dispatched.push('file:new');
            editor.signals.documentChanged.dispatch({ filePath: undefined, isDirty: false });
        };
        document.body.addEventListener('file:new', onNew);
        try {
            const newDocItem = openMenu.querySelector('li[data-command="file:new"]') as HTMLElement;
            expect(newDocItem).not.toBeNull();
            newDocItem.click();
        } finally {
            document.body.removeEventListener('file:new', onNew);
        }

        expect(dispatched).toEqual(['file:new']);
        expect(document.body.querySelectorAll('.crane3d-menu').length).toBe(0);
        expect(titlebar.textContent).toContain('Untitled');
    });
});

describe('Window startup and taskbar title configuration', () => {
    const fs = require('fs');
    const path = require('path');
    const rootDir = path.resolve(__dirname, '../..');
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

    test('index.html has no hardcoded 0.6 Beta title and sets dark initial background', () => {
        const html = fs.readFileSync(path.join(rootDir, 'src/index.html'), 'utf8');
        expect(html).not.toMatch(/0\.6\s*beta/i);
        expect(html).toContain('background-color: #191919');
    });

    test('main and renderer entry points derive window title from package.json version', () => {
        const expectedTitle = `${pkg.productName || 'Crane3D'} ${pkg.version}`;
        expect(expectedTitle).toContain(pkg.version);

        const mainSrc = fs.readFileSync(path.join(rootDir, 'src/index.ts'), 'utf8');
        expect(mainSrc).toContain("import pkg from '../package.json'");
        expect(mainSrc).toContain('title: APP_TITLE');
        expect(mainSrc).toContain("backgroundColor: '#191919'");
        expect(mainSrc).toContain('did-fail-load');

        const rendererSrc = fs.readFileSync(path.join(rootDir, 'src/renderer.ts'), 'utf8');
        expect(rendererSrc).toContain("import pkg from '../package.json'");
        expect(rendererSrc).toContain('document.title =');
        expect(rendererSrc.trimStart().startsWith("import './css/index.css';")).toBe(true);
    });

    test('webpack renderer config disables minification in development and enables it in production', () => {
        const createConfig = require(path.join(rootDir, 'webpack.renderer.config.js'));
        expect(typeof createConfig).toBe('function');

        const devConfig = createConfig({}, { mode: 'development' });
        expect(devConfig.optimization.minimize).toBe(false);

        const prodConfig = createConfig({}, { mode: 'production' });
        expect(prodConfig.optimization.minimize).toBe(true);
        expect(Array.isArray(prodConfig.optimization.minimizer)).toBe(true);
        expect(prodConfig.optimization.minimizer.length).toBeGreaterThan(0);
    });
});

describe('SMLib stale-source rebuild detection and crash-safe backup recovery', () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const rootDir = path.resolve(__dirname, '../..');
    const { getBuildDecision } = require(path.join(rootDir, 'tools/ensure-smlib.cjs'));
    const { Backup } = require('../../src/editor/serialization/Backup');
    const { TempDir } = require('../../src/editor/serialization/TempDir');

    test('ensure-smlib detects missing, stale, up-to-date, and forced rebuild states', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crane3d-ensure-smlib-'));
        try {
            const addonFile = path.join(tmpRoot, 'build', 'Release', 'smlib.node');
            const cppSrcDir = path.join(tmpRoot, 'backends', 'smlib', 'src');
            const cppFile = path.join(cppSrcDir, 'tessellator.cc');
            fs.mkdirSync(cppSrcDir, { recursive: true });
            fs.writeFileSync(cppFile, '// v1', 'utf8');

            expect(getBuildDecision(tmpRoot, false)).toEqual({ shouldBuild: true, reason: 'missing' });

            fs.mkdirSync(path.dirname(addonFile), { recursive: true });
            fs.writeFileSync(addonFile, 'binary', 'utf8');
            const older = new Date(Date.now() - 10_000);
            const newer = new Date(Date.now() + 10_000);

            fs.utimesSync(cppFile, older, older);
            fs.utimesSync(addonFile, newer, newer);
            expect(getBuildDecision(tmpRoot, false)).toEqual({ shouldBuild: false, reason: 'up-to-date' });
            expect(getBuildDecision(tmpRoot, true)).toEqual({ shouldBuild: true, reason: 'forced' });

            fs.utimesSync(cppFile, newer, newer);
            fs.utimesSync(addonFile, older, older);
            expect(getBuildDecision(tmpRoot, false)).toEqual({ shouldBuild: true, reason: 'stale' });
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    test('Backup.load quarantines corrupt backup when a previous .loading.lock exists', async () => {
        const sigs = new EditorSignals();
        const backup = new Backup({} as any, sigs);
        const origEnv = process.env.CRANE3D_SKIP_BACKUP;
        delete process.env.CRANE3D_SKIP_BACKUP;

        fs.mkdirSync(TempDir.dir, { recursive: true });
        const craneFile = backup.tempFilePath;
        const smbFile = `${craneFile}.smb`;
        const lockFile = backup.loadLockFilePath;

        fs.writeFileSync(craneFile, '{"corrupt":true}', 'utf8');
        fs.writeFileSync(smbFile, 'bad-smb', 'utf8');
        fs.writeFileSync(lockFile, '{"pid":1}', 'utf8');

        try {
            const status = await backup.load();
            expect(status).toBe('quarantined');
            expect(fs.existsSync(lockFile)).toBe(false);
            expect(fs.existsSync(craneFile)).toBe(false);
            expect(fs.existsSync(smbFile)).toBe(false);

            const quarantinedFiles = fs.readdirSync(TempDir.dir).filter((f: string) => f.includes('.corrupt.'));
            expect(quarantinedFiles.length).toBeGreaterThanOrEqual(2);
            for (const f of quarantinedFiles) {
                fs.rmSync(path.join(TempDir.dir, f), { force: true });
            }

            process.env.CRANE3D_SKIP_BACKUP = '1';
            expect(await backup.load()).toBe('skipped');
        } finally {
            if (origEnv === undefined) delete process.env.CRANE3D_SKIP_BACKUP;
            else process.env.CRANE3D_SKIP_BACKUP = origEnv;
            fs.rmSync(lockFile, { force: true });
            fs.rmSync(craneFile, { force: true });
            fs.rmSync(smbFile, { force: true });
        }
    });

    test('main and renderer include startup-stage diagnostics and hex crash code formatting', () => {
        const mainSrc = fs.readFileSync(path.join(rootDir, 'src/index.ts'), 'utf8');
        expect(mainSrc).toContain("ipcMain.on('startup-stage'");
        expect(mainSrc).toContain('formatExitCode');
        expect(mainSrc).toContain('hasPendingBackupLoadLock');

        const rendererSrc = fs.readFileSync(path.join(rootDir, 'src/renderer.ts'), 'utf8');
        expect(rendererSrc).toContain("ipcRenderer.sendSync('startup-stage'");
        expect(rendererSrc).toContain("reportStartupStage('kernel-init-begin')");
        expect(rendererSrc).toContain("reportStartupStage('backup-load-begin')");
    });
});
