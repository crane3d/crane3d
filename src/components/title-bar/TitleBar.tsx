import { ipcRenderer } from 'electron';
import { render } from 'preact';
import { Editor } from '../../editor/Editor';

const APP_VERSION = process.env.APP_VERSION;

const isMac = process.platform === 'darwin'

export default (editor: Editor) => {
    class TitleBar extends HTMLElement {
        constructor() {
            super();
            this.render = this.render.bind(this);
        }

        private filePath?: string = editor.currentFilePath;
        private isDirty: boolean = editor.isDirty ?? false;

        connectedCallback() {
            this.filePath = editor.currentFilePath;
            this.isDirty = editor.isDirty ?? false;
            editor.signals.documentChanged?.add(this.onDocumentChanged);
            this.render();
        }

        disconnectedCallback() {
            editor.signals.documentChanged?.remove(this.onDocumentChanged);
        }

        private onDocumentChanged = (info: { filePath?: string; isDirty: boolean }) => {
            this.filePath = info.filePath;
            this.isDirty = info.isDirty;
            this.render();
        }

        render() {
            const fileName = this.filePath ? (this.filePath.split(/[\\/]/).pop() || this.filePath) : 'Untitled';
            const tools = <div class={`flex items-center justify-start space-x-1 z-40 ${isMac ? 'ml-[96px]' : 'ml-3'}`}>
                <button class="no-drag p-1 rounded stroke-1 group text-neutral-300 hover:bg-neutral-700 hover:text-neutral-50 ring-1 ring-neutral-600 ring-opacity-5">
                    <crane3d-icon name="file-menu"> </crane3d-icon>
                    <crane3d-menu placement="bottom" trigger="onclick">
                        <div class="w-72 p-2 rounded-lg text-neutral-50 shadow-black/20 shadow-lg ring-1 ring-neutral-600 ring-opacity-5 overflow-clip backdrop-blur-xl bg-black/30">
                            <ol>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="file:new">
                                    <crane3d-tooltip placement="right" command="file:new"></crane3d-tooltip>
                                    <div class="flex">
                                        <div class="py-4 pr-4"><crane3d-icon name="new"></crane3d-icon></div>
                                        <div class="py-2">
                                            <a class="text-neutral-200 font-semibold text-sm block">New document</a>
                                            <div class="text-xs text-neutral-300">Start modeling in a empty file</div>
                                        </div>
                                    </div>
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="file:open">
                                    <crane3d-tooltip placement="right" command="file:open"></crane3d-tooltip>
                                    <div class="flex">
                                        <div class="py-4 pr-4"><crane3d-icon name="import"></crane3d-icon></div>
                                        <div class="py-2">
                                            <a class="text-neutral-200 font-semibold text-sm block">Open document</a>
                                            <div class="text-xs text-neutral-300">Clear workspace and open .crane file</div>
                                        </div>
                                    </div>
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="file:import">
                                    <crane3d-tooltip placement="right" command="file:import"></crane3d-tooltip>
                                    <div class="flex">
                                        <div class="py-4 pr-4"><crane3d-icon name="import"></crane3d-icon></div>
                                        <div class="py-2">
                                            <a class="text-neutral-200 font-semibold text-sm block">Import document</a>
                                            <div class="text-xs text-neutral-300">Append PNG, STEP, etc.</div>
                                        </div>
                                    </div>
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="file:save-as">
                                    <crane3d-tooltip placement="right" command="file:save-as"></crane3d-tooltip>
                                    <div class="flex">
                                        <div class="py-4 pr-4"><crane3d-icon name="export"></crane3d-icon></div>
                                        <div class="py-2">
                                            <a class="text-neutral-200 font-semibold text-sm block">Export document</a>
                                            <div class="text-xs text-neutral-300">Save/Export OBJ, STEP, etc.</div>
                                        </div>
                                    </div>
                                </li>
                            </ol>
                        </div>
                    </crane3d-menu>
                </button>
                <button class="no-drag p-1 rounded stroke-1 group text-neutral-300 hover:bg-neutral-700 hover:text-neutral-50" tabIndex={-1} data-command="preferences:settings">
                    <crane3d-icon name="settings-menu"></crane3d-icon>
                    <crane3d-menu placement="bottom" trigger="onclick">
                        <div class="w-72 p-2 rounded-lg text-neutral-50 shadow-black/20 shadow-lg ring-1 ring-neutral-600 ring-opacity-5 overflow-clip backdrop-blur-xl bg-black/30">
                            <div class="text-center p-2 text-neutral-200 text-xs">Crane3D {APP_VERSION}</div>
                            <div class="text-center p-2 text-neutral-200 font-semibold text-sm block">Orbit Settings</div>
                            <ol>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="settings:orbit-controls:set-default">
                                    Default
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="settings:orbit-controls:set-blender">
                                    Blender
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="settings:orbit-controls:set-maya">
                                    Maya
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="settings:orbit-controls:set-moi3d">
                                    Moi3D
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="settings:orbit-controls:set-3dsmax">
                                    3DS Max
                                </li>
                                <li class="hover:bg-white/20 px-5 py-2 rounded-lg" onClick={this.execute} data-command="settings:orbit-controls:set-touchpad">
                                    Touch
                                </li>
                            </ol>
                        </div>
                    </crane3d-menu>
                </button>
            </div>;

            const windowButtons = <div class="flex flex-row justify-start items-center space-x-1">
                <button class="no-drag p-4 h-10 group hover:bg-neutral-600 fill-neutral-300 hover:fill-neutral-50" tabIndex={-1} onClick={e => ipcRenderer.send('window-event', 'window-minimize')}>
                    <crane3d-icon name="minimize"></crane3d-icon>
                </button>
                <button class="no-drag p-4 h-10 group hover:bg-neutral-600 fill-neutral-300 hover:fill-neutral-50" tabIndex={-1} onClick={e => ipcRenderer.send('window-event', 'window-maximize')}>
                    <crane3d-icon name="maximize"></crane3d-icon>
                </button>
                <button class="no-drag p-4 h-10 group hover:bg-neutral-600 fill-neutral-300 hover:fill-neutral-50" tabIndex={-1} onClick={e => ipcRenderer.send('window-event', 'window-close')}>
                    <crane3d-icon name="close"></crane3d-icon>
                </button>
            </div>;

            const documentTitle = <div class="gui-titlebar-doc" title={this.filePath ?? 'Untitled'}>
                <span class={this.filePath ? 'text-neutral-200 font-medium' : 'text-neutral-400'}>{fileName}</span>
                {this.isDirty && <span class="gui-titlebar-dirty" aria-label="Unsaved changes"></span>}
            </div>;

            render(
                <div class="gui-titlebar z-40 w-full fixed h-10 top-0 left-0 flex items-center justify-between drag" onDblClick={e => ipcRenderer.send('window-event', 'window-maximize')}>
                    {tools}
                    {documentTitle}
                    {!isMac && windowButtons}
                </div>, this);
        }

        private execute = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            const element = e.currentTarget! as HTMLElement;
            const command = element.getAttribute('data-command');
            if (command === null) {
                console.error("Missing command name: ", element);
                return;
            }

            element.dispatchEvent(new CustomEvent(command, { bubbles: true }));
            element.dispatchEvent(new CustomEvent('closeMenu', { bubbles: true }));
        }
    }
    customElements.define('crane3d-titlebar', TitleBar);
}