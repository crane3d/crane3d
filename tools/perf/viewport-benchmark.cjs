#!/usr/bin/env node
'use strict';

/**
 * Headless Electron + WebGLRenderer GPU memory & frame-rate benchmark runner for Crane3D.
 * Implements L2/L3 verification from docs/todo/threeissues.md.
 *
 * Usage:
 *   node tools/perf/viewport-benchmark.cjs --out .perf-baseline/before.json
 *   node tools/perf/viewport-benchmark.cjs --out .perf-baseline/after.json --tiers small,medium --rounds 200 --frames 120
 */

const path = require('path');
const { spawnSync } = require('child_process');

const isElectronWorker = process.argv.includes('--electron-worker');

if (!isElectronWorker) {
    const electronBinary = require('electron');
    const rawArgs = process.argv.slice(2);
    const electronFlags = [
        '--no-sandbox',
        '--disable-gpu-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--force-device-scale-factor=1',
        __filename,
        '--electron-worker',
        ...rawArgs,
    ];
    const useXvfb = process.platform === 'linux' && !process.env.DISPLAY;
    const cmd = useXvfb ? 'xvfb-run' : electronBinary;
    const cmdArgs = useXvfb
        ? ['-a', '-s', '-screen 0 1280x720x24', electronBinary, ...electronFlags]
        : electronFlags;

    console.log(`[PERF] Launching Electron WebGL benchmark: ${cmd} ...`);
    const res = spawnSync(cmd, cmdArgs, {
        stdio: 'inherit',
        env: {
            ...process.env,
            ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
        },
    });
    if (res.error) {
        console.error('[PERF] Failed to spawn Electron:', res.error.message);
        process.exit(1);
    }
    process.exit(res.status ?? 1);
}

// ============================================================================
// Electron Main Process Worker
// ============================================================================
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const os = require('os');

function parseArgs(argv) {
    const args = {
        out: path.resolve(process.cwd(), '.perf-baseline/report.json'),
        rendererDir: fs.existsSync(path.resolve(__dirname, '../../.webpack/renderer/main_window/index.html')) ? path.resolve(__dirname, '../../.webpack/renderer') : path.resolve(__dirname, `../../.webpack/${process.arch}/renderer`),
        tiers: ['small', 'medium'],
        rounds: 60,
        frames: 60,
        hoverSteps: 120,
    };
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        const next = argv[i + 1];
        if (key === '--out' && next) { args.out = path.resolve(next); i++; }
        else if (key === '--renderer-dir' && next) { args.rendererDir = path.resolve(next); i++; }
        else if (key === '--tiers' && next) { args.tiers = next.split(',').map(s => s.trim().toLowerCase()).filter(Boolean); i++; }
        else if (key === '--rounds' && next) { args.rounds = Math.max(5, Number(next)); i++; }
        else if (key === '--frames' && next) { args.frames = Math.max(10, Number(next)); i++; }
        else if (key === '--hover-steps' && next) { args.hoverSteps = Math.max(10, Number(next)); i++; }
    }
    return args;
}

const opts = parseArgs(process.argv.slice(2));
fs.mkdirSync(path.dirname(opts.out), { recursive: true });

const isolatedTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crane3d-perf-'));
app.setPath('userData', path.join(isolatedTmp, 'userData'));
process.env.CRANE3D_LOG_DIR = path.join(isolatedTmp, 'logs');

ipcMain.on('startup-stage', (event) => { event.returnValue = true; });
ipcMain.on('diag:log', () => {});
ipcMain.on('diag:log-sync', (event) => { event.returnValue = true; });
ipcMain.on('diag:memory', () => {});
ipcMain.handle('diag:export-report', async () => null);
ipcMain.handle('diag:open-logs', async () => '');
ipcMain.handle('reload', async () => {});
ipcMain.on('window-event', (event, eventName) => {
    if (eventName === 'window-is-maximized') event.returnValue = false;
});

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.exr': 'application/octet-stream',
    '.wasm': 'application/wasm',
    '.json': 'application/json',
};

function startStaticServer(rootDir) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
            const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
            const filePath = path.join(rootDir, safePath);
            if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            const ext = path.extname(filePath).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
            fs.createReadStream(filePath).pipe(res);
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            resolve({ server, port: server.address().port });
        });
    });
}

async function runBenchmark() {
    if (!fs.existsSync(path.join(opts.rendererDir, 'main_window/index.html'))) {
        throw new Error(`Renderer build not found at ${opts.rendererDir}. Run 'yarn package' first.`);
    }
    const { server, port } = await startStaticServer(opts.rendererDir);
    const win = new BrowserWindow({
        width: 1280,
        height: 720,
        show: false,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            backgroundThrottling: false,
        },
    });

    try {
        await win.loadURL(`http://127.0.0.1:${port}/main_window/index.html`);

        // Wait for window.editor and first viewport
        await win.webContents.executeJavaScript(`
            new Promise((resolve, reject) => {
                const start = Date.now();
                function poll() {
                    if (window.editor && window.editor.viewports && window.editor.viewports.size > 0) {
                        resolve(true);
                    } else if (Date.now() - start > 30000) {
                        reject(new Error('Timed out waiting for window.editor'));
                    } else {
                        setTimeout(poll, 100);
                    }
                }
                poll();
            });
        `);

        const report = await win.webContents.executeJavaScript(`
            (async () => {
                const editor = window.editor;
                const vp = [...editor.viewports][0];
                const renderer = vp.renderer;
                const THREE = window.THREE || vp.camera.position.constructor;
                const cfg = ${JSON.stringify({ tiers: opts.tiers, rounds: opts.rounds, frames: opts.frames, hoverSteps: opts.hoverSteps })};

                function percentile(arr, p) {
                    if (!arr.length) return 0;
                    const sorted = [...arr].sort((a, b) => a - b);
                    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
                    return Number(sorted[idx].toFixed(3));
                }

                function stats(samples) {
                    const avg = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
                    const dropped = samples.filter(ms => ms > 20).length;
                    return {
                        count: samples.length,
                        avgMs: Number(avg.toFixed(3)),
                        p50Ms: percentile(samples, 50),
                        p95Ms: percentile(samples, 95),
                        p99Ms: percentile(samples, 99),
                        avgFps: avg > 0 ? Number((1000 / avg).toFixed(1)) : 0,
                        dropRatePct: samples.length ? Number(((dropped / samples.length) * 100).toFixed(2)) : 0,
                    };
                }

                function memSnapshot() {
                    const info = renderer.info;
                    const mem = process.memoryUsage ? process.memoryUsage() : { rss: 0, heapUsed: 0 };
                    let activeBrepCount = -1;
                    try {
                        const smlib = require(require('path').resolve(process.cwd(), 'build/Release/smlib.node'));
                        if (smlib && typeof smlib.getHandleStats === 'function') {
                            activeBrepCount = smlib.getHandleStats().activeBrepCount;
                        }
                    } catch (_) {}
                    return {
                        geometries: info.memory.geometries,
                        textures: info.memory.textures,
                        calls: info.render.calls,
                        triangles: info.render.triangles,
                        lines: info.render.lines,
                        rssMB: Number((mem.rss / (1024 * 1024)).toFixed(2)),
                        heapMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
                        activeBrepCount,
                    };
                }

                function renderFrames(n = 3) {
                    return new Promise((resolve) => {
                        const deltas = [];
                        let last = performance.now();
                        let remaining = n;
                        function tick() {
                            const now = performance.now();
                            deltas.push(now - last);
                            last = now;
                            vp.needsRender = true;
                            if (--remaining <= 0) resolve(deltas.slice(1));
                            else requestAnimationFrame(tick);
                        }
                        vp.needsRender = true;
                        requestAnimationFrame(tick);
                    });
                }

                async function createBoxSolid(x, y, z, size = 1) {
                    const kernel = editor._db.kernelMeshCreator ? null : null;
                    const k = editor.originator.db.items !== undefined ? null : null;
                    // Use the bundled kernel via editor._db.addItem with a Box from SMLib
                    const { getKernel } = editor.__testHelpers || {};
                    const solidRes = window.__craneKernel
                        ? window.__craneKernel.primitives.createBox({ center: [x, y, z], size: [size, size, size] })
                        : null;
                    return solidRes;
                }

                // Clear initial scene to establish clean empty baseline
                editor.history.clear();
                editor.originator.clear();
                await renderFrames(5);
                const emptyBaseline = memSnapshot();

                // Helper: synthesize a 16x16 PNG Buffer for ImageEmpty tests
                const c = document.createElement('canvas');
                c.width = 16; c.height = 16;
                const ctx = c.getContext('2d');
                ctx.fillStyle = '#4caf50';
                ctx.fillRect(0, 0, 16, 16);
                const pngBase64 = c.toDataURL('image/png').split(',')[1];
                const pngBuf = Buffer.from(pngBase64, 'base64');

                // Helper: add a box via editor command or geometry db
                // Look up existing solid or create via Box command / ThreePointBoxFactory is not globally exported,
                // so we use the default scene's Box creation via editor.db.addItem using SMLib directly if available,
                // OR load the sample crane model / duplicate solids.
                const results = {
                    timestamp: new Date().toISOString(),
                    emptyBaseline,
                    tiers: {},
                    stress200: null,
                };

                // Load sample model once to get real SMLib solid(s) we can duplicate across tiers
                const samplePath = require('path').resolve(process.cwd(), 'resource/flying-red-crowned-crane.crane');
                let hasSample = require('fs').existsSync(samplePath);
                if (hasSample) {
                    await editor.openFile(samplePath);
                    await renderFrames(5);
                }

                const initialSolids = editor._db.findAll().filter(item => item.view && item.view.edges && item.view.faces).map(i => i.view);
                const tierCounts = { small: 4, medium: 25, large: 80 };

                for (const tier of cfg.tiers) {
                    editor.history.clear();
                    editor.originator.clear();
                    await renderFrames(4);

                    if (hasSample) {
                        await editor.openFile(samplePath);
                        await renderFrames(4);
                    }

                    const baseSolids = editor._db.findAll().filter(i => i.view && i.view.edges && i.view.faces).map(i => i.view);
                    const targetCount = tierCounts[tier] || 4;
                    if (baseSolids.length > 0) {
                        const seed = baseSolids[0];
                        while (editor._db.items.length < targetCount) {
                            try {
                                await editor._db.duplicate(seed);
                            } catch (_) {
                                break;
                            }
                        }
                    }
                    await renderFrames(6);
                    const tierStart = memSnapshot();

                    // Scenario 1: High-frequency edge hover sweep
                    const allEdges = [];
                    for (const item of editor._db.items) {
                        if (item.view && item.view.edges) {
                            for (const e of item.view.edges) allEdges.push(e);
                        }
                    }
                    const hoverLatencies = [];
                    const beforeHover = memSnapshot();
                    const steps = Math.min(cfg.hoverSteps, Math.max(allEdges.length, 1));
                    for (let i = 0; i < cfg.hoverSteps; i++) {
                        const t0 = performance.now();
                        editor.selection.hovered.removeAll();
                        if (allEdges.length > 0) {
                            editor.selection.hovered.addEdge(allEdges[i % allEdges.length]);
                        }
                        editor.highlighter.highlight();
                        hoverLatencies.push(performance.now() - t0);
                        if (i % 4 === 0) await renderFrames(2);
                    }
                    editor.selection.hovered.removeAll();
                    editor.highlighter.highlight();
                    await renderFrames(4);
                    const afterColdHover = memSnapshot();
                    // Steady-state second pass over the same edges (must allocate 0 new geometries)
                    for (let i = 0; i < cfg.hoverSteps; i++) {
                        const t0 = performance.now();
                        editor.selection.hovered.removeAll();
                        if (allEdges.length > 0) {
                            editor.selection.hovered.addEdge(allEdges[i % allEdges.length]);
                        }
                        editor.highlighter.highlight();
                        hoverLatencies.push(performance.now() - t0);
                        if (i % 4 === 0) await renderFrames(2);
                    }
                    editor.selection.hovered.removeAll();
                    editor.highlighter.highlight();
                    await renderFrames(4);
                    const afterHover = memSnapshot();

                    // Scenario 4: Orbit + X-Ray frames
                    const beforeOrbit = memSnapshot();
                    const orbitDeltas = [];
                    let lastT = performance.now();
                    for (let f = 0; f < cfg.frames; f++) {
                        const angle = (f / cfg.frames) * Math.PI * 2;
                        const r = 12;
                        vp.camera.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 6);
                        vp.camera.lookAt(0, 0, 0);
                        vp.camera.updateMatrixWorld();
                        if (f === Math.floor(cfg.frames / 2)) vp.isXRay = true;
                        vp.needsRender = true;
                        await new Promise(res => requestAnimationFrame(res));
                        const now = performance.now();
                        orbitDeltas.push(now - lastT);
                        lastT = now;
                    }
                    vp.isXRay = false;
                    await renderFrames(3);
                    const afterOrbit = memSnapshot();

                    results.tiers[tier] = {
                        solids: editor._db.items.length,
                        edges: allEdges.length,
                        start: tierStart,
                        scenario1_hover: {
                            steps: cfg.hoverSteps,
                            geometriesBefore: beforeHover.geometries,
                            geometriesAfterCold: afterColdHover.geometries,
                            geometriesAfter: afterHover.geometries,
                            coldGeometriesDelta: afterColdHover.geometries - beforeHover.geometries,
                            steadyGeometriesDelta: afterHover.geometries - afterColdHover.geometries,
                            geometriesDelta: afterHover.geometries - beforeHover.geometries,
                            hoverLatency: stats(hoverLatencies),
                        },
                        scenario4_orbit: {
                            frames: cfg.frames,
                            geometriesDelta: afterOrbit.geometries - beforeOrbit.geometries,
                            texturesDelta: afterOrbit.textures - beforeOrbit.textures,
                            frameStats: stats(orbitDeltas),
                            drawCalls: afterOrbit.calls,
                        },
                    };
                }

                // Scenario 5: N-round modeling + image + undo/redo + overwrite redo + clear stress test
                editor.history.clear();
                editor.originator.clear();
                await renderFrames(5);
                const beforeStress = memSnapshot();

                if (hasSample) {
                    await editor.openFile(samplePath);
                    await renderFrames(3);
                }
                const seedSolid = editor._db.items.map(i => i.view).find(v => v && v.edges && v.faces);

                await editor.images.add('bench-ref.png', pngBuf);

                for (let r = 0; r < cfg.rounds; r++) {
                    const m0 = editor.history.current;
                    let dupSolid = null;
                    if (seedSolid) {
                        dupSolid = await editor._db.duplicate(seedSolid);
                        // Access outline to exercise ISSUE-3
                        void dupSolid.outline;
                    }
                    const img1 = editor.empties.addImage('bench-ref.png');
                    const img2 = editor.empties.duplicate(img1);
                    editor.history.add('RoundAdd_' + r, m0);

                    // Hover an edge on dupSolid
                    if (dupSolid && dupSolid.edges) {
                        const firstEdge = dupSolid.edges.get(0);
                        if (firstEdge) {
                            editor.selection.hovered.removeAll();
                            editor.selection.hovered.addEdge(firstEdge);
                            editor.highlighter.highlight();
                        }
                    }

                    // Remove & undo & overwrite redo stack
                    const m1 = editor.history.current;
                    if (dupSolid) await editor._db.removeItem(dupSolid);
                    editor.empties.delete(img1);
                    editor.empties.delete(img2);
                    editor.history.add('RoundRemove_' + r, m1);

                    editor.history.undo();
                    editor.history.redo();
                    editor.history.undo();
                    // Overwrite redo stack by committing a new empty removal
                    const mBranch = editor.history.current;
                    if (dupSolid && editor._db.items.some(i => i.view === dupSolid)) {
                        await editor._db.removeItem(dupSolid);
                    }
                    editor.empties.delete(img1);
                    editor.empties.delete(img2);
                    editor.history.add('RoundOverwrite_' + r, mBranch);

                    if (r % 10 === 0) await renderFrames(2);
                }

                editor.selection.hovered.removeAll();
                editor.selection.selected.removeAll();
                editor.highlighter.highlight();
                editor.history.clear();
                editor.originator.clear();
                await renderFrames(6);
                const afterStress = memSnapshot();

                results.stress200 = {
                    rounds: cfg.rounds,
                    before: beforeStress,
                    after: afterStress,
                    geometriesDelta: afterStress.geometries - beforeStress.geometries,
                    texturesDelta: afterStress.textures - beforeStress.textures,
                    rssDeltaMB: Number((afterStress.rssMB - beforeStress.rssMB).toFixed(2)),
                };

                return results;
            })();
        `);

        fs.writeFileSync(opts.out, JSON.stringify(report, null, 2));
        console.log(`[PERF] Saved report to ${opts.out}`);
        console.log(JSON.stringify(report, null, 2));
    } finally {
        win.destroy();
        server.close();
        fs.rmSync(isolatedTmp, { recursive: true, force: true });
    }
}

app.whenReady()
    .then(runBenchmark)
    .then(() => app.exit(0))
    .catch((err) => {
        console.error('[PERF] Benchmark failed:', err);
        app.exit(1);
    });
