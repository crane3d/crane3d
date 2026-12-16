#!/usr/bin/env node
'use strict';

const cp = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const nodeBin = process.execPath;

const STEPS = [
    {
        name: 'TypeScript typecheck',
        cmd: nodeBin,
        args: [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit'],
    },
    {
        name: 'Ensure native smlib.node',
        cmd: nodeBin,
        args: [path.join(ROOT, 'tools', 'ensure-smlib.cjs')],
    },
    {
        name: 'Native handle & memory leak stress',
        cmd: nodeBin,
        args: ['--expose-gc', path.join(ROOT, 'tools', 'check-leaks.cjs')],
    },
    {
        name: 'C++ AddressSanitizer unit tests',
        cmd: nodeBin,
        args: [path.join(ROOT, 'tools', 'check-asan.cjs')],
    },
    {
        name: 'Core fast Jest test suite',
        cmd: nodeBin,
        args: [
            path.join(ROOT, 'node_modules', 'jest', 'bin', 'jest.js'),
            '--config',
            path.join(ROOT, 'jest.ci.config.ts'),
            '--maxWorkers=2',
            'UiComponents',
            'NewDocument',
            'KernelErrorResilience',
            'tessellation-strategy',
            'NativeSmlibOps',
            'SessionDiagnostics',
        ],
    },
];

const results = [];
let overallOk = true;
const totalStart = Date.now();

for (const step of STEPS) {
    console.log(`\n========== [check:local] ${step.name} ==========`);
    const t0 = Date.now();
    const res = cp.spawnSync(step.cmd, step.args, {
        cwd: ROOT,
        stdio: 'inherit',
    });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    const ok = res.status === 0;
    if (!ok) overallOk = false;
    results.push({ name: step.name, ok, sec });
    if (!ok) {
        console.error(`[check:local] Step failed: ${step.name} (exit=${res.status})`);
    }
}

console.log('\n================ CHECK:LOCAL SUMMARY ================');
for (const r of results) {
    const badge = r.ok ? 'PASS' : 'FAIL';
    console.log(`  [${badge}] ${r.name.padEnd(38)} (${r.sec}s)`);
}
console.log(`  Total: ${((Date.now() - totalStart) / 1000).toFixed(1)}s`);
console.log('=====================================================');

process.exit(overallOk ? 0 : 1);
