#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function emit(obj, exitCode) {
    process.stdout.write(JSON.stringify(obj) + '\n');
    process.exit(exitCode);
}

const args = process.argv.slice(2);
let inPath = '';
let outPath = '';
let format = '';

for (let i = 0; i < args.length; i++) {
    if (args[i] === '--in' && i + 1 < args.length) inPath = args[++i];
    else if (args[i] === '--out' && i + 1 < args.length) outPath = args[++i];
    else if (args[i] === '--format' && i + 1 < args.length) format = args[++i].toLowerCase();
}

if (!inPath || !outPath || !format) {
    emit({ ok: false, error: 'Usage: crane-cad-converter --in <input_path> --out <output_path> --format smb|step|iges' }, 1);
}

if (!['smb', 'step', 'iges'].includes(format)) {
    emit({ ok: false, error: `Unsupported format: ${format}` }, 1);
}

if (!fs.existsSync(inPath)) {
    emit({ ok: false, error: `Input file not found: ${inPath}` }, 1);
}

// If a compiled native binary exists, delegate directly to it
const nativeCandidates = [
    path.resolve(__dirname, '../build/crane-cad-converter'),
    path.resolve(__dirname, '../build/Release/crane-cad-converter.exe'),
];
for (const bin of nativeCandidates) {
    if (fs.existsSync(bin)) {
        const res = spawnSync(bin, ['--in', inPath, '--out', outPath, '--format', format], { encoding: 'utf-8' });
        if (res.stdout) process.stdout.write(res.stdout);
        process.exit(res.status ?? 1);
    }
}

// Direct SMB passthrough when both input and output are SMB
if (inPath.toLowerCase().endsWith('.smb') && format === 'smb') {
    try {
        fs.copyFileSync(inPath, outPath);
        emit({ ok: true, entities: 1 }, 0);
    } catch (err) {
        emit({ ok: false, error: err instanceof Error ? err.message : String(err) }, 1);
    }
}

emit({
    ok: false,
    error: `OCCT native converter binary not built on this host; cannot convert ${path.extname(inPath)} to ${format}`,
}, 1);
