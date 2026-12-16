#!/usr/bin/env node
'use strict';

const cp = require('child_process');
const fs = require('fs');
const path = require('path');

function commandExists(cmd) {
    try {
        const checker = process.platform === 'win32' ? 'where' : 'which';
        cp.execFileSync(checker, [cmd], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

function symbolizeLinuxFrame(binaryPath, offsetHex) {
    if (!fs.existsSync(binaryPath)) return null;
    if (commandExists('llvm-symbolizer')) {
        try {
            const out = cp.execFileSync(
                'llvm-symbolizer',
                ['--demangle', '--inlines=false', '-e', binaryPath, offsetHex],
                { encoding: 'utf8', timeout: 3000 }
            ).trim();
            const lines = out.split(/\r?\n/).filter(Boolean);
            if (lines.length >= 2 && !lines[1].startsWith('??')) {
                return `${lines[0]} (${lines[1]})`;
            }
        } catch {
            // fallback to addr2line
        }
    }
    if (commandExists('addr2line')) {
        try {
            const out = cp.execFileSync(
                'addr2line',
                ['-C', '-f', '-e', binaryPath, offsetHex],
                { encoding: 'utf8', timeout: 3000 }
            ).trim();
            const lines = out.split(/\r?\n/).filter(Boolean);
            if (lines.length >= 2 && !lines[1].startsWith('??')) {
                return `${lines[0]} (${lines[1]})`;
            }
        } catch {
            // ignore
        }
    }
    return null;
}

function symbolizeMacFrame(binaryPath, loadAddrHex, addrHex) {
    if (!fs.existsSync(binaryPath) || !commandExists('atos')) return null;
    try {
        const out = cp.execFileSync(
            'atos',
            ['-o', binaryPath, '-l', loadAddrHex, addrHex],
            { encoding: 'utf8', timeout: 3000 }
        ).trim();
        if (out && !out.startsWith('0x')) {
            return out;
        }
    } catch {
        // ignore
    }
    return null;
}

function symbolizeCrashLog(rawText) {
    if (!rawText || typeof rawText !== 'string') return '';
    if (process.platform === 'win32') {
        return rawText;
    }

    const lines = rawText.split(/\r?\n/);
    const outLines = [];

    // Linux backtrace_symbols_fd format:
    //   /path/to/binary(symbol+0x1a) [0x55...]
    //   /path/to/smlib.node(+0x12345) [0x7f...]
    const linuxFrameRe = /^([^\s(]+)\(([^)]*)\)\s*\[(0x[0-9a-fA-F]+)\]$/;
    // macOS backtrace_symbols_fd format:
    //   0   smlib.node  0x000000010abcd123 symbol + 42
    const macFrameRe = /^(\d+)\s+(\S+)\s+(0x[0-9a-fA-F]+)\s+(.+)$/;

    for (const line of lines) {
        if (process.platform === 'linux') {
            const m = line.match(linuxFrameRe);
            if (m) {
                const binaryPath = m[1];
                const inner = m[2];
                const absAddr = m[3];
                const plusIdx = inner.lastIndexOf('+');
                let resolved = null;
                if (plusIdx !== -1) {
                    const offsetHex = inner.slice(plusIdx + 1);
                    if (offsetHex.startsWith('0x')) {
                        resolved = symbolizeLinuxFrame(binaryPath, offsetHex);
                    }
                }
                if (!resolved) {
                    resolved = symbolizeLinuxFrame(binaryPath, absAddr);
                }
                if (resolved) {
                    outLines.push(`${line}  =>  ${resolved}`);
                    continue;
                }
            }
        } else if (process.platform === 'darwin') {
            const m = line.match(macFrameRe);
            if (m) {
                const binaryName = m[2];
                const addr = m[3];
                const candidate = path.resolve(process.cwd(), 'build', 'Release', binaryName);
                const resolved = symbolizeMacFrame(candidate, '0x0', addr);
                if (resolved) {
                    outLines.push(`${line}  =>  ${resolved}`);
                    continue;
                }
            }
        }
        outLines.push(line);
    }

    return outLines.join('\n');
}

if (require.main === module) {
    const filePath = process.argv[2];
    if (!filePath) {
        console.error('Usage: node tools/symbolize-crash.cjs <path/to/native-crash.log>');
        process.exit(1);
    }
    if (!fs.existsSync(filePath)) {
        console.error(`File not found: ${filePath}`);
        process.exit(1);
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    process.stdout.write(symbolizeCrashLog(raw) + '\n');
}

module.exports = { symbolizeCrashLog };
