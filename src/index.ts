import { app, BrowserWindow, crashReporter, dialog, ipcMain } from 'electron';
import window from 'electron-window-state';
import os from 'os';
import pkg from '../package.json';
import { buildMenu } from './Menu';
import { ConfigFiles } from './startup/ConfigFiles';
if (require('electron-squirrel-startup')) app.quit();

export const isMac = process.platform === 'darwin';

const idealNumberOfThreads = Math.max(4, Math.min(8, os.cpus().length / 2));
process.env.UV_THREADPOOL_SIZE = `${idealNumberOfThreads}`;

const appName = pkg.productName || 'Crane3D';
const appVersion = pkg.version || app.getVersion();
export const APP_TITLE = appVersion ? `${appName} ${appVersion}` : appName;
process.env.APP_VERSION = appVersion;

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

crashReporter.start({
    productName: 'crane3d',
    submitURL: 'https://submit.backtrace.io/blurbs/8ba2ca632371bdac451b9bef87af76923b0b61191ae04459f622260035ea8a3b/minidump',
    uploadToServer: true
});

ConfigFiles.create();

const createWindow = () => {
    const mainWindowState = window({
        defaultWidth: 1920,
        defaultHeight: 1080
    });

    const mainWindow = new BrowserWindow({
        ...(isMac ? {
            vibrancy: 'under-window' as const,
            titleBarStyle: 'hiddenInset' as const,
            trafficLightPosition: { x: 22, y: 22 },
        } : {}),
        x: mainWindowState.x,
        y: mainWindowState.y,
        width: mainWindowState.width,
        height: mainWindowState.height,
        minWidth: 1024,
        minHeight: 768,
        show: false,
        title: APP_TITLE,
        backgroundColor: '#191919',
        frame: false,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            // preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
        }
    });
    // mainWindow.removeMenu();

    let shown = false;
    let loadRetryCount = 0;
    const maxDevLoadRetries = 20;

    const showWindow = () => {
        if (shown || mainWindow.isDestroyed()) return;
        shown = true;
        mainWindowState.manage(mainWindow);
        if (!mainWindow.isVisible()) {
            mainWindow.show();
        }
    };

    mainWindow.on('page-title-updated', (event, title) => {
        if (!title || title === appName) {
            event.preventDefault();
            mainWindow.setTitle(APP_TITLE);
        }
    });

    mainWindow.once('ready-to-show', () => {
        const currentUrl = mainWindow.webContents.getURL();
        if (currentUrl && !currentUrl.startsWith('chrome-error://')) {
            showWindow();
        }
    });

    mainWindow.webContents.on('did-finish-load', () => {
        const currentUrl = mainWindow.webContents.getURL();
        if (currentUrl && !currentUrl.startsWith('chrome-error://')) {
            loadRetryCount = 0;
            mainWindow.setTitle(APP_TITLE);
            showWindow();
        }
    });

    mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3 /* ERR_ABORTED */) return;
        const isLocalDevUrl = typeof MAIN_WINDOW_WEBPACK_ENTRY === 'string' &&
            /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):/i.test(MAIN_WINDOW_WEBPACK_ENTRY);
        if (isLocalDevUrl && loadRetryCount < maxDevLoadRetries && !mainWindow.isDestroyed()) {
            loadRetryCount += 1;
            setTimeout(() => {
                if (!mainWindow.isDestroyed()) {
                    mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
                }
            }, 500);
            return;
        }
        console.error(`Failed to load main window (${errorCode}: ${errorDescription}) from ${validatedURL}`);
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        console.error('Renderer process gone:', details.reason, details.exitCode);
    });

    // and load the index.html of the app.
    mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);

    mainWindow.webContents.on('unresponsive', () => {
        mainWindow.webContents.forcefullyCrashRenderer();
        mainWindow.webContents.devToolsWebContents?.reload();
        mainWindow.webContents.reload();
    });

    buildMenu(mainWindow);
};

ipcMain.handle('reload', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed()) {
        window.webContents.reload();
    }
});

ipcMain.handle('show-open-dialog', async (event, args) => {
    return dialog.showOpenDialog(args);
});

ipcMain.handle('show-save-dialog', async (event, args) => {
    return dialog.showSaveDialog(args);
});

ipcMain.on('window-event', (event, eventName: String) => {
    const window = BrowserWindow.fromWebContents(event.sender)!;

    switch (eventName) {
        case 'window-minimize':
            window.minimize();
            break
        case 'window-maximize':
            window.isMaximized() ? window.unmaximize() : window.maximize();
            break
        case 'window-close':
            window.close();
            break
        case 'window-is-maximized':
            event.returnValue = window.isMaximized()
            break
        case 'window-reload':
            window.webContents.reload();
            break
        default:
            break
    }
});

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', createWindow);

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
    if (!isMac) app.quit();
});

app.on('activate', () => {
    // On OS X it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});
