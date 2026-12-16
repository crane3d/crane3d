import type { HandleStats, KernelResult, ProcessMemoryStats } from '../kernel/types';
import type { MemorySnapshot } from './SessionManager';
import { logger as defaultLogger, type Logger } from './Logger';

export interface MonitorableKernel {
    lifecycle: {
        getHandleStats(): KernelResult<HandleStats>;
        getProcessMemoryStats?: () => KernelResult<ProcessMemoryStats>;
    };
}

export interface MonitorableEditor {
    signals: {
        commandFinishedSuccessfully: {
            add(cb: (...params: any[]) => void): unknown;
            remove(cb: (...params: any[]) => void): unknown;
        };
        backupLoaded: {
            add(cb: (...params: any[]) => void): unknown;
            remove(cb: (...params: any[]) => void): unknown;
        };
    };
    db?: {
        visibleObjects?: Iterable<{ constructor?: { name?: string } }>;
        findAll?: (isCurve?: boolean) => Iterable<unknown>;
        geometries?: { size: number };
    };
    history?: {
        undoStack: readonly unknown[];
    };
    viewports?: Iterable<{
        renderer?: {
            info?: {
                memory?: {
                    geometries: number;
                    textures: number;
                };
            };
        };
    }>;
    getSceneCounts?: () => { solids: number; curves: number };
}

export interface DiagnosticsMonitorOptions {
    intervalMs?: number;
    consecutiveGrowthThreshold?: number;
    sendSnapshot?: (snapshot: MemorySnapshot) => void;
    log?: Logger;
}

function roundMB(bytes: number): number {
    return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

function defaultSendSnapshot(snapshot: MemorySnapshot): void {
    try {
        const electron = require('electron');
        electron?.ipcRenderer?.send('diag:memory', snapshot);
    } catch {
        // Ignore outside Electron renderer
    }
}

export class DiagnosticsMonitor {
    private readonly intervalMs: number;
    private readonly consecutiveGrowthThreshold: number;
    private readonly sendSnapshot: (snapshot: MemorySnapshot) => void;
    private readonly log: Logger;

    private timer: ReturnType<typeof setInterval> | null = null;
    private started = false;
    private recentCommandExcess: Array<{ command: string; excess: number; activeHandles: number }> = [];

    private readonly onCommandFinished = (cmd: { constructor?: { name?: string } }) => {
        const cmdName = cmd?.constructor?.name || 'UnknownCommand';
        const snapshot = this.captureSnapshot(`command:${cmdName}`);
        this.checkMonotonicHandleGrowth(cmdName, snapshot);
    };

    private readonly onBackupLoaded = () => {
        const snapshot = this.captureSnapshot('document-reset-or-loaded');
        this.checkLeakAfterEmptyDocument(snapshot);
    };

    constructor(
        private readonly editor: MonitorableEditor,
        private readonly kernel: MonitorableKernel,
        options?: DiagnosticsMonitorOptions
    ) {
        this.intervalMs = options?.intervalMs ?? 60_000;
        this.consecutiveGrowthThreshold = options?.consecutiveGrowthThreshold ?? 5;
        this.sendSnapshot = options?.sendSnapshot ?? defaultSendSnapshot;
        this.log = options?.log ?? defaultLogger;
    }

    start(): void {
        if (this.started) return;
        this.started = true;
        this.editor.signals.commandFinishedSuccessfully.add(this.onCommandFinished);
        this.editor.signals.backupLoaded.add(this.onBackupLoaded);

        if (this.intervalMs > 0) {
            this.timer = setInterval(() => {
                this.captureSnapshot('periodic');
            }, this.intervalMs);
            if (typeof (this.timer as { unref?: () => void }).unref === 'function') {
                (this.timer as { unref: () => void }).unref();
            }
        }
    }

    dispose(): void {
        if (!this.started) return;
        this.started = false;
        this.editor.signals.commandFinishedSuccessfully.remove(this.onCommandFinished);
        this.editor.signals.backupLoaded.remove(this.onBackupLoaded);
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    captureSnapshot(trigger: string): MemorySnapshot {
        const snapshot: MemorySnapshot = {
            ts: new Date().toISOString(),
            trigger,
        };

        try {
            const statsRes = this.kernel.lifecycle.getHandleStats();
            if (statsRes.ok) {
                snapshot.handles = { ...statsRes.value };
            }
        } catch {
            // ignore
        }

        snapshot.scene = this.collectSceneStats();
        snapshot.memory = this.collectMemoryStats();
        snapshot.gpu = this.collectGpuStats();

        this.sendSnapshot(snapshot);
        return snapshot;
    }

    checkAfterNewDocument(): boolean {
        const snapshot = this.captureSnapshot('new-document');
        return this.checkLeakAfterEmptyDocument(snapshot);
    }

    private checkLeakAfterEmptyDocument(snapshot: MemorySnapshot): boolean {
        if (!snapshot.handles || !snapshot.scene) return false;
        const isEmptyDoc = snapshot.scene.solids === 0 && snapshot.scene.curves === 0 && snapshot.scene.undoStackDepth === 0;
        if (!isEmptyDoc) return false;

        const activeTotal =
            snapshot.handles.activeBrepCount +
            snapshot.handles.activeCurveCount +
            snapshot.handles.activeSurfaceCount;

        if (activeTotal > 0) {
            this.log.warn('DiagnosticsMonitor', 'Handle leak detected after New Document', {
                activeTotal,
                handles: snapshot.handles,
            });
            return true;
        }
        return false;
    }

    private checkMonotonicHandleGrowth(commandName: string, snapshot: MemorySnapshot): void {
        if (!snapshot.handles || !snapshot.scene) return;
        const activeHandles =
            snapshot.handles.activeBrepCount +
            snapshot.handles.activeCurveCount +
            snapshot.handles.activeSurfaceCount;

        // Upper bound estimate of handles legitimately retained by live scene + undo snapshots
        const sceneItems = snapshot.scene.solids + snapshot.scene.curves;
        const expectedMaxUndoHandles = sceneItems * (snapshot.scene.undoStackDepth + 1) + 4;
        const excess = activeHandles - expectedMaxUndoHandles;

        this.recentCommandExcess.push({ command: commandName, excess, activeHandles });
        const n = this.consecutiveGrowthThreshold;
        if (this.recentCommandExcess.length > n) {
            this.recentCommandExcess.shift();
        }

        if (this.recentCommandExcess.length === n) {
            let strictlyIncreasing = true;
            for (let i = 1; i < n; i++) {
                if (this.recentCommandExcess[i].excess <= this.recentCommandExcess[i - 1].excess) {
                    strictlyIncreasing = false;
                    break;
                }
            }
            if (strictlyIncreasing && this.recentCommandExcess[n - 1].excess > 0) {
                this.log.warn(
                    'DiagnosticsMonitor',
                    `Potential handle leak: excess active handles grew monotonically over ${n} consecutive commands`,
                    {
                        commands: this.recentCommandExcess.map(r => r.command),
                        excessSeries: this.recentCommandExcess.map(r => r.excess),
                        activeHandlesSeries: this.recentCommandExcess.map(r => r.activeHandles),
                    }
                );
                this.recentCommandExcess = [];
            }
        }
    }

    private collectSceneStats(): { solids: number; curves: number; undoStackDepth: number } {
        let solids = 0;
        let curves = 0;
        if (this.editor.getSceneCounts) {
            const counts = this.editor.getSceneCounts();
            solids = counts.solids;
            curves = counts.curves;
        } else if (this.editor.db?.visibleObjects) {
            try {
                for (const obj of this.editor.db.visibleObjects) {
                    const name = obj?.constructor?.name || '';
                    if (name === 'Solid') solids += 1;
                    else if (name === 'SpaceInstance' || name === 'Curve3D') curves += 1;
                }
            } catch {
                // ignore
            }
        }
        const undoStackDepth = this.editor.history?.undoStack?.length ?? 0;
        return { solids, curves, undoStackDepth };
    }

    private collectMemoryStats(): MemorySnapshot['memory'] {
        const result: NonNullable<MemorySnapshot['memory']> = {
            rssMB: 0,
            heapUsedMB: 0,
            externalMB: 0,
            arrayBuffersMB: 0,
        };
        try {
            if (typeof process !== 'undefined' && typeof process.memoryUsage === 'function') {
                const mem = process.memoryUsage();
                result.rssMB = roundMB(mem.rss);
                result.heapUsedMB = roundMB(mem.heapUsed);
                result.externalMB = roundMB(mem.external);
                result.arrayBuffersMB = roundMB(mem.arrayBuffers ?? 0);
            }
        } catch {
            // ignore
        }

        try {
            const nativeMem = this.kernel.lifecycle.getProcessMemoryStats?.();
            if (nativeMem && nativeMem.ok) {
                result.nativeRssMB = roundMB(nativeMem.value.rssBytes);
                if (nativeMem.value.privateBytes !== undefined) {
                    result.nativePrivateMB = roundMB(nativeMem.value.privateBytes);
                }
            }
        } catch {
            // ignore
        }

        return result;
    }

    private collectGpuStats(): { geometries: number; textures: number } {
        let geometries = 0;
        let textures = 0;
        if (!this.editor.viewports) return { geometries, textures };
        try {
            for (const vp of this.editor.viewports) {
                const mem = vp?.renderer?.info?.memory;
                if (mem) {
                    geometries += mem.geometries ?? 0;
                    textures += mem.textures ?? 0;
                }
            }
        } catch {
            // ignore
        }
        return { geometries, textures };
    }
}
