import './css/index.css';
import { ipcRenderer, webUtils } from 'electron';
import * as THREE from 'three';
import pkg from '../package.json';
import { getKernel } from './kernel';
import './kernel/compat-enums';
import * as cmd from './commands/GeometryCommands';
import Clipboard from './components/clipboard/Clipboard';
import Creators from './components/creators/Creators';
import Dialog from './components/dialog/Dialog';
import NumberScrubber from './components/dialog/NumberScrubber';
import Prompt from './components/dialog/Prompt';
import Menu from './components/menu/Menu';
import Outliner from './components/outliner/Outliner';
import './components/pane/Pane';
import Planes from './components/planes/Planes';
import Snaps from './components/snaps/Snaps';
import TitleBar from './components/title-bar/TitleBar';
import Icon from './components/toolbar/Icon';
import registerDefaultCommands from './components/toolbar/icons';
import Palette from './components/toolbar/Palette';
import Toolbar from './components/toolbar/Toolbar';
import Tooltip from './components/tooltip/Tooltip';
import UndoHistory from './components/undo-history/UndoHistory';
import Keybindings from './components/viewport/Keybindings';
import SnapOverlay from './components/viewport/SnapOverlay';
import Viewport from './components/viewport/Viewport';
import ViewportHeader from './components/viewport/ViewportHeader';
import { Editor } from './editor/Editor';
import { supportedExtensions } from './editor/ImporterExporter';
import { ConfigFiles } from './startup/ConfigFiles';

function reportStartupStage(stage: string) {
    try {
        ipcRenderer.sendSync('startup-stage', stage);
    } catch {
        // ignore outside Electron renderer context
    }
}

reportStartupStage('renderer-start');

const appName = pkg.productName || 'Crane3D';
const appVersion = process.env.APP_VERSION || pkg.version;
document.title = appVersion ? `${appName} ${appVersion}` : appName;

reportStartupStage('kernel-init-begin');
const kernelInit = getKernel().lifecycle.init();
if (!kernelInit.ok) {
    console.error('Failed to initialize SMLib kernel:', kernelInit.error);
    reportStartupStage(`kernel-init-failed:${kernelInit.error?.code ?? 'unknown'}`);
} else {
    reportStartupStage('kernel-init-done');
}

reportStartupStage('config-load-begin');
ConfigFiles.loadTheme();
ConfigFiles.loadSettings();
reportStartupStage('config-load-done');

reportStartupStage('editor-init-begin');
export const editor = new Editor();
reportStartupStage('editor-init-done');

Object.defineProperty(window, 'editor', {
    value: editor,
    writable: false,
}); // Make available to debug console

Object.defineProperty(window, 'THREE', {
    value: THREE,
    writable: false,
})

Object.defineProperty(window, 'cmd', {
    value: cmd,
    writable: false,
})

ConfigFiles.loadKeymap(editor.keymaps);

registerDefaultCommands(editor);

Icon(editor);
TitleBar(editor);
Toolbar(editor);
Keybindings(editor);
Palette(editor);
Viewport(editor);
Creators(editor);
NumberScrubber(editor);
Dialog(editor);
ViewportHeader(editor);
SnapOverlay(editor);
Prompt(editor);
Outliner(editor);
UndoHistory(editor);
Tooltip(editor);
Snaps(editor);
Planes(editor);
Clipboard(editor);
Menu(editor);
reportStartupStage('ui-components-done');

reportStartupStage('backup-load-begin');
editor.backup.load()
    .then((status) => {
        if (status === 'loaded') {
            editor.restoreDocumentPathFromBackup();
        }
        reportStartupStage(`backup-load-${status}`);
    })
    .catch((err) => {
        console.warn('[Startup] Backup restore failed:', err);
        reportStartupStage('backup-load-error');
    });

const dropExtensions = ['crane', ...supportedExtensions];
const res = new RegExp(`\\.(${dropExtensions.join('|')})$`, 'i');

document.addEventListener('drop', e => {
    e.preventDefault();
    if (e.dataTransfer === null) return;
    const files = [];
    for (let i = 0; i < e.dataTransfer.files.length; i++) {
        const file = webUtils.getPathForFile(e.dataTransfer.files[i]);
        if (!res.test(file)) continue;
        files.push(file);
    }
    if (files.length === 0) return;
    const craneFile = files.find(f => /\.crane$/i.test(f));
    if (craneFile) {
        editor.openFile(craneFile);
    } else {
        editor.import(files);
    }
});

document.addEventListener('dragover', e => {
    e.preventDefault();
    e.stopPropagation();
});
