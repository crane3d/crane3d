#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SOURCE_EXTENSIONS = new Set(['.c', '.cc', '.cpp', '.cxx', '.h', '.hpp', '.hh']);

function getLatestMtimeMs(targetPath) {
    if (!fs.existsSync(targetPath)) {
        return 0;
    }
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) {
        return stat.mtimeMs;
    }
    if (!stat.isDirectory()) {
        return 0;
    }

    let latest = 0;
    const stack = [targetPath];
    while (stack.length > 0) {
        const currentDir = stack.pop();
        let entries;
        try {
            entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            const fullPath = path.join(currentDir, entry.name);
            if (entry.isDirectory()) {
                stack.push(fullPath);
            } else if (entry.isFile()) {
                const ext = path.extname(entry.name).toLowerCase();
                if (entry.name === 'CMakeLists.txt' || SOURCE_EXTENSIONS.has(ext)) {
                    try {
                        const mtimeMs = fs.statSync(fullPath).mtimeMs;
                        if (mtimeMs > latest) {
                            latest = mtimeMs;
                        }
                    } catch {
                        // ignore transient files
                    }
                }
            }
        }
    }
    return latest;
}

function getBuildDecision(rootDir, forceRebuild) {
    const addonPath = path.join(rootDir, 'build', 'Release', 'smlib.node');
    if (forceRebuild) {
        return { shouldBuild: true, reason: 'forced' };
    }
    if (!fs.existsSync(addonPath)) {
        return { shouldBuild: true, reason: 'missing' };
    }

    const addonMtimeMs = fs.statSync(addonPath).mtimeMs;
    const watchedPaths = [
        path.join(rootDir, 'backends', 'smlib', 'CMakeLists.txt'),
        path.join(rootDir, 'backends', 'smlib', 'src'),
        path.join(rootDir, 'external', 'usd-brep', 'source'),
    ];
    let latestSourceMtimeMs = 0;
    for (const p of watchedPaths) {
        const mtime = getLatestMtimeMs(p);
        if (mtime > latestSourceMtimeMs) {
            latestSourceMtimeMs = mtime;
        }
    }

    if (latestSourceMtimeMs > addonMtimeMs) {
        return { shouldBuild: true, reason: 'stale' };
    }
    return { shouldBuild: false, reason: 'up-to-date' };
}

function main() {
    const rootDir = path.resolve(__dirname, '..');
    const addonPath = path.join(rootDir, 'build', 'Release', 'smlib.node');
    const submoduleDir = path.join(rootDir, 'external', 'usd-brep');
    const forceRebuild = process.argv.includes('--force');

    const decision = getBuildDecision(rootDir, forceRebuild);
    if (!decision.shouldBuild) {
        console.log('[smlib] build/Release/smlib.node is up to date.');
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

    if (decision.reason === 'forced') {
        console.log('[smlib] Force rebuilding native addon (build/Release/smlib.node)...');
    } else if (decision.reason === 'stale') {
        console.log('[smlib] Detected newer C++ sources than build/Release/smlib.node. Rebuilding...');
    } else {
        console.log('[smlib] build/Release/smlib.node not found. Building native addon...');
    }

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
}

if (require.main === module) {
    main();
}

module.exports = {
    getLatestMtimeMs,
    getBuildDecision,
};
