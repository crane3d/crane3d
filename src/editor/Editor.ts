import KeymapManager from "@crane3d/cad-keymap";
import { ipcRenderer, IpcRendererEvent } from "electron";
import { CompositeDisposable, Disposable } from "event-kit";
import * as THREE from "three";
import Command from '../command/Command';
import { CommandExecutor } from "../command/CommandExecutor";
import { GizmoMaterialDatabase } from "../command/GizmoMaterials";
import { SimpleName } from "../visual_model/VisualModel";
import { Clipboard } from "./Clipboard";
import { CrossPointDatabase } from "./curves/CrossPointDatabase";
import { PlanarCurveDatabase } from "./curves/PlanarCurveDatabase";
import { RegionManager } from "./curves/RegionManager";
import { EditorSignals } from "./EditorSignals";
import { Empties } from "./Empties";
import { GeometryDatabase } from "./GeometryDatabase";
import { Groups } from "./Groups";
import { EditorOriginator, History } from "./History";
import { ImporterExporter } from "./ImporterExporter";
import { LayerManager } from "./LayerManager";
import MaterialDatabase from "./MaterialDatabase";
import { MeshCreator } from "./MeshCreator";
import { Nodes } from "./Nodes";
import { PlaneDatabase } from "./PlaneDatabase";
import { Scene } from "./Scene";
import { SelectionDatabase } from "../selection/SelectionDatabase";
import { ChangeSelectionExecutor } from "../selection/ChangeSelectionExecutor";
import { SnapManager } from "./snaps/SnapManager";
import { CommandRegistrar } from "../selection/CommandRegistrar";
import { ConfigFiles } from "../startup/ConfigFiles";
import defaultTheme from "../startup/default-theme";
import defaultSettings from "../startup/default-settings";
import { Viewport } from "../components/viewport/Viewport";
import { RenderedSceneBuilder } from "../visual_model/RenderedSceneBuilder";
import TooltipManager from "../components/atom/tooltip-manager";
import { Theme } from "../startup/ConfigFiles";
import { Settings } from "../startup/ConfigFiles";
import { Backup } from "./serialization/Backup";
import { PointPicker } from "../command/point-picker/PointPicker";
import { ObjectPicker } from "../command/ObjectPicker";

type State = { tag: 'none' } | { tag: 'executing', command: Command };

export class Editor {
    private readonly _db = new GeometryDatabase(this.meshCreator, this.materials, this.signals);
    get db() { return this._db; }

    readonly signals = new EditorSignals();
    readonly registry = new CommandRegistrar();
    readonly materials = new MaterialDatabase(this.signals);
    readonly curves = new PlanarCurveDatabase(this._db, this.materials, this.signals);
    readonly regions = new RegionManager(this._db, this.curves);
    readonly crosses = new CrossPointDatabase();
    readonly empties = new Empties(this.materials, this.signals);
    readonly scene = new Scene(this._db, this.empties, this.materials, this.signals);
    readonly layers = new LayerManager(this.scene, this.signals);
    readonly selection = new SelectionDatabase(this._db, this.scene, this.materials, this.signals);
    readonly highlighter = new RenderedSceneBuilder(this._db, this.scene, this.materials, this.selection, this.signals);
    readonly snaps = new SnapManager(this.db, this.scene, this.crosses, this.signals);
    readonly keymaps = new KeymapManager();
    readonly tooltips = new TooltipManager({ keymapManager: this.keymaps, viewRegistry: null });
    readonly planes = new PlaneDatabase(this.signals);
    readonly originator = new EditorOriginator(this._db, this.empties, this.scene, this.materials, this.selection, this.snaps, this.crosses, this.curves);
    readonly history = new History(this.originator, this.signals);
    readonly executor = new CommandExecutor(this);
    readonly changeSelection = new ChangeSelectionExecutor(this.selection, this.db, this.scene, this.signals);
    readonly importer = new ImporterExporter(this);
    readonly clipboard = new Clipboard(this);
    readonly backup = new Backup(this);
    readonly viewports: Set<Viewport> = new Set();
    activeViewport?: Viewport;
    windowLoaded = false;

    styles: Theme = defaultTheme;
    settings: Settings = defaultSettings;

    private state: State = { tag: 'none' };

    constructor(private readonly meshCreator = new MeshCreator()) {
        this.onWindowResize = this.onWindowResize.bind(this);
        this.onWindowLoad = this.onWindowLoad.bind(this);
        this.onBlur = this.onBlur.bind(this);
        this.onFocus = this.onFocus.bind(this);
        this.onDblClick = this.onDblClick.bind(this);
        this.onKeyDown = this.onKeyDown.bind(this);
        this.onKeyUp = this.onKeyUp.bind(this);
        this.onWheel = this.onWheel.bind(this);
        this.onPointerMove = this.onPointerMove.bind(this);
        this.onPointerDown = this.onPointerDown.bind(this);
        this.onPointerUp = this.onPointerUp.bind(this);
        this.onContextMenu = this.onContextMenu.bind(this);

        window.addEventListener('resize', this.onWindowResize, false);
        window.addEventListener('load', this.onWindowLoad, false);
        window.addEventListener('blur', this.onBlur, false);
        window.addEventListener('focus', this.onFocus, false);

        ipcRenderer.on('menu-command', this.onMenuCommand);
    }

    private readonly disposable = new CompositeDisposable();
    dispose() {
        this.disposable.dispose();
        window.removeEventListener('resize', this.onWindowResize);
        window.removeEventListener('load', this.onWindowLoad);
        window.removeEventListener('blur', this.onBlur);
        window.removeEventListener('focus', this.onFocus);
        ipcRenderer.removeListener('menu-command', this.onMenuCommand);
    }

    private onMenuCommand = (event: IpcRendererEvent, command: string, ...args: any[]) => {
        switch (command) {
            case 'file:new':
                this.clear();
                break;
            case 'file:open':
                this.open();
                break;
            case 'file:save-as':
                this.saveAs();
                break;
            case 'file:import':
                this.import();
                break;
            case 'file:export':
                this.export();
                break;
            case 'edit:undo':
                this.history.undo();
                break;
            case 'edit:redo':
                this.history.redo();
                break;
            case 'edit:copy':
                this.clipboard.copy();
                break;
            case 'edit:paste':
                this.clipboard.paste();
                break;
            case 'edit:repeat-last-command':
                this.executor.repeatLastCommand();
                break;
            case 'selection:convert:face':
                this.changeSelection.convertToFace();
                break;
            case 'selection:convert:edge':
                this.changeSelection.convertToEdge();
                break;
            case 'selection:convert:solid':
                this.changeSelection.convertToSolid();
                break;
            case 'selection:deselect-all':
                this.changeSelection.deselectAll();
                break;
        }
    }

    enqueue(command: Command, interrupt = true): Promise<void> {
        return this.executor.enqueue(command, interrupt);
    }

    onWindowResize() {
        this.signals.windowResized.dispatch();
    }

    onWindowLoad() {
        this.windowLoaded = true;
        this.signals.windowLoaded.dispatch();
    }

    onBlur() {
        this.keymaps.clearQueuedKeystrokes();
    }

    onFocus() {
    }

    onDblClick(e: MouseEvent) {
    }

    onKeyDown(e: KeyboardEvent) {
    }

    onKeyUp(e: KeyboardEvent) {
    }

    onWheel(e: WheelEvent) {
    }

    onPointerMove(e: PointerEvent) {
    }

    onPointerDown(e: PointerEvent) {
    }

    onPointerUp(e: PointerEvent) {
    }

    onContextMenu(e: MouseEvent) {
    }

    async clear() {
        await this.executor.cancelActiveCommand();
        this.originator.clear();
        this.history.clear();
        this.signals.historyChanged.dispatch();
    }

    async open() {
        const { filePaths } = await ipcRenderer.invoke('show-open-dialog', {
            properties: ['openFile'],
            filters: [
                { name: 'Plasticity files', extensions: ['plasticity'] },
            ]
        });
        if (filePaths === undefined || filePaths.length === 0) return;
        const filePath = filePaths[0];
        await this.importer.open(filePath);
    }

    async saveAs() {
        const { filePath } = await ipcRenderer.invoke('show-save-dialog', {
            filters: [
                { name: 'Plasticity files', extensions: ['plasticity'] },
            ]
        });
        if (filePath === undefined) return;
        await this.importer.export(filePath);
    }

    async import() {
        const { filePaths } = await ipcRenderer.invoke('show-open-dialog', {
            properties: ['openFile', 'multiSelections'],
            filters: [
                { name: 'All supported files', extensions: ['stp', 'step', 'igs', 'iges', 'sat', 'sab', 'plasticity', 'obj', 'stl'] },
                { name: 'STEP files', extensions: ['stp', 'step'] },
                { name: 'IGES files', extensions: ['igs', 'iges'] },
                { name: 'ACIS files', extensions: ['sat', 'sab'] },
                { name: 'Plasticity files', extensions: ['plasticity'] },
                { name: 'Wavefront OBJ', extensions: ['obj'] },
                { name: 'STL', extensions: ['stl'] },
            ]
        });
        if (filePaths === undefined || filePaths.length === 0) return;
        await this.importer.import(filePaths);
    }

    async export() {
        const { filePath } = await ipcRenderer.invoke('show-save-dialog', {
            filters: [
                { name: 'STEP files', extensions: ['stp', 'step'] },
                { name: 'IGES files', extensions: ['igs', 'iges'] },
                { name: 'ACIS files', extensions: ['sat', 'sab'] },
                { name: 'Wavefront OBJ', extensions: ['obj'] },
                { name: 'STL', extensions: ['stl'] },
            ]
        });
        if (filePath === undefined) return;
        await this.importer.export(filePath);
    }

    debug() {
        this.originator.debug();
    }
}
