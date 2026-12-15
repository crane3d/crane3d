#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const addonPath = path.join(rootDir, 'build', 'Release', 'smlib.node');
const submoduleDir = path.join(rootDir, 'external', 'usd-brep');
const forceRebuild = process.argv.includes('--force');

if (!forceRebuild && fs.existsSync(addonPath)) {
    console.log('[smlib] build/Release/smlib.node is ready.');
    process.exit(0);
}

if (!fs.existsSync(submoduleDir) || fs.readdirSync(submoduleDir).length === 0) {
    console.error(
        '[smlib] Missing external/usd-brep submodule.\n' +
        'Please initialize git submodules first:\n' +
        '  git submodule update --init --recursive'
    );
    process.exit(1);
}

function run(cmd, args) {
    const res = spawnSync(cmd, args, { cwd: rootDir, stdio: 'inherit' });
    if (res.error) {
        console.error(`[smlib] Failed to launch "${cmd}": ${res.error.message}`);
        process.exit(1);
    }
    if (res.status !== 0) {
        process.exit(res.status ?? 1);
    }
}

console.log(
    forceRebuild
        ? '[smlib] Building native addon (build/Release/smlib.node)...'
        : '[smlib] build/Release/smlib.node not found. Building native addon...'
);

run('cmake', [
    '-S', 'backends/smlib',
    '-B', 'backends/smlib/build',
    '-DBUILD_NAPI_ADDON=ON',
    '-DBUILD_CPP_TESTS=OFF',
]);

run('cmake', [
    '--build', 'backends/smlib/build',
    '--config', 'Release',
    '--parallel',
]);

if (!fs.existsSync(addonPath)) {
    console.error('[smlib] CMake build finished, but build/Release/smlib.node was not produced.');
    process.exit(1);
}

console.log('[smlib] Built build/Release/smlib.node successfully.');
