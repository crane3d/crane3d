import type { LogEntry, LogLevel, SessionManager } from './SessionManager';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
    DEBUG: 10,
    INFO: 20,
    WARN: 30,
    ERROR: 40,
    FATAL: 50,
};

function parseLogLevel(raw?: string): LogLevel {
    if (!raw) return 'INFO';
    const upper = raw.trim().toUpperCase();
    if (upper === 'DEBUG' || upper === 'INFO' || upper === 'WARN' || upper === 'ERROR' || upper === 'FATAL') {
        return upper;
    }
    return 'INFO';
}

export interface LogTransport {
    send(entry: LogEntry, sync: boolean): void;
}

class ElectronIpcTransport implements LogTransport {
    private ipcRenderer: { send: (ch: string, ...args: unknown[]) => void; sendSync: (ch: string, ...args: unknown[]) => unknown } | null | undefined;

    private getIpc() {
        if (this.ipcRenderer !== undefined) return this.ipcRenderer;
        try {
            // Avoid bundling failures in non-Electron environments (Jest/Node)
            const electron = require('electron');
            this.ipcRenderer = electron?.ipcRenderer ?? null;
        } catch {
            this.ipcRenderer = null;
        }
        return this.ipcRenderer;
    }

    send(entry: LogEntry, sync: boolean): void {
        const ipc = this.getIpc();
        if (!ipc) return;
        try {
            if (sync) {
                ipc.sendSync('diag:log-sync', entry);
            } else {
                ipc.send('diag:log', entry);
            }
        } catch {
            // Ignore IPC errors during shutdown or outside Electron
        }
    }
}

export class Logger {
    private minLevel: LogLevel;
    private processKind: 'main' | 'renderer';
    private transport: LogTransport;
    private mirrorToConsole: boolean;

    constructor(options?: {
        level?: LogLevel;
        processKind?: 'main' | 'renderer';
        transport?: LogTransport;
        mirrorToConsole?: boolean;
    }) {
        this.minLevel = options?.level ?? parseLogLevel(typeof process !== 'undefined' ? process.env?.CRANE3D_LOG_LEVEL : undefined);
        const defaultKind: 'main' | 'renderer' =
            typeof process !== 'undefined' && (process as NodeJS.Process & { type?: string }).type === 'browser'
                ? 'main'
                : 'renderer';
        this.processKind = options?.processKind ?? defaultKind;
        this.transport = options?.transport ?? new ElectronIpcTransport();
        this.mirrorToConsole = options?.mirrorToConsole ?? true;
    }

    setLevel(level: LogLevel): void {
        this.minLevel = level;
    }

    getLevel(): LogLevel {
        return this.minLevel;
    }

    setTransport(transport: LogTransport, processKind?: 'main' | 'renderer'): void {
        this.transport = transport;
        if (processKind) {
            this.processKind = processKind;
        }
    }

    setMirrorToConsole(enabled: boolean): void {
        this.mirrorToConsole = enabled;
    }

    log(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>, forceSync = false): void {
        if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.minLevel]) {
            return;
        }
        const entry: LogEntry = {
            ts: new Date().toISOString(),
            level,
            process: this.processKind,
            scope,
            message,
            ...(meta && Object.keys(meta).length > 0 ? { meta } : {}),
        };

        const isSync = forceSync || level === 'ERROR' || level === 'FATAL' || scope === 'Startup';
        this.transport.send(entry, isSync);

        if (this.mirrorToConsole) {
            const prefix = `[${entry.process}:${entry.scope}]`;
            if (level === 'ERROR' || level === 'FATAL') {
                meta ? console.error(prefix, message, meta) : console.error(prefix, message);
            } else if (level === 'WARN') {
                meta ? console.warn(prefix, message, meta) : console.warn(prefix, message);
            } else if (level === 'DEBUG') {
                meta ? console.debug(prefix, message, meta) : console.debug(prefix, message);
            } else {
                meta ? console.log(prefix, message, meta) : console.log(prefix, message);
            }
        }
    }

    debug(scope: string, message: string, meta?: Record<string, unknown>): void {
        this.log('DEBUG', scope, message, meta, false);
    }

    info(scope: string, message: string, meta?: Record<string, unknown>): void {
        this.log('INFO', scope, message, meta, false);
    }

    warn(scope: string, message: string, meta?: Record<string, unknown>): void {
        this.log('WARN', scope, message, meta, false);
    }

    error(scope: string, message: string, meta?: Record<string, unknown>): void {
        this.log('ERROR', scope, message, meta, true);
    }

    fatal(scope: string, message: string, meta?: Record<string, unknown>): void {
        this.log('FATAL', scope, message, meta, true);
    }
}

export const logger = new Logger();

export function configureMainLogger(sessionManager: SessionManager, mirrorToConsole = true): void {
    logger.setMirrorToConsole(false); // SessionManager handles console mirroring if enabled
    logger.setTransport(
        {
            send(entry: LogEntry) {
                sessionManager.writeLog(entry);
                if (mirrorToConsole) {
                    const prefix = `[${entry.process}:${entry.scope}]`;
                    if (entry.level === 'ERROR' || entry.level === 'FATAL') {
                        entry.meta ? console.error(prefix, entry.message, entry.meta) : console.error(prefix, entry.message);
                    } else if (entry.level === 'WARN') {
                        entry.meta ? console.warn(prefix, entry.message, entry.meta) : console.warn(prefix, entry.message);
                    } else {
                        entry.meta ? console.log(prefix, entry.message, entry.meta) : console.log(prefix, entry.message);
                    }
                }
            },
        },
        'main'
    );
}
