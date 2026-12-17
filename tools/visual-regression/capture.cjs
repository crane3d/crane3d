#!/usr/bin/env node
'use strict';

/**
 * Headless visual regression capture CLI for Crane3D.
 *
 * Wraps `xvfb-run` + Electron + SwiftShader WebGL flags so it can run on
 * GPU-less Linux cloud servers or CI runners.
 *
 * Usage:
 *   node tools/visual-regression/capture.cjs --out .visual-regression/r140-dpr1 --dpr 1
 *   node tools/visual-regression/capture.cjs --out .visual-regression/r140-dpr2 --dpr 2 --scenes s1,s8 --no-video
 */

const path = require('path');
const { spawnSync } = require('child_process');
const electronBinary = require('electron');

const rawArgs = process.argv.slice(2);
let width = 1280;
let height = 720;
let dpr = 1;

for (let i = 0; i < rawArgs.length; i++) {
    if (rawArgs[i] === '--width' && rawArgs[i + 1]) width = Number(rawArgs[i + 1]);
    if (rawArgs[i] === '--height' && rawArgs[i + 1]) height = Number(rawArgs[i + 1]);
    if (rawArgs[i] === '--dpr' && rawArgs[i + 1]) dpr = Number(rawArgs[i + 1]);
}

const runnerScript = path.resolve(__dirname, 'electron-runner.cjs');
const screenW = Math.max(1280, Math.ceil(width * dpr));
const screenH = Math.max(720, Math.ceil(height * dpr));

const electronFlags = [
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    `--force-device-scale-factor=${dpr}`,
    runnerScript,
    ...rawArgs,
];

const useXvfb = process.platform === 'linux' && !process.env.DISPLAY;
const cmd = useXvfb ? 'xvfb-run' : electronBinary;
const cmdArgs = useXvfb
    ? ['-a', '-s', `-screen 0 ${screenW}x${screenH}x24`, electronBinary, ...electronFlags]
    : electronFlags;

console.log(`[VR] Launching: ${cmd} ${cmdArgs.slice(0, useXvfb ? 9 : 6).join(' ')} ...`);
const res = spawnSync(cmd, cmdArgs, {
    stdio: 'inherit',
    env: {
        ...process.env,
        ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    },
});

if (res.error) {
    console.error('[VR] Failed to spawn capture process:', res.error.message);
    process.exit(1);
}
process.exit(res.status ?? 1);
