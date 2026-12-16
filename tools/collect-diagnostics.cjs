#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { symbolizeCrashLog } = require('./symbolize-crash.cjs');

function resolveDefaultLogsRoot() {
    if (process.env.CRANE3D_LOG_DIR) {
        return process.env.CRANE3D_LOG_DIR;
    }
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        return path.join(appData, 'Crane3D', 'logs');
    }
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Logs', 'Crane3D');
    }
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return path.join(xdgConfig, 'Crane3D', 'logs');
}

function safeReadJson(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return null;
    }
}

function readTailLines(filePath, maxLines) {
    try {
        if (!fs.existsSync(filePath)) return [];
        const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter((l) => l.length > 0);
        return lines.slice(-maxLines);
    } catch {
        return [];
    }
}

function listSessions(logsRootDir) {
    const sessionsRoot = path.join(logsRootDir, 'sessions');
    if (!fs.existsSync(sessionsRoot)) return [];
    const entries = fs.readdirSync(sessionsRoot, { withFileTypes: true });
    const list = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const sessionDir = path.join(sessionsRoot, entry.name);
        const metadata = safeReadJson(path.join(sessionDir, 'session.json'));
        const hasNativeCrash = fs.existsSync(path.join(sessionDir, 'native-crash.log'));
        const hasCrash = hasNativeCrash || metadata?.status === 'crashed' || metadata?.crash != null;
        const mtimeMs = fs.statSync(sessionDir).mtimeMs;
        list.push({
            sessionId: metadata?.sessionId || entry.name,
            sessionDir,
            metadata,
            hasCrash,
            mtimeMs,
        });
    }
    list.sort((a, b) => {
        const aTime = a.metadata?.startedAt ? Date.parse(a.metadata.startedAt) : a.mtimeMs;
        const bTime = b.metadata?.startedAt ? Date.parse(b.metadata.startedAt) : b.mtimeMs;
        if (bTime !== aTime) return bTime - aTime;
        return b.sessionId.localeCompare(a.sessionId);
    });
    return list;
}

function buildReport(sessionDir) {
    const metadata = safeReadJson(path.join(sessionDir, 'session.json'));
    const sessionId = metadata?.sessionId || path.basename(sessionDir);
    const appVersion = metadata
        ? `${metadata.appVersion} (Electron ${metadata.electronVersion || 'n/a'} / Node ${metadata.nodeVersion || 'n/a'})`
        : 'unknown';
    const osArch = metadata
        ? `${metadata.platform} ${metadata.arch} (${metadata.osRelease})`
        : `${process.platform} ${process.arch} (${os.release()})`;
    let statusLine = metadata?.status || 'unknown';
    if (metadata?.crash) {
        statusLine = `${metadata.status} (reason=${metadata.crash.reason}, exitCode=${metadata.crash.exitCode} / ${metadata.crash.exitCodeHex})`;
    }
    const lastStage = metadata?.lastStartupStage || 'none';

    const nativeCrashPath = path.join(sessionDir, 'native-crash.log');
    let nativeCrashContent = '(no native-crash.log in this session)';
    if (fs.existsSync(nativeCrashPath)) {
        const raw = fs.readFileSync(nativeCrashPath, 'utf8').trim();
        nativeCrashContent = raw ? symbolizeCrashLog(raw) : '(native-crash.log is empty)';
    }

    const memoryLines = readTailLines(path.join(sessionDir, 'memory.jsonl'), 10);
    const appLogLines = readTailLines(path.join(sessionDir, 'app.log'), 200);

    return [
        '================ CRANE3D DIAGNOSTIC REPORT ================',
        `Session ID     : ${sessionId}`,
        `App Version    : ${appVersion}`,
        `OS / Arch      : ${osArch}`,
        `Status         : ${statusLine}`,
        `Last Stage     : ${lastStage}`,
        `Started At     : ${metadata?.startedAt || 'unknown'}`,
        `Ended At       : ${metadata?.endedAt || 'running'}`,
        '',
        '--- [1] NATIVE CRASH LOG (SYMBOLIZED) ---',
        nativeCrashContent,
        '',
        '--- [2] MEMORY & HANDLE SNAPSHOTS (LAST 10) ---',
        memoryLines.length > 0 ? memoryLines.join('\n') : '(no memory snapshots recorded)',
        '',
        '--- [3] RECENT APPLICATION LOGS (LAST 200 LINES) ---',
        appLogLines.length > 0 ? appLogLines.join('\n') : '(no application logs recorded)',
        '===========================================================',
        '',
    ].join('\n');
}

function getArgValue(flag) {
    const idx = process.argv.indexOf(flag);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

function main() {
    const crashOnly = process.argv.includes('--crash');
    const explicitSessionId = getArgValue('--session');
    const explicitLogsDir = getArgValue('--logs-dir');
    const explicitOut = getArgValue('--out');

    const logsRoot = explicitLogsDir ? path.resolve(explicitLogsDir) : resolveDefaultLogsRoot();
    const sessions = listSessions(logsRoot);

    if (sessions.length === 0) {
        console.error(`[diag:collect] No sessions found under ${path.join(logsRoot, 'sessions')}`);
        process.exit(1);
    }

    let target = null;
    if (explicitSessionId) {
        target = sessions.find((s) => s.sessionId === explicitSessionId);
    } else if (crashOnly) {
        target = sessions.find((s) => s.hasCrash || s.metadata?.status === 'running');
    } else {
        target = sessions[0];
    }

    if (!target) {
        console.error(`[diag:collect] No matching session found (crashOnly=${crashOnly}, session=${explicitSessionId || 'latest'})`);
        process.exit(1);
    }

    const reportText = buildReport(target.sessionDir);
    const outPath = explicitOut
        ? path.resolve(explicitOut)
        : path.join(os.tmpdir(), `crane3d-diagnostic-${target.sessionId}.txt`);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, reportText, 'utf8');

    console.log(`[diag:collect] Collected session ${target.sessionId}`);
    console.log(`[diag:collect] Report written to: ${outPath}`);
}

if (require.main === module) {
    main();
}

module.exports = { resolveDefaultLogsRoot, listSessions, buildReport };
