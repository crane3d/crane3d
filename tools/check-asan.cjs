#!/usr/bin/env node
'use strict';

const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT, 'backends', 'smlib');
const NORMAL_BUILD_DIR = path.join(BACKEND_DIR, 'build');
const ASAN_BUILD_DIR = path.join(BACKEND_DIR, 'build-asan');

const args = new Set(process.argv.slice(2));
const fullMode = args.has('--full');
const detectLeaks = args.has('--leaks');

function run(cmd, cmdArgs, options = {}) {
    console.log(`[check:asan] $ ${cmd} ${cmdArgs.join(' ')}`);
    const res = cp.spawnSync(cmd, cmdArgs, {
        cwd: ROOT,
        stdio: 'inherit',
        ...options,
    });
    if (res.error) {
        throw res.error;
    }
    if (res.status !== 0) {
        process.exit(res.status || 1);
    }
}

function findMsvcAsanDllDirs() {
    const dirs = [];
    const vswhere = path.join(
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        'Microsoft Visual Studio',
        'Installer',
        'vswhere.exe'
    );
    if (fs.existsSync(vswhere)) {
        try {
            const vsPath = cp.execFileSync(
                vswhere,
                ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
                { encoding: 'utf8' }
            ).trim();
            if (vsPath) {
                const msvcRoot = path.join(vsPath, 'VC', 'Tools', 'MSVC');
                if (fs.existsSync(msvcRoot)) {
                    const versions = fs.readdirSync(msvcRoot).sort().reverse();
                    for (const ver of versions) {
                        const binDir = path.join(msvcRoot, ver, 'bin', 'Hostx64', 'x64');
                        if (fs.existsSync(binDir)) {
                            dirs.push(binDir);
                            break;
                        }
                    }
                }
            }
        } catch {
            // ignore
        }
    }
    return dirs;
}

function runWindowsAsan() {
    const buildDir = fullMode ? path.join(BACKEND_DIR, 'build-asan-full') : ASAN_BUILD_DIR;
    const jobs = String(Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))));
    run('cmake', [
        '-S', BACKEND_DIR,
        '-B', buildDir,
        '-DBUILD_NAPI_ADDON=OFF',
        '-DBUILD_CPP_TESTS=ON',
        '-DCMAKE_CXX_FLAGS=/fsanitize=address',
    ]);
    run('cmake', [
        '--build', buildDir,
        '--config', 'Release',
        '--target', 'smlib_unit_tests',
        '--parallel', jobs,
    ]);

    const exe = path.join(buildDir, 'Release', 'smlib_unit_tests.exe');
    const env = { ...process.env };
    const extraDirs = findMsvcAsanDllDirs();
    if (extraDirs.length > 0) {
        env.PATH = `${extraDirs.join(path.delimiter)}${path.delimiter}${env.PATH || ''}`;
    }
    env.ASAN_OPTIONS = env.ASAN_OPTIONS || 'detect_leaks=0:halt_on_error=1';
    run(exe, [], { env });
}

function runPosixFullAsan() {
    const buildDir = path.join(BACKEND_DIR, 'build-asan-full');
    const jobs = String(Math.max(1, Math.min(2, Math.floor(os.cpus().length / 2))));
    run('cmake', [
        '-S', BACKEND_DIR,
        '-B', buildDir,
        '-DBUILD_NAPI_ADDON=OFF',
        '-DBUILD_CPP_TESTS=ON',
        '-DCMAKE_BUILD_TYPE=RelWithDebInfo',
        '-DCMAKE_CXX_FLAGS=-fsanitize=address -fno-omit-frame-pointer -O1 -g',
        '-DCMAKE_EXE_LINKER_FLAGS=-fsanitize=address',
    ]);
    run('cmake', [
        '--build', buildDir,
        '--config', 'RelWithDebInfo',
        '--target', 'smlib_unit_tests',
        '--parallel', jobs,
    ]);

    const exe = path.join(buildDir, 'RelWithDebInfo', 'smlib_unit_tests');
    const env = {
        ...process.env,
        ASAN_OPTIONS: `detect_leaks=${detectLeaks ? 1 : 0}:halt_on_error=1`,
    };
    run(exe, [], { env });
}

function runPosixFastAsan() {
    const smApiLib = path.join(NORMAL_BUILD_DIR, 'Release', 'libSM_API.a');
    const kernelLib = path.join(NORMAL_BUILD_DIR, 'Release', 'libsmlib_kernel.a');

    if (!fs.existsSync(smApiLib) || !fs.existsSync(kernelLib)) {
        console.log('[check:asan] Static SMLib kernel libraries not found; building them once...');
        run('cmake', ['-S', BACKEND_DIR, '-B', NORMAL_BUILD_DIR, '-DBUILD_NAPI_ADDON=OFF', '-DBUILD_CPP_TESTS=ON']);
        run('cmake', ['--build', NORMAL_BUILD_DIR, '--config', 'Release', '--target', 'SM_API', '--parallel', '2']);
    }

    fs.mkdirSync(ASAN_BUILD_DIR, { recursive: true });
    const outExe = path.join(ASAN_BUILD_DIR, 'smlib_unit_tests_asan');

    const compiler = process.platform === 'darwin' ? 'clang++' : (process.env.CXX || 'g++');
    const coreSources = [
        'handle_table.cc',
        'error_mapper.cc',
        'topology_id.cc',
        'ops_primitives.cc',
        'ops_curves.cc',
        'ops_solids.cc',
        'ops_io.cc',
        'ops_queries.cc',
        'tessellator.cc',
        'crash_diagnostics.cc',
    ].map((f) => path.join(BACKEND_DIR, 'src', f));

    const unitTestsSrc = path.join(BACKEND_DIR, 'tests', 'unit_tests.cpp');
    const usdBrepRoot = path.join(ROOT, 'external', 'usd-brep');
    const compileArgs = [
        '-std=c++17',
        '-O1',
        '-g',
        '-fno-omit-frame-pointer',
        '-fsanitize=address',
        '-DNOMINMAX',
        '-DNDEBUG',
        '-DSM_API_EXPORTS',
        '-I', path.join(BACKEND_DIR, 'src'),
        '-isystem', path.join(usdBrepRoot, 'source', 'SM_API', 'inc'),
        '-isystem', path.join(usdBrepRoot, 'source', 'SMLib', 'inc'),
        unitTestsSrc,
        ...coreSources,
        smApiLib,
        kernelLib,
        '-o', outExe,
    ];

    if (process.platform === 'linux') {
        compileArgs.push('-rdynamic', '-lpthread');
    }

    const startCompile = Date.now();
    run(compiler, compileArgs);
    console.log(`[check:asan] Compiled ASan test binary in ${((Date.now() - startCompile) / 1000).toFixed(1)}s`);

    const env = {
        ...process.env,
        ASAN_OPTIONS: `detect_leaks=${detectLeaks && process.platform === 'linux' ? 1 : 0}:halt_on_error=1`,
    };
    run(outExe, [], { env });
}

try {
    const t0 = Date.now();
    if (process.platform === 'win32') {
        runWindowsAsan();
    } else if (fullMode) {
        runPosixFullAsan();
    } else {
        runPosixFastAsan();
    }
    console.log(`[check:asan] PASSED in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
} catch (err) {
    console.error(`[check:asan] FAILED: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
}
