import KeymapManager from "@crane3d/cad-keymap";
import { ipcRenderer, IpcRendererEvent } from "electron";
import { CompositeDisposable, Disposable } from "event-kit";
import * as THREE from "three";
import Command from '../command/Command';
import { CommandExecutor } from "../command/CommandExecutor";
import { GizmoMaterialDatabase } from "../command/GizmoMaterials";
import { SelectionCommandManager } from "../command/SelectionCommandManager";
import { ExportCommand, ImportCommand } from "../commands/CommandLike";
import CommandRegistry from "../components/atom/CommandRegistry";
import TooltipManager from "../components/atom/tooltip-manager";
import {Outliner} from "../components/outliner/Outliner";
import KeyboardEventManager from "../components/viewport/KeyboardEventManager";
import { Viewport } from "../components/viewport/Viewport";
import { ChangeSelectionExecutor } from "../selection/ChangeSelectionExecutor";
import { SelectionCommandRegistrar } from "../selection/CommandRegistrar";
import { SelectionDatabase } from "../selection/SelectionDatabase";
import { ConfigFiles, OrbitMode } from "../startup/ConfigFiles";
import defaultSettings from '../startup/default-settings';
import defaultTheme from '../startup/default-theme';
import { Z } from "../util/Constants";
import { Helpers } from "../util/Helpers";
import { RenderedSceneBuilder } from "../visual_model/RenderedSceneBuilder";
import { Clipboard } from "./Clipboard";
import ContourManager from "./curves/ContourManager";
import { CrossPointDatabase } from "./curves/CrossPointDatabase";
import { PlanarCurveDatabase } from "./curves/PlanarCurveDatabase";
import { RegionManager } from "./curves/RegionManager";
import { DatabaseLike } from "./DatabaseLike";
import { EditorSignals } from "./EditorSignals";
import { Empties } from "./Empties";
import { GeometryDatabase } from "./GeometryDatabase";
import { EditorOriginator, History } from "./History";
import { Images } from "./Images";
import { ImporterExporter, supportedExtensions } from "./ImporterExporter";
import LayerManager from "./LayerManager";
import { BasicMaterialDatabase } from "./MaterialDatabase";
import { DoCacheMeshCreator, ParallelMeshCreator } from "./MeshCreator";
import { PlaneDatabase } from "./PlaneDatabase";
import { Scene } from "./Scene";
import { Backup } from "./serialization/Backup";
import { SnapManager } from './snaps/SnapManager';
import { SolidCopier } from "./SolidCopier";
import { TextureLoader } from "./TextureLoader";

THREE.Object3D.DEFAULT_UP.copy(Z);

export class Editor {
    private readonly disposable = new CompositeDisposable();
    dispose() { this.disposable.dispose() }

    readonly textures = new TextureLoader();
    readonly viewports: Set<Viewport> = new Set();
    readonly outliners: Set<Outliner> = new Set();

    readonly signals = new EditorSignals();
    readonly registry = new CommandRegistry();
    readonly materials = new BasicMaterialDatabase(this.signals);
    readonly gizmos = new GizmoMaterialDatabase(this.signals, this.styles);
    readonly copier = new SolidCopier();
    readonly meshCreator = new DoCacheMeshCreator(new ParallelMeshCreator(), this.copier);
    readonly _db = new GeometryDatabase(this.meshCreator, this.copier, this.materials, this.signals);

    readonly curves = new PlanarCurveDatabase(this._db);
    readonly regions = new RegionManager(this._db, this.curves);
    readonly contours = new ContourManager(this._db, this.curves, this.regions, this.signals);
    readonly db = this.contours as DatabaseLike;
    readonly images = new Images();
    readonly empties = new Empties(this.images, this.signals);
    readonly scene = new Scene(this._db, this.empties, this.materials, this.signals);

    readonly selection = new SelectionDatabase(this._db, this.scene, this.materials, this.signals);

    readonly registrar = new SelectionCommandRegistrar(this);

    readonly crosses = new CrossPointDatabase();
    readonly snaps = new SnapManager(this.db, this.scene, this.crosses, this.signals);
    readonly keymaps = new KeymapManager();
    readonly tooltips = new TooltipManager({ keymapManager: this.keymaps, viewRegistry: null });
    readonly layers = new LayerManager(this.selection.selected, this.signals);
    readonly helpers: Helpers = new Helpers(this.signals, this.styles);
    readonly changeSelection = new ChangeSelectionExecutor(this.selection, this.db, this.scene, this.signals);
    readonly commandForSelection = new SelectionCommandManager(this);
    readonly originator = new EditorOriginator(this._db, this.empties, this.scene, this.materials, this.selection.selected, this.snaps, this.crosses, this.curves, this.contours, this.viewports, this.images);
    readonly history = new History(this.originator, this.signals);
    readonly executor = new CommandExecutor(this);
    readonly keyboard = new KeyboardEventManager(this.keymaps);
    readonly backup = new Backup(this.originator, this.signals);
    readonly highlighter = new RenderedSceneBuilder(this.db, this.scene, this.textures, this.selection, this.styles, this.signals);
    readonly importer = new ImporterExporter(this.originator, this._db, this.empties, this.scene, this.images, this.contours, this.signals);
    readonly planes = new PlaneDatabase(this.signals);
    readonly clipboard = new Clipboard(this);

    windowLoaded = false;
    private _currentFilePath?: string;
    private _isDirty = false;
    get currentFilePath() { return this._currentFilePath; }
    get isDirty() { return this._isDirty; }

    constructor(readonly settings = defaultSettings, readonly styles = defaultTheme) {
        window.addEventListener('resize', this.onWindowResize, false);
        window.addEventListener('load', this.onWindowLoad, false);

        this.signals.viewportActivated.add(this.onViewportActivated);
        this.signals.historyAdded.add(this.markDirty);

        this.disposable.add(new Disposable(() => window.removeEventListener('resize', this.onWindowResize)));
        this.disposable.add(new Disposable(() => window.removeEventListener('load', this.onWindowLoad)));
        this.disposable.add(new Disposable(() => this.signals.historyAdded.remove(this.markDirty)));

        this.registry.attach(window);
        this.keymaps.defaultTarget = document.body;

        this.registerCommands();
    }

    async enqueue(command: Command, interrupt?: boolean) {
        await this.executor.enqueue(command, interrupt);
    }

    onWindowResize = () => {
        this.signals.windowResized.dispatch();
    }

    onWindowLoad = () => {
        this.windowLoaded = true;
        this.signals.windowLoaded.dispatch();
    }

    private _activeViewport?: Viewport;
    get activeViewport() { return this._activeViewport ?? [...this.viewports][0] }
    onViewportActivated = (v: Viewport) => {
        this._activeViewport = v;
    }

    private static readonly CURRENT_FILE_STORAGE_KEY = 'crane3d:currentFilePath';

    setCurrentDocument(filePath: string | undefined, isDirty = false) {
        this._currentFilePath = filePath;
        this._isDirty = isDirty;
        try {
            if (typeof window !== 'undefined' && window.localStorage) {
                if (filePath) window.localStorage.setItem(Editor.CURRENT_FILE_STORAGE_KEY, filePath);
                else window.localStorage.removeItem(Editor.CURRENT_FILE_STORAGE_KEY);
            }
        } catch { /* ignore storage errors in restricted environments */ }
        if (typeof document !== 'undefined') {
            const name = filePath ? filePath.split(/[\\/]/).pop() ?? filePath : 'Untitled';
            document.title = `${isDirty ? '● ' : ''}${name} — Crane3D`;
        }
        this.signals.documentChanged.dispatch({ filePath: this._currentFilePath, isDirty: this._isDirty });
    }

    restoreDocumentPathFromBackup() {
        if (this._currentFilePath) return;
        try {
            const saved = typeof window !== 'undefined' ? window.localStorage?.getItem(Editor.CURRENT_FILE_STORAGE_KEY) : null;
            if (saved) {
                this.setCurrentDocument(saved, false);
            }
        } catch { /* ignore */ }
    }

    private markDirty = () => {
        if (!this._isDirty) {
            this.setCurrentDocument(this._currentFilePath, true);
        }
    }

    clear = async () => {
        this.executor.cancelActiveCommand();
        this.selection.hovered.clearSilently();
        this.selection.selected.removeAll();
        this.signals.selectionChanged.dispatch({ selection: this.selection.selected });
        this.history.clear();
        this.originator.clear();
        this.setCurrentDocument(undefined, false);
        await this.backup.clear();
        this.signals.selectionChanged.dispatch({ selection: this.selection.selected });
        this.signals.sceneGraphChanged.dispatch();
        this.signals.backupLoaded.dispatch();
        this.executor.enqueueDefaultCommand();
    }

    async openFile(filePath: string) {
        if (!filePath) return;
        this.executor.cancelActiveCommand();
        await this.importer.open(filePath);
        this.setCurrentDocument(filePath, false);
        this.backup.save().catch(err => console.warn('Failed to save backup after open:', err));
    }

    async open() {
        const { filePaths } = await ipcRenderer.invoke('show-open-dialog', {
            properties: ['openFile'],
            filters: [
                { name: 'Crane3D files', extensions: ['crane'] },
            ]
        });
        const filePath = filePaths?.[0];
        if (!filePath) return;
        await this.openFile(filePath);
    }

    async import(files?: string[]) {
        if (files === undefined) {
            const { filePaths } = await ipcRenderer.invoke('show-open-dialog', {
                properties: ['openFile', 'multiSelections'],
                filters: [
                    { name: 'All supported', extensions: supportedExtensions },
                    { name: 'STEP files', extensions: ['stp', 'step'] },
                    { name: 'IGES files', extensions: ['igs', 'iges'] },
                    { name: 'SAT files', extensions: ['sat'] },
                    { name: 'Parasolid files', extensions: ['x_t', 'x_b'] },
                    { name: 'SMLib files', extensions: ['smb'] },
                    { name: 'Image files', extensions: ['png', 'jpg', 'jpeg'] }
                ]
            });
            files = filePaths;
        }
        if (!files || files.length === 0) return;
        const craneFile = files.find(f => /\.crane$/i.test(f));
        if (craneFile) {
            await this.openFile(craneFile);
            return;
        }
        const command = new ImportCommand(this);
        command.filePaths = files;
        this.enqueue(command);
        if (!this._currentFilePath && files.length === 1) {
            this.setCurrentDocument(files[0], true);
        }
    }

    async export() {
        const { canceled, filePath } = await ipcRenderer.invoke('show-save-dialog', {
            filters: [
                { name: 'Crane3D files', extensions: ['crane'] },
                { name: 'SMLib files', extensions: ['smb'] },
                { name: 'STEP files', extensions: ['stp', 'step'] },
                { name: 'IGES files', extensions: ['igs', 'iges'] },
                { name: 'SAT files', extensions: ['sat'] },
                { name: 'Parasolid files', extensions: ['x_t', 'x_b'] },
                { name: 'Wavefront OBJ', extensions: ['obj'] },
            ]
        });
        if (canceled) return;
        if (/\.obj$/.test(filePath!)) {
            const command = new ExportCommand(this);
            command.filePath = filePath!;
            this.enqueue(command);
        } else {
            await this.importer.export(filePath!);
            if (/\.crane$/i.test(filePath!)) {
                this.setCurrentDocument(filePath!, false);
            }
        }
    }

    private async undo() {
        this.executor.cancelActiveCommand();
        console.info("Undo");
        this.history.undo();
        this.executor.enqueueDefaultCommand();
    }

    private redo() {
        this.executor.cancelActiveCommand();
        console.info("Redo");
        this.history.redo();
        this.executor.enqueueDefaultCommand();
    }

    private registerCommands() {
        const d = this.registry.add(document.body, {
            'file:new': () => this.clear(),
            'file:open': () => this.open(),
            'file:import': () => this.import(),
            'file:save-as': () => this.export(),
            'edit:undo': () => this.undo(),
            'edit:redo': () => this.redo(),
            'edit:copy': () => this.clipboard.copy(),
            'edit:paste': () => this.clipboard.paste(),
            'edit:repeat-last-command': () => this.executor.repeatLastCommand(),
            'settings:orbit-controls:set-default': () => updateOrbitControls('default'),
            'settings:orbit-controls:set-blender': () => updateOrbitControls('blender'),
            'settings:orbit-controls:set-maya': () => updateOrbitControls('maya'),
            'settings:orbit-controls:set-moi3d': () => updateOrbitControls('moi3d'),
            'settings:orbit-controls:set-3dsmax': () => updateOrbitControls('3dsmax'),
            'settings:orbit-controls:set-touchpad': () => updateOrbitControls('touchpad'),
            'noop': () => { },
        });
        ipcRenderer.on('menu-command', this.command);
        this.disposable.add(new Disposable(() => {
            ipcRenderer.removeListener('menu-command', this.command);
        }));
        this.disposable.add(d);
        this.disposable.add(this.registrar.register(this.registry));
    }

    private command = (event: IpcRendererEvent, ...args: any[]) => {
        const element = this.activeViewport?.domElement ?? document.body;
        element.dispatchEvent(new CustomEvent(args[0], { bubbles: true }));
    }


    debug() {
        this.originator.debug();
        this.executor.debug();
    }
}

export function updateOrbitControls(mode: OrbitMode): void {
    ConfigFiles.updateOrbitControls(mode);
    ipcRenderer.send('window-event', 'window-reload');
}
