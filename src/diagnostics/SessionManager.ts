import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

export interface LogEntry {
    ts: string;
    level: LogLevel;
    process: 'main' | 'renderer' | 'native';
    scope: string;
    message: string;
    meta?: Record<string, unknown>;
}

export interface CrashInfo {
    reason: string;
    exitCode: number;
    exitCodeHex: string;
    hasNativeCrashLog: boolean;
    occurredAt: string;
}

export interface SessionMetadata {
    sessionId: string;
    appVersion: string;
    electronVersion: string;
    nodeVersion: string;
    platform: string;
    arch: string;
    osRelease: string;
    cpuModel: string;
    startedAt: string;
    endedAt: string | null;
    status: 'running' | 'exited' | 'crashed';
    lastStartupStage: string | null;
    crash: CrashInfo | null;
}

export interface MemorySnapshot {
    ts: string;
    trigger: string;
    handles?: {
        activeBrepCount: number;
        activeCurveCount: number;
        activeSurfaceCount: number;
        totalAllocated: number;
        totalDisposed: number;
    };
    scene?: {
        solids: number;
        curves: number;
        undoStackDepth: number;
    };
    memory?: {
        rssMB: number;
        heapUsedMB: number;
        externalMB: number;
        arrayBuffersMB: number;
        nativeRssMB?: number;
        nativePrivateMB?: number;
    };
    gpu?: {
        geometries: number;
        textures: number;
    };
}

export interface SessionSummary {
    sessionId: string;
    sessionDir: string;
    metadata: SessionMetadata | null;
    hasCrash: boolean;
    mtimeMs: number;
}

export interface SessionManagerOptions {
    logsRootDir: string;
    appVersion: string;
    electronVersion?: string;
    nodeVersion?: string;
    pid?: number;
    now?: () => Date;
    maxNormalSessions?: number;
    maxCrashSessions?: number;
    maxLogFileBytes?: number;
    injectEnv?: boolean;
    mirrorToConsole?: boolean;
}

export function formatExitCodeHex(exitCode: number): string {
    const unsigned = exitCode >>> 0;
    return `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
}

export function formatExitCode(exitCode: number): string {
    return `${exitCode} (${formatExitCodeHex(exitCode)})`;
}

export function formatSessionId(date: Date, pid: number): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const yyyy = date.getFullYear();
    const mm = pad(date.getMonth() + 1);
    const dd = pad(date.getDate());
    const hh = pad(date.getHours());
    const mi = pad(date.getMinutes());
    const ss = pad(date.getSeconds());
    return `${yyyy}-${mm}-${dd}_${hh}-${mi}-${ss}_pid${pid}`;
}

export function formatLogLine(entry: LogEntry): string {
    const levelPadded = entry.level.padEnd(5, ' ');
    let metaStr = '';
    if (entry.meta !== undefined && Object.keys(entry.meta).length > 0) {
        try {
            metaStr = ` ${JSON.stringify(entry.meta)}`;
        } catch {
            metaStr = ' [unserializable-meta]';
        }
    }
    return `[${entry.ts}] [${levelPadded}] [${entry.process}:${entry.scope}] ${entry.message}${metaStr}`;
}

function safeReadJson<T>(filePath: string): T | null {
    try {
        if (!fs.existsSync(filePath)) return null;
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    } catch {
        return null;
    }
}

function readTailLines(filePath: string, maxLines: number): string[] {
    try {
        if (!fs.existsSync(filePath)) return [];
        const content = fs.readFileSync(filePath, 'utf8');
        const lines = content.split(/\r?\n/).filter(l => l.length > 0);
        return lines.slice(-maxLines);
    } catch {
        return [];
    }
}

function detectCrashInSessionDir(sessionDir: string, metadata: SessionMetadata | null): boolean {
    if (fs.existsSync(path.join(sessionDir, 'native-crash.log'))) return true;
    if (metadata?.status === 'crashed' || metadata?.crash != null) return true;
    return false;
}

export function listSessions(logsRootDir: string): SessionSummary[] {
    const sessionsRoot = path.join(logsRootDir, 'sessions');
    if (!fs.existsSync(sessionsRoot)) return [];
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(sessionsRoot, { withFileTypes: true });
    } catch {
        return [];
    }

    const result: SessionSummary[] = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const sessionDir = path.join(sessionsRoot, entry.name);
        const metadata = safeReadJson<SessionMetadata>(path.join(sessionDir, 'session.json'));
        let mtimeMs = 0;
        try {
            mtimeMs = fs.statSync(sessionDir).mtimeMs;
        } catch {
            // ignore
        }
        const hasCrash = detectCrashInSessionDir(sessionDir, metadata);
        result.push({
            sessionId: metadata?.sessionId || entry.name,
            sessionDir,
            metadata,
            hasCrash,
            mtimeMs,
        });
    }

    result.sort((a, b) => {
        const aTime = a.metadata?.startedAt ? Date.parse(a.metadata.startedAt) : a.mtimeMs;
        const bTime = b.metadata?.startedAt ? Date.parse(b.metadata.startedAt) : b.mtimeMs;
        if (bTime !== aTime) return bTime - aTime;
        return b.sessionId.localeCompare(a.sessionId);
    });
    return result;
}

export function findLatestSession(
    logsRootDir: string,
    options?: { crashOnly?: boolean; excludeSessionId?: string }
): SessionSummary | null {
    const sessions = listSessions(logsRootDir);
    for (const session of sessions) {
        if (options?.excludeSessionId && session.sessionId === options.excludeSessionId) {
            continue;
        }
        if (options?.crashOnly) {
            const crashedOrAbnormal = session.hasCrash || session.metadata?.status === 'running';
            if (!crashedOrAbnormal) continue;
        }
        return session;
    }
    return null;
}

export function buildDiagnosticReportText(
    sessionDir: string,
    options?: {
        symbolizedNativeCrashLog?: string;
        recentNativeCalls?: ReadonlyArray<Record<string, unknown>>;
    }
): string {
    const metadata = safeReadJson<SessionMetadata>(path.join(sessionDir, 'session.json'));
    const sessionId = metadata?.sessionId ?? path.basename(sessionDir);
    const appVersion = metadata
        ? `${metadata.appVersion} (Electron ${metadata.electronVersion || 'n/a'} / Node ${metadata.nodeVersion || 'n/a'})`
        : 'unknown';
    const osArch = metadata
        ? `${metadata.platform} ${metadata.arch} (${metadata.osRelease})`
        : `${process.platform} ${process.arch} (${os.release()})`;

    let statusLine = metadata?.status ?? 'unknown';
    if (metadata?.crash) {
        statusLine = `${metadata.status} (reason=${metadata.crash.reason}, exitCode=${metadata.crash.exitCode} / ${metadata.crash.exitCodeHex})`;
    }
    const lastStage = metadata?.lastStartupStage ?? 'none';

    const nativeCrashPath = path.join(sessionDir, 'native-crash.log');
    let nativeCrashContent = '(no native-crash.log in this session)';
    if (options?.symbolizedNativeCrashLog) {
        nativeCrashContent = options.symbolizedNativeCrashLog.trim();
    } else if (fs.existsSync(nativeCrashPath)) {
        try {
            nativeCrashContent = fs.readFileSync(nativeCrashPath, 'utf8').trim() || '(native-crash.log is empty)';
        } catch (err) {
            nativeCrashContent = `(failed to read native-crash.log: ${String(err)})`;
        }
    }

    const memoryLines = readTailLines(path.join(sessionDir, 'memory.jsonl'), 10);
    const memorySection = memoryLines.length > 0
        ? memoryLines.join('\n')
        : '(no memory snapshots recorded)';

    const appLogLines = readTailLines(path.join(sessionDir, 'app.log'), 200);
    const appLogSection = appLogLines.length > 0
        ? appLogLines.join('\n')
        : '(no application logs recorded)';

    const sections: string[] = [
        '================ CRANE3D DIAGNOSTIC REPORT ================',
        `Session ID     : ${sessionId}`,
        `App Version    : ${appVersion}`,
        `OS / Arch      : ${osArch}`,
        `Status         : ${statusLine}`,
        `Last Stage     : ${lastStage}`,
        `Started At     : ${metadata?.startedAt ?? 'unknown'}`,
        `Ended At       : ${metadata?.endedAt ?? 'running'}`,
        '',
        '--- [1] NATIVE CRASH LOG ---',
        nativeCrashContent,
        '',
    ];

    if (options?.recentNativeCalls && options.recentNativeCalls.length > 0) {
        sections.push('--- [1B] RECENT NATIVE CALLS (FLIGHT RECORDER) ---');
        for (const rec of options.recentNativeCalls) {
            sections.push(JSON.stringify(rec));
        }
        sections.push('');
    }

    sections.push(
        '--- [2] MEMORY & HANDLE SNAPSHOTS (LAST 10) ---',
        memorySection,
        '',
        '--- [3] RECENT APPLICATION LOGS (LAST 200 LINES) ---',
        appLogSection,
        '==========================================================='
    );

    return sections.join('\n') + '\n';
}

export class SessionManager {
    readonly logsRootDir: string;
    readonly sessionsRootDir: string;
    readonly maxNormalSessions: number;
    readonly maxCrashSessions: number;
    readonly maxLogFileBytes: number;
    private readonly now: () => Date;
    private readonly pid: number;
    private readonly injectEnv: boolean;
    private readonly mirrorToConsole: boolean;

    private _sessionId = '';
    private _sessionDir = '';
    private _appLogPath = '';
    private _memoryLogPath = '';
    private _sessionJsonPath = '';
    private _previousCrashSessionDir: string | null = null;
    private _metadata: SessionMetadata | null = null;
    private _initialized = false;

    constructor(private readonly options: SessionManagerOptions) {
        this.logsRootDir = options.logsRootDir;
        this.sessionsRootDir = path.join(options.logsRootDir, 'sessions');
        this.maxNormalSessions = options.maxNormalSessions ?? 15;
        this.maxCrashSessions = options.maxCrashSessions ?? 5;
        this.maxLogFileBytes = options.maxLogFileBytes ?? 10 * 1024 * 1024;
        this.now = options.now ?? (() => new Date());
        this.pid = options.pid ?? process.pid;
        this.injectEnv = options.injectEnv ?? true;
        this.mirrorToConsole = options.mirrorToConsole ?? false;
    }

    get initialized(): boolean { return this._initialized; }
    get sessionId(): string { return this._sessionId; }
    get sessionDir(): string { return this._sessionDir; }
    get appLogPath(): string { return this._appLogPath; }
    get memoryLogPath(): string { return this._memoryLogPath; }
    get sessionJsonPath(): string { return this._sessionJsonPath; }
    get previousCrashSessionDir(): string | null { return this._previousCrashSessionDir; }
    get metadata(): SessionMetadata | null { return this._metadata ? { ...this._metadata } : null; }

    init(): SessionMetadata {
        if (this._initialized && this._metadata) {
            return this._metadata;
        }

        fs.mkdirSync(this.sessionsRootDir, { recursive: true });

        // Inspect previous sessions before creating the new one.
        const prevCrash = findLatestSession(this.logsRootDir, { crashOnly: true });
        this._previousCrashSessionDir = prevCrash ? prevCrash.sessionDir : null;

        const startDate = this.now();
        let candidateId = formatSessionId(startDate, this.pid);
        let candidateDir = path.join(this.sessionsRootDir, candidateId);
        let suffix = 1;
        while (fs.existsSync(candidateDir)) {
            candidateId = `${formatSessionId(startDate, this.pid)}_${suffix++}`;
            candidateDir = path.join(this.sessionsRootDir, candidateId);
        }

        fs.mkdirSync(candidateDir, { recursive: true });

        this._sessionId = candidateId;
        this._sessionDir = candidateDir;
        this._appLogPath = path.join(candidateDir, 'app.log');
        this._memoryLogPath = path.join(candidateDir, 'memory.jsonl');
        this._sessionJsonPath = path.join(candidateDir, 'session.json');

        const cpus = os.cpus();
        this._metadata = {
            sessionId: this._sessionId,
            appVersion: this.options.appVersion,
            electronVersion: this.options.electronVersion ?? (process.versions.electron || ''),
            nodeVersion: this.options.nodeVersion ?? process.versions.node,
            platform: process.platform,
            arch: process.arch,
            osRelease: os.release(),
            cpuModel: cpus.length > 0 ? cpus[0].model : 'unknown',
            startedAt: startDate.toISOString(),
            endedAt: null,
            status: 'running',
            lastStartupStage: null,
            crash: null,
        };

        this.persistMetadata();
        this._initialized = true;

        if (this.injectEnv) {
            process.env.CRANE3D_SESSION_DIR = this._sessionDir;
            process.env.CRANE3D_SESSION_ID = this._sessionId;
        }

        this.pruneOldSessions();
        return this._metadata;
    }

    private persistMetadata(): void {
        if (!this._metadata || !this._sessionJsonPath) return;
        try {
            const tmpPath = `${this._sessionJsonPath}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(this._metadata, null, 2) + '\n', 'utf8');
            fs.renameSync(tmpPath, this._sessionJsonPath);
        } catch {
            try {
                fs.writeFileSync(this._sessionJsonPath, JSON.stringify(this._metadata, null, 2) + '\n', 'utf8');
            } catch {
                // Avoid throwing inside diagnostic persistence
            }
        }
    }

    private rotateLogIfNeeded(): void {
        if (!this._appLogPath) return;
        try {
            if (!fs.existsSync(this._appLogPath)) return;
            const stat = fs.statSync(this._appLogPath);
            if (stat.size >= this.maxLogFileBytes) {
                const rotatedPath = `${this._appLogPath}.1`;
                if (fs.existsSync(rotatedPath)) {
                    fs.unlinkSync(rotatedPath);
                }
                fs.renameSync(this._appLogPath, rotatedPath);
            }
        } catch {
            // ignore rotation errors
        }
    }

    writeLog(entry: LogEntry): void {
        if (!this._initialized) return;
        const line = formatLogLine(entry);
        try {
            this.rotateLogIfNeeded();
            fs.appendFileSync(this._appLogPath, line + '\n', 'utf8');
        } catch {
            // ignore disk errors
        }
        if (this.mirrorToConsole) {
            if (entry.level === 'ERROR' || entry.level === 'FATAL') {
                console.error(line);
            } else if (entry.level === 'WARN') {
                console.warn(line);
            } else {
                console.log(line);
            }
        }
    }

    recordStartupStage(stage: string): void {
        if (!this._initialized || !this._metadata) return;
        this._metadata.lastStartupStage = stage;
        this.persistMetadata();
        this.writeLog({
            ts: this.now().toISOString(),
            level: 'INFO',
            process: 'renderer',
            scope: 'Startup',
            message: stage,
        });
    }

    writeMemorySnapshot(snapshot: MemorySnapshot): void {
        if (!this._initialized || !this._memoryLogPath) return;
        try {
            fs.appendFileSync(this._memoryLogPath, JSON.stringify(snapshot) + '\n', 'utf8');
        } catch {
            // ignore
        }
    }

    recordCrash(info: { reason: string; exitCode: number; occurredAt?: string }): string {
        if (!this._initialized || !this._metadata) return '';
        const occurredAt = info.occurredAt ?? this.now().toISOString();
        const hasNativeCrashLog = fs.existsSync(path.join(this._sessionDir, 'native-crash.log'));

        this._metadata.status = 'crashed';
        this._metadata.endedAt = occurredAt;
        this._metadata.crash = {
            reason: info.reason,
            exitCode: info.exitCode,
            exitCodeHex: formatExitCodeHex(info.exitCode),
            hasNativeCrashLog,
            occurredAt,
        };
        this.persistMetadata();

        this.writeLog({
            ts: occurredAt,
            level: 'FATAL',
            process: 'main',
            scope: 'Crash',
            message: `Renderer process gone: reason=${info.reason} exitCode=${formatExitCode(info.exitCode)} lastStartupStage=${this._metadata.lastStartupStage ?? 'none'}`,
            meta: {
                hasNativeCrashLog,
            },
        });

        return this.writeDiagnosticReport();
    }

    markExited(): void {
        if (!this._initialized || !this._metadata) return;
        if (this._metadata.status === 'running') {
            this._metadata.status = 'exited';
            this._metadata.endedAt = this.now().toISOString();
            this.persistMetadata();
        }
    }

    writeDiagnosticReport(
        targetSessionDir?: string,
        options?: {
            symbolizedNativeCrashLog?: string;
            recentNativeCalls?: ReadonlyArray<Record<string, unknown>>;
        }
    ): string {
        const dir = targetSessionDir ?? this._sessionDir;
        if (!dir) return '';
        const reportText = buildDiagnosticReportText(dir, options);
        const reportPath = path.join(dir, 'diagnostic-report.txt');
        try {
            fs.writeFileSync(reportPath, reportText, 'utf8');
        } catch {
            // ignore
        }
        return reportPath;
    }

    exportDiagnosticReport(
        destPath: string,
        targetSessionDir?: string,
        options?: {
            symbolizedNativeCrashLog?: string;
            recentNativeCalls?: ReadonlyArray<Record<string, unknown>>;
        }
    ): string {
        const dir = targetSessionDir ?? this._sessionDir;
        const reportText = buildDiagnosticReportText(dir, options);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, reportText, 'utf8');
        return destPath;
    }

    pruneOldSessions(): { deleted: string[] } {
        const sessions = listSessions(this.logsRootDir);
        const crashSessions: SessionSummary[] = [];
        const normalSessions: SessionSummary[] = [];

        for (const s of sessions) {
            if (s.sessionId === this._sessionId) continue;
            if (s.hasCrash) {
                crashSessions.push(s);
            } else {
                normalSessions.push(s);
            }
        }

        const toDelete: SessionSummary[] = [
            ...crashSessions.slice(this.maxCrashSessions),
            ...normalSessions.slice(this.maxNormalSessions),
        ];

        const deleted: string[] = [];
        for (const s of toDelete) {
            try {
                fs.rmSync(s.sessionDir, { recursive: true, force: true });
                deleted.push(s.sessionId);
            } catch {
                // ignore locked directories
            }
        }
        return { deleted };
    }
}
