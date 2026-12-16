import { app, BrowserWindow, crashReporter, dialog, ipcMain, shell } from 'electron';
import window from 'electron-window-state';
import * as fs from 'fs';
import os from 'os';
import * as path from 'path';
import pkg from '../package.json';
import { configureMainLogger, logger } from './diagnostics/Logger';
import {
    formatExitCode,
    SessionManager,
    type LogEntry,
    type MemorySnapshot,
} from './diagnostics/SessionManager';
import { buildMenu } from './Menu';
import { ConfigFiles } from './startup/ConfigFiles';
if (require('electron-squirrel-startup')) app.quit();

export { formatExitCode };
export const isMac = process.platform === 'darwin';

const idealNumberOfThreads = Math.max(4, Math.min(8, os.cpus().length / 2));
process.env.UV_THREADPOOL_SIZE = `${idealNumberOfThreads}`;

const appName = pkg.productName || 'Crane3D';
const appVersion = pkg.version || app.getVersion();
export const APP_TITLE = appVersion ? `${appName} ${appVersion}` : appName;
process.env.APP_VERSION = appVersion;

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

function resolveLogsRootDir(): string {
    if (process.env.CRANE3D_LOG_DIR) {
        return process.env.CRANE3D_LOG_DIR;
    }
    try {
        return app.getPath('logs');
    } catch {
        return path.join(os.tmpdir(), 'crane3d-logs');
    }
}

export const sessionManager = new SessionManager({
    logsRootDir: resolveLogsRootDir(),
    appVersion,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
});
sessionManager.init();
configureMainLogger(sessionManager, true);
logger.info('Main', `Session initialized: ${sessionManager.sessionId}`, {
    sessionDir: sessionManager.sessionDir,
    previousCrashSessionDir: sessionManager.previousCrashSessionDir ?? undefined,
});

process.on('uncaughtException', (err) => {
    logger.fatal('Main', `Uncaught exception: ${err.message}`, {
        name: err.name,
        stack: err.stack,
    });
});

process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? reason.stack : undefined;
    logger.error('Main', `Unhandled rejection: ${message}`, { stack });
});

app.on('child-process-gone', (_event, details) => {
    logger.error('Main', `Child process gone: type=${details.type} reason=${details.reason} exitCode=${formatExitCode(details.exitCode)}`, {
        serviceName: details.serviceName,
        name: details.name,
    });
});

const lastStartupStageByWebContents = new Map<number, string>();

ipcMain.on('startup-stage', (event, stage: string) => {
    const id = event.sender.id;
    lastStartupStageByWebContents.set(id, stage);
    sessionManager.recordStartupStage(stage);
    console.log(`[Startup] ${stage}`);
    event.returnValue = true;
});

ipcMain.on('diag:log', (_event, entry: LogEntry) => {
    if (entry && typeof entry.message === 'string') {
        sessionManager.writeLog(entry);
    }
});

ipcMain.on('diag:log-sync', (event, entry: LogEntry) => {
    if (entry && typeof entry.message === 'string') {
        sessionManager.writeLog(entry);
    }
    event.returnValue = true;
});

ipcMain.on('diag:memory', (_event, snapshot: MemorySnapshot) => {
    if (snapshot && typeof snapshot.ts === 'string') {
        sessionManager.writeMemorySnapshot(snapshot);
    }
});

export async function exportDiagnosticReportInteractive(targetWindow?: BrowserWindow | null): Promise<string | null> {
    const defaultName = `crane3d-diagnostic-${sessionManager.sessionId}.txt`;
    const defaultPath = path.join(os.homedir(), defaultName);
    const result = targetWindow && !targetWindow.isDestroyed()
        ? await dialog.showSaveDialog(targetWindow, {
            title: 'Export Diagnostic Report',
            defaultPath,
            filters: [{ name: 'Text Report', extensions: ['txt'] }],
        })
        : await dialog.showSaveDialog({
            title: 'Export Diagnostic Report',
            defaultPath,
            filters: [{ name: 'Text Report', extensions: ['txt'] }],
        });

    if (result.canceled || !result.filePath) {
        return null;
    }

    const exportedPath = sessionManager.exportDiagnosticReport(result.filePath);
    logger.info('Main', `Diagnostic report exported to ${exportedPath}`);
    return exportedPath;
}

export async function openLogsFolder(): Promise<string> {
    const targetDir = sessionManager.sessionsRootDir;
    fs.mkdirSync(targetDir, { recursive: true });
    return shell.openPath(targetDir);
}

ipcMain.handle('diag:export-report', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return exportDiagnosticReportInteractive(win);
});

ipcMain.handle('diag:open-logs', async () => {
    return openLogsFolder();
});

function hasPendingBackupLoadLock(): boolean {
    const tempDir = path.join(os.tmpdir(), 'crane3d');
    if (!fs.existsSync(tempDir)) return false;
    try {
        return fs.readdirSync(tempDir).some(name => name.endsWith('.loading.lock'));
    } catch {
        return false;
    }
}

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
    let crashRecoveryCount = 0;
    const maxDevLoadRetries = 20;
    const webContentsId = mainWindow.webContents.id;

    const showWindow = () => {
        if (shown || mainWindow.isDestroyed()) return;
        shown = true;
        mainWindowState.manage(mainWindow);
        if (!mainWindow.isVisible()) {
            mainWindow.show();
        }
    };

    mainWindow.on('closed', () => {
        lastStartupStageByWebContents.delete(webContentsId);
    });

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
        logger.error('Main', `Failed to load main window (${errorCode}: ${errorDescription}) from ${validatedURL}`);
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        const lastStage = lastStartupStageByWebContents.get(webContentsId) ?? 'before-renderer-script';
        console.error(
            `Renderer process gone: reason=${details.reason} exitCode=${formatExitCode(details.exitCode)} lastStartupStage=${lastStage}`
        );
        const reportPath = sessionManager.recordCrash({
            reason: details.reason,
            exitCode: details.exitCode,
        });
        if (reportPath) {
            console.error(`[App] Diagnostic report written to: ${reportPath}`);
        }

        // If the renderer crashed while restoring a backup, reload once so
        // Backup.load() detects the lingering .loading.lock and quarantines it.
        if (
            details.reason === 'crashed' &&
            crashRecoveryCount < 1 &&
            hasPendingBackupLoadLock() &&
            !mainWindow.isDestroyed()
        ) {
            crashRecoveryCount += 1;
            logger.warn('Main', 'Detected crash during backup restore; reloading renderer in safe recovery mode...');
            setTimeout(() => {
                if (!mainWindow.isDestroyed()) {
                    mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
                }
            }, 300);
        }
    });

    // and load the index.html of the app.
    mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);

    mainWindow.webContents.on('unresponsive', () => {
        logger.warn('Main', 'Renderer became unresponsive; forcing reload');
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
        case 'window-open-devtools':
            window.webContents.openDevTools();
            break
    }
})

app.on('ready', createWindow);

app.on('before-quit', () => {
    sessionManager.markExited();
});

app.on('will-quit', () => {
    sessionManager.markExited();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});
