import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DiagnosticsMonitor, type MonitorableEditor, type MonitorableKernel } from '../../src/diagnostics/DiagnosticsMonitor';
import { Logger, type LogTransport } from '../../src/diagnostics/Logger';
import {
    buildDiagnosticReportText,
    formatExitCode,
    formatExitCodeHex,
    listSessions,
    SessionManager,
    type LogEntry,
    type MemorySnapshot,
} from '../../src/diagnostics/SessionManager';
import type { HandleStats } from '../../src/kernel/types';

function makeTempDir(prefix: string): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('SessionManager & Per-Session Diagnostics', () => {
    const tempDirs: string[] = [];
    const createRoot = () => {
        const dir = makeTempDir('crane3d-diag-test-');
        tempDirs.push(dir);
        return dir;
    };

    afterEach(() => {
        while (tempDirs.length > 0) {
            const dir = tempDirs.pop()!;
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('creates isolated session directory, records startup stages, and marks exited cleanly', () => {
        const logsRoot = createRoot();
        let tick = Date.parse('2026-12-16T00:05:12.345Z');
        const mgr = new SessionManager({
            logsRootDir: logsRoot,
            appVersion: '0.7.2',
            electronVersion: '45.7.0',
            nodeVersion: '26.15.0',
            pid: 12345,
            now: () => new Date(tick),
            injectEnv: false,
        });

        const meta = mgr.init();
        expect(meta.status).toBe('running');
        expect(meta.sessionId).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_pid12345$/);
        expect(fs.existsSync(mgr.sessionDir)).toBe(true);
        expect(fs.existsSync(mgr.sessionJsonPath)).toBe(true);

        tick += 1000;
        mgr.recordStartupStage('kernel-init-done');
        mgr.recordStartupStage('backup-load-loaded');

        const persistedRunning = JSON.parse(fs.readFileSync(mgr.sessionJsonPath, 'utf8'));
        expect(persistedRunning.lastStartupStage).toBe('backup-load-loaded');
        expect(persistedRunning.status).toBe('running');

        const appLog = fs.readFileSync(mgr.appLogPath, 'utf8');
        expect(appLog).toContain('[renderer:Startup] kernel-init-done');
        expect(appLog).toContain('[renderer:Startup] backup-load-loaded');

        tick += 2000;
        mgr.markExited();
        const persistedExited = JSON.parse(fs.readFileSync(mgr.sessionJsonPath, 'utf8'));
        expect(persistedExited.status).toBe('exited');
        expect(persistedExited.endedAt).toBe(new Date(tick).toISOString());
    });

    test('prunes old sessions keeping newest 15 normal and 5 crash sessions', () => {
        const logsRoot = createRoot();
        const sessionsRoot = path.join(logsRoot, 'sessions');
        fs.mkdirSync(sessionsRoot, { recursive: true });

        const baseTime = Date.parse('2026-12-01T00:00:00.000Z');
        // Create 18 normal sessions
        for (let i = 0; i < 18; i++) {
            const id = `2026-12-01_00-${String(i).padStart(2, '0')}-00_pid${1000 + i}`;
            const dir = path.join(sessionsRoot, id);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(
                path.join(dir, 'session.json'),
                JSON.stringify({
                    sessionId: id,
                    startedAt: new Date(baseTime + i * 60_000).toISOString(),
                    status: 'exited',
                    crash: null,
                })
            );
        }
        // Create 7 crash sessions
        for (let i = 0; i < 7; i++) {
            const id = `2026-12-02_00-${String(i).padStart(2, '0')}-00_pid${2000 + i}`;
            const dir = path.join(sessionsRoot, id);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(
                path.join(dir, 'session.json'),
                JSON.stringify({
                    sessionId: id,
                    startedAt: new Date(baseTime + 86_400_000 + i * 60_000).toISOString(),
                    status: 'crashed',
                    crash: { reason: 'crashed', exitCode: -1073741819, exitCodeHex: '0xC0000005', hasNativeCrashLog: true, occurredAt: new Date().toISOString() },
                })
            );
            fs.writeFileSync(path.join(dir, 'native-crash.log'), 'SIGSEGV test\n');
        }

        const mgr = new SessionManager({
            logsRootDir: logsRoot,
            appVersion: '0.7.2',
            now: () => new Date('2026-12-16T00:00:00.000Z'),
            injectEnv: false,
        });
        mgr.init();

        // Previous crash session should be detected as the newest crash session (i = 6)
        expect(mgr.previousCrashSessionDir).toContain('pid2006');

        const remaining = listSessions(logsRoot).filter((s) => s.sessionId !== mgr.sessionId);
        const remainingNormal = remaining.filter((s) => !s.hasCrash);
        const remainingCrash = remaining.filter((s) => s.hasCrash);

        expect(remainingNormal.length).toBe(15);
        expect(remainingCrash.length).toBe(5);
        // Oldest normal sessions (pid1000..1002) and oldest crash sessions (pid2000..2001) should be pruned
        expect(remaining.some((s) => s.sessionId.includes('pid1000'))).toBe(false);
        expect(remaining.some((s) => s.sessionId.includes('pid2000'))).toBe(false);
        expect(remaining.some((s) => s.sessionId.includes('pid1017'))).toBe(true);
        expect(remaining.some((s) => s.sessionId.includes('pid2006'))).toBe(true);
    });

    test('rotates app.log when maxLogFileBytes is exceeded', () => {
        const logsRoot = createRoot();
        const mgr = new SessionManager({
            logsRootDir: logsRoot,
            appVersion: '0.7.2',
            maxLogFileBytes: 200,
            injectEnv: false,
        });
        mgr.init();

        for (let i = 0; i < 10; i++) {
            mgr.writeLog({
                ts: '2026-12-16T00:00:00.000Z',
                level: 'INFO',
                process: 'main',
                scope: 'Test',
                message: `Message number ${i} with enough padding to trigger rotation`,
            });
        }

        expect(fs.existsSync(mgr.appLogPath)).toBe(true);
        expect(fs.existsSync(`${mgr.appLogPath}.1`)).toBe(true);
    });

    test('records crash metadata and generates structured diagnostic-report.txt', () => {
        const logsRoot = createRoot();
        const mgr = new SessionManager({
            logsRootDir: logsRoot,
            appVersion: '0.7.2',
            electronVersion: '45.7.0',
            nodeVersion: '26.15.0',
            injectEnv: false,
        });
        mgr.init();
        mgr.recordStartupStage('backup-load-loaded');
        mgr.writeMemorySnapshot({
            ts: '2026-12-16T00:05:20.000Z',
            trigger: 'command:ExtrudeCommand',
            handles: { activeBrepCount: 2, activeCurveCount: 1, activeSurfaceCount: 0, totalAllocated: 10, totalDisposed: 7 },
        });
        fs.writeFileSync(
            path.join(mgr.sessionDir, 'native-crash.log'),
            '=== CRANE3D NATIVE CRASH LOG ===\nSignal: 11 (SIGSEGV)\n#00 TessellateBrep (tessellator.cc:428)\n'
        );

        const reportPath = mgr.recordCrash({ reason: 'crashed', exitCode: -1073741819 });
        expect(fs.existsSync(reportPath)).toBe(true);

        const report = fs.readFileSync(reportPath, 'utf8');
        expect(report).toContain('CRANE3D DIAGNOSTIC REPORT');
        expect(report).toContain('0xC0000005');
        expect(report).toContain('backup-load-loaded');
        expect(report).toContain('TessellateBrep (tessellator.cc:428)');
        expect(report).toContain('command:ExtrudeCommand');
        expect(formatExitCodeHex(-1073741819)).toBe('0xC0000005');
        expect(formatExitCode(-1073741819)).toBe('-1073741819 (0xC0000005)');

        // Verify CLI collector can also collect this crash session
        const outFile = path.join(logsRoot, 'collected.txt');
        const script = path.resolve(__dirname, '..', '..', 'tools', 'collect-diagnostics.cjs');
        cp.execFileSync(process.execPath, [script, '--crash', '--logs-dir', logsRoot, '--out', outFile], {
            stdio: 'pipe',
        });
        expect(fs.existsSync(outFile)).toBe(true);
        expect(fs.readFileSync(outFile, 'utf8')).toContain('TessellateBrep (tessellator.cc:428)');
        expect(buildDiagnosticReportText(mgr.sessionDir)).toContain(mgr.sessionId);
    });
});

describe('Unified Logger', () => {
    test('respects log levels and routes ERROR/FATAL/Startup synchronously', () => {
        const sent: Array<{ entry: LogEntry; sync: boolean }> = [];
        const transport: LogTransport = {
            send(entry, sync) {
                sent.push({ entry, sync });
            },
        };
        const log = new Logger({
            level: 'INFO',
            processKind: 'renderer',
            transport,
            mirrorToConsole: false,
        });

        log.debug('Test', 'should be filtered');
        log.info('Test', 'normal info');
        log.warn('Test', 'normal warn');
        log.info('Startup', 'kernel-init-done');
        log.error('Test', 'critical error', { code: 'E_FAIL' });
        log.fatal('Test', 'fatal crash');

        expect(sent.length).toBe(5);
        expect(sent[0]).toMatchObject({ sync: false, entry: { level: 'INFO', scope: 'Test' } });
        expect(sent[1]).toMatchObject({ sync: false, entry: { level: 'WARN', scope: 'Test' } });
        expect(sent[2]).toMatchObject({ sync: true, entry: { level: 'INFO', scope: 'Startup' } });
        expect(sent[3]).toMatchObject({ sync: true, entry: { level: 'ERROR', scope: 'Test', meta: { code: 'E_FAIL' } } });
        expect(sent[4]).toMatchObject({ sync: true, entry: { level: 'FATAL', scope: 'Test' } });

        log.setLevel('DEBUG');
        log.debug('Test', 'now visible');
        expect(sent.length).toBe(6);
        expect(sent[5].entry.level).toBe('DEBUG');
        expect(sent[5].sync).toBe(false);
    });
});

describe('DiagnosticsMonitor', () => {
    function createMockHarness(initialStats: HandleStats, initialScene: { solids: number; curves: number; undo: number }) {
        const commandListeners = new Set<(cmd: { constructor?: { name?: string } }) => void>();
        const backupListeners = new Set<() => void>();
        let stats = { ...initialStats };
        let scene = { ...initialScene };

        const editor: MonitorableEditor = {
            signals: {
                commandFinishedSuccessfully: {
                    add: (cb) => commandListeners.add(cb),
                    remove: (cb) => commandListeners.delete(cb),
                },
                backupLoaded: {
                    add: (cb) => backupListeners.add(cb),
                    remove: (cb) => backupListeners.delete(cb),
                },
            },
            getSceneCounts: () => ({ solids: scene.solids, curves: scene.curves }),
            history: {
                get undoStack() {
                    return new Array(scene.undo);
                },
            },
            viewports: [
                { renderer: { info: { memory: { geometries: 12, textures: 3 } } } },
            ],
        };

        const kernel: MonitorableKernel = {
            lifecycle: {
                getHandleStats: () => ({ ok: true, value: { ...stats } }),
                getProcessMemoryStats: () => ({ ok: true, value: { rssBytes: 128 * 1024 * 1024, privateBytes: 64 * 1024 * 1024, virtualBytes: 512 * 1024 * 1024 } }),
            },
        };

        return {
            editor,
            kernel,
            setStats: (next: HandleStats) => { stats = { ...next }; },
            setScene: (next: { solids: number; curves: number; undo: number }) => { scene = { ...next }; },
            emitCommand: (name: string) => {
                for (const cb of commandListeners) cb({ constructor: { name } });
            },
            emitBackupLoaded: () => {
                for (const cb of backupListeners) cb();
            },
        };
    }

    test('warns when handles remain active after New Document (empty scene)', () => {
        const logs: LogEntry[] = [];
        const snapshots: MemorySnapshot[] = [];
        const log = new Logger({
            level: 'DEBUG',
            processKind: 'renderer',
            mirrorToConsole: false,
            transport: { send: (e) => logs.push(e) },
        });

        const harness = createMockHarness(
            { activeBrepCount: 2, activeCurveCount: 0, activeSurfaceCount: 0, totalAllocated: 5, totalDisposed: 3 },
            { solids: 0, curves: 0, undo: 0 }
        );

        const monitor = new DiagnosticsMonitor(harness.editor, harness.kernel, {
            intervalMs: 0,
            sendSnapshot: (s) => snapshots.push(s),
            log,
        });
        monitor.start();

        harness.emitBackupLoaded();
        expect(snapshots.length).toBe(1);
        expect(snapshots[0].gpu).toEqual({ geometries: 12, textures: 3 });
        expect(logs.some((l) => l.level === 'WARN' && l.message.includes('Handle leak detected after New Document'))).toBe(true);

        // When handles are clean, no leak warning should be emitted
        logs.length = 0;
        harness.setStats({ activeBrepCount: 0, activeCurveCount: 0, activeSurfaceCount: 0, totalAllocated: 5, totalDisposed: 5 });
        expect(monitor.checkAfterNewDocument()).toBe(false);
        expect(logs.length).toBe(0);

        monitor.dispose();
    });

    test('warns on monotonic excess handle growth across 5 consecutive commands', () => {
        const logs: LogEntry[] = [];
        const log = new Logger({
            level: 'DEBUG',
            processKind: 'renderer',
            mirrorToConsole: false,
            transport: { send: (e) => logs.push(e) },
        });

        const harness = createMockHarness(
            { activeBrepCount: 0, activeCurveCount: 0, activeSurfaceCount: 0, totalAllocated: 0, totalDisposed: 0 },
            { solids: 1, curves: 0, undo: 1 }
        );

        const monitor = new DiagnosticsMonitor(harness.editor, harness.kernel, {
            intervalMs: 0,
            consecutiveGrowthThreshold: 5,
            sendSnapshot: () => {},
            log,
        });
        monitor.start();

        for (let i = 1; i <= 5; i++) {
            harness.setStats({
                activeBrepCount: 10 + i * 3,
                activeCurveCount: 0,
                activeSurfaceCount: 0,
                totalAllocated: 10 + i * 3,
                totalDisposed: 0,
            });
            harness.emitCommand(`TestCmd${i}`);
        }

        expect(logs.some((l) => l.level === 'WARN' && l.message.includes('grew monotonically over 5 consecutive commands'))).toBe(true);
        monitor.dispose();
    });
});
