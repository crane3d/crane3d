#!/usr/bin/env node
'use strict';

/**
 * Electron main-process runner for deterministic headless visual regression
 * screenshots and orbit video capture.
 *
 * Launched via `tools/visual-regression/capture.cjs` (which wraps `xvfb-run`
 * and passes SwiftShader WebGL flags).
 */

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

function parseArgs(argv) {
    const args = {
        out: path.resolve(process.cwd(), '.visual-regression/run'),
        dpr: 1,
        width: 1280,
        height: 720,
        scenes: 'all',
        video: false,
        videoFrames: 150,
        videoFps: 15,
        rendererDir: path.resolve(__dirname, '../../.webpack/renderer'),
        sampleModel: path.resolve(__dirname, '../../resource/flying-red-crowned-crane.crane'),
    };
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        const next = argv[i + 1];
        if (key === '--out' && next) { args.out = path.resolve(next); i++; }
        else if (key === '--dpr' && next) { args.dpr = Number(next); i++; }
        else if (key === '--width' && next) { args.width = Number(next); i++; }
        else if (key === '--height' && next) { args.height = Number(next); i++; }
        else if (key === '--scenes' && next) { args.scenes = next; i++; }
        else if (key === '--video') { args.video = true; }
        else if (key === '--no-video') { args.video = false; }
        else if (key === '--video-frames' && next) { args.videoFrames = Number(next); i++; }
        else if (key === '--video-fps' && next) { args.videoFps = Number(next); i++; }
        else if (key === '--renderer-dir' && next) { args.rendererDir = path.resolve(next); i++; }
        else if (key === '--sample-model' && next) { args.sampleModel = path.resolve(next); i++; }
    }
    return args;
}

const opts = parseArgs(process.argv.slice(2));
const selectedScenes = opts.scenes === 'all'
    ? new Set(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'])
    : new Set(opts.scenes.split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

fs.mkdirSync(opts.out, { recursive: true });

// Isolate userData / logs so visual regression never pollutes user profile or backup
const isolatedTmp = path.join(opts.out, '.electron-profile');
fs.mkdirSync(isolatedTmp, { recursive: true });
app.setPath('userData', isolatedTmp);
process.env.CRANE3D_LOG_DIR = path.join(isolatedTmp, 'logs');

// Stub IPC handlers expected by src/renderer.ts and TitleBar
ipcMain.on('startup-stage', (event, stage) => {
    event.returnValue = true;
    if (process.env.VR_VERBOSE) console.log(`[VR][Startup] ${stage}`);
});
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
    '.jpeg': 'image/jpeg',
    '.exr': 'application/octet-stream',
    '.wasm': 'application/wasm',
    '.json': 'application/json',
    '.map': 'application/json',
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
            const addr = server.address();
            resolve({ server, port: addr.port });
        });
    });
}

function buildColorBarPngBase64() {
    return `(() => {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 128;
        const ctx = c.getContext('2d');
        const stripes = ['#e53935', '#43a047', '#1e88e5', '#fdd835', '#8e24aa', '#00acc1', '#ffffff', '#212121'];
        const w = c.width / stripes.length;
        stripes.forEach((col, idx) => {
            ctx.fillStyle = col;
            ctx.fillRect(idx * w, 0, w, 96);
        });
        const grad = ctx.createLinearGradient(0, 96, c.width, 96);
        grad.addColorStop(0, '#000000');
        grad.addColorStop(0.5, '#808080');
        grad.addColorStop(1, '#ffffff');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 96, c.width, 32);
        const dataUrl = c.toDataURL('image/png');
        return dataUrl.split(',')[1];
    })()`;
}

async function waitFrames(win, count = 4) {
    await win.webContents.executeJavaScript(`
        new Promise((resolve) => {
            const vps = [...window.editor.viewports];
            for (const vp of vps) {
                if (vp.setNeedsRender) vp.setNeedsRender();
                else vp.needsRender = true;
            }
            let n = ${count};
            function tick() {
                for (const vp of vps) vp.needsRender = true;
                if (--n <= 0) resolve(true);
                else requestAnimationFrame(tick);
            }
            requestAnimationFrame(tick);
        });
    `);
}

async function setCamera(win, pos, target, optsCam = {}) {
    await win.webContents.executeJavaScript(`
        (async () => {
            const vp = [...window.editor.viewports][0];
            if (${optsCam.ortho === true}) {
                if (vp.camera.isPerspectiveCamera) vp.togglePerspective();
            } else if (${optsCam.ortho === false}) {
                if (vp.camera.isOrthographicCamera) vp.togglePerspective();
            }
            vp.camera.position.set(${pos[0]}, ${pos[1]}, ${pos[2]});
            vp.camera.up.set(0, 0, 1);
            vp.navigationControls.target.set(${target[0]}, ${target[1]}, ${target[2]});
            vp.camera.lookAt(${target[0]}, ${target[1]}, ${target[2]});
            vp.camera.updateMatrixWorld();
            vp.navigationControls.update();
            vp.needsRender = true;
        })();
    `);
    await waitFrames(win, 4);
}

async function captureScenePng(win, name) {
    await waitFrames(win, 4);
    const img = await win.webContents.capturePage();
    const png = img.toPNG();
    const outPath = path.join(opts.out, `${name}.png`);
    fs.writeFileSync(outPath, png);
    const size = img.getSize();
    return { name, file: `${name}.png`, width: size.width, height: size.height, bytes: png.length };
}

async function recordOrbitVideo(win, outPath, frames, fps) {
    return new Promise((resolve, reject) => {
        const ff = spawn('ffmpeg', [
            '-y',
            '-loglevel', 'error',
            '-f', 'image2pipe',
            '-vcodec', 'png',
            '-framerate', String(fps),
            '-i', '-',
            '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
            '-c:v', 'libx264',
            '-preset', 'medium',
            '-crf', '18',
            '-pix_fmt', 'yuv420p',
            '-movflags', '+faststart',
            outPath,
        ], { stdio: ['pipe', 'ignore', 'pipe'] });

        let stderr = '';
        ff.stderr.on('data', d => { stderr += d.toString(); });
        ff.on('error', reject);
        ff.stdin.on('error', () => {});

        const donePromise = new Promise((res, rej) => {
            ff.on('close', code => {
                if (code === 0) res();
                else rej(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
            });
        });

        (async () => {
            const startTs = Date.now();
            const radius = 7.5;
            const zHeight = 4.2;
            const half = Math.floor(frames / 2);
            for (let i = 0; i < frames; i++) {
                if (i === 0) {
                    await win.webContents.executeJavaScript(`
                        (() => {
                            const vp = [...window.editor.viewports][0];
                            vp.isXRay = false;
                            vp.isRenderMode = false;
                        })();
                    `);
                } else if (i === half) {
                    await win.webContents.executeJavaScript(`
                        (async () => {
                            const vp = [...window.editor.viewports][0];
                            vp.isRenderMode = true;
                            await new Promise(r => setTimeout(r, 300));
                        })();
                    `);
                }
                const angle = (i / frames) * Math.PI * 2 - Math.PI / 4;
                const x = Math.cos(angle) * radius;
                const y = Math.sin(angle) * radius;
                await win.webContents.executeJavaScript(`
                    (() => {
                        const vp = [...window.editor.viewports][0];
                        vp.camera.position.set(${x.toFixed(6)}, ${y.toFixed(6)}, ${zHeight});
                        vp.camera.up.set(0, 0, 1);
                        vp.navigationControls.target.set(0, 0, 0.5);
                        vp.camera.lookAt(0, 0, 0.5);
                        vp.camera.updateMatrixWorld();
                        vp.navigationControls.update();
                        vp.needsRender = true;
                    })();
                `);
                await waitFrames(win, 2);
                const png = (await win.webContents.capturePage()).toPNG();
                if (ff.exitCode !== null) throw new Error(`ffmpeg exited early (${ff.exitCode}): ${stderr}`);
                if (!ff.stdin.write(png)) {
                    await new Promise(r => ff.stdin.once('drain', r));
                }
            }
            ff.stdin.end();
            await donePromise;
            const elapsedMs = Date.now() - startTs;
            const stat = fs.statSync(outPath);
            resolve({
                file: path.basename(outPath),
                frames,
                fps,
                durationSec: +(frames / fps).toFixed(2),
                bytes: stat.size,
                elapsedMs,
                avgMsPerFrame: +(elapsedMs / frames).toFixed(1),
            });
        })().catch(err => {
            try { ff.kill('SIGKILL'); } catch {}
            reject(err);
        });
    });
}

async function run() {
    let rendererDir = opts.rendererDir;
    let entryHtml = path.join(rendererDir, 'main_window', 'index.html');
    if (!fs.existsSync(entryHtml)) {
        const archFallback = path.join(path.resolve(__dirname, '../..'), '.webpack', process.arch, 'renderer');
        const archEntry = path.join(archFallback, 'main_window', 'index.html');
        if (fs.existsSync(archEntry)) {
            rendererDir = archFallback;
            entryHtml = archEntry;
        }
    }
    if (!fs.existsSync(entryHtml)) {
        throw new Error(`Renderer entry not found: ${entryHtml}. Run yarn package / webpack build first.`);
    }

    const { server, port } = await startStaticServer(rendererDir);

    const consoleLogs = {
        webglErrors: [],
        shaderWarnings: [],
        deprecationWarnings: [],
        errors: [],
    };

    const win = new BrowserWindow({
        width: opts.width,
        height: opts.height,
        useContentSize: true,
        frame: false,
        show: true,
        backgroundColor: '#191919',
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
        },
    });

    win.webContents.on('console-message', (event) => {
        const level = event.level;
        const message = String(event.message || '');
        const entry = { level, message, line: event.lineNumber, sourceId: event.sourceId };
        if (process.env.VR_VERBOSE && (level === 'error' || level === 'warning')) {
            console.log(`[VR][Console:${level}] ${message}`);
        }
        if (/webgl|gl_invalid|framebuffer/i.test(message)) consoleLogs.webglErrors.push(entry);
        else if (/shader|glsl/i.test(message)) consoleLogs.shaderWarnings.push(entry);
        else if (/deprecat/i.test(message)) consoleLogs.deprecationWarnings.push(entry);
        else if (level === 'error') consoleLogs.errors.push(entry);
    });

    win.webContents.on('render-process-gone', (_e, details) => {
        console.error('[VR] Renderer process gone:', details);
        server.close();
        process.exit(2);
    });

    await win.loadURL(`http://127.0.0.1:${port}/main_window/index.html`);

    const envInfo = await win.webContents.executeJavaScript(`
        new Promise((resolve, reject) => {
            const deadline = Date.now() + 30000;
            function check() {
                if (window.editor && window.THREE && [...window.editor.viewports].length > 0) {
                    const vp = [...window.editor.viewports][0];
                    if (vp.renderer && vp.renderer.getContext()) {
                        const gl = vp.renderer.getContext();
                        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
                        resolve({
                            threeRevision: window.THREE.REVISION,
                            dpr: window.devicePixelRatio,
                            viewportWidth: vp.domElement.offsetWidth,
                            viewportHeight: vp.domElement.offsetHeight,
                            glVersion: gl.getParameter(gl.VERSION),
                            glRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                        });
                        return;
                    }
                }
                if (Date.now() > deadline) {
                    reject(new Error('Timed out waiting for Crane3D editor/viewport initialization'));
                    return;
                }
                setTimeout(check, 100);
            }
            check();
        });
    `);

    await win.webContents.executeJavaScript(`
        (async () => {
            const vp = [...window.editor.viewports][0];
            vp.setSize(vp.domElement.offsetWidth, vp.domElement.offsetHeight);
            await new Promise(r => setTimeout(r, 400));
        })();
    `);
    await waitFrames(win, 5);

    const results = [];
    const sampleModelStr = JSON.stringify(opts.sampleModel);

    // S1: Default empty viewport (background, XY FloorHelper, axes, ViewportNavigator)
    if (selectedScenes.has('s1')) {
        await win.webContents.executeJavaScript(`
            (async () => {
                const ed = window.editor;
                ed.clear();
                const vp = [...ed.viewports][0];
                vp.isXRay = false;
                vp.isRenderMode = false;
            })();
        `);
        await setCamera(win, [5, -5, 5], [0, 0, 0], { ortho: false });
        results.push(await captureScenePng(win, 's1_default_empty'));
    }

    // S2: Orthographic top view (OrthoModeGrid)
    if (selectedScenes.has('s2')) {
        await win.webContents.executeJavaScript(`
            (() => {
                const vp = [...window.editor.viewports][0];
                if (vp.camera.isPerspectiveCamera) vp.togglePerspective();
                vp.camera.position.set(0, 0, 10);
                vp.camera.up.set(0, 1, 0);
                vp.navigationControls.target.set(0, 0, 0);
                vp.camera.lookAt(0, 0, 0);
                vp.camera.zoom = 1.2;
                vp.camera.updateProjectionMatrix();
                vp.camera.updateMatrixWorld();
                vp.navigationControls.update();
                vp.needsRender = true;
            })();
        `);
        results.push(await captureScenePng(win, 's2_ortho_grid'));
    }

    // Load sample .crane model for S3–S7
    const needModel = ['s3', 's4', 's5', 's6', 's7'].some(s => selectedScenes.has(s)) || opts.video;
    if (needModel) {
        const modelStats = await win.webContents.executeJavaScript(`
            (async () => {
                const ed = window.editor;
                ed.clear();
                await ed.openFile(${sampleModelStr});
                const vp = [...ed.viewports][0];
                vp.isXRay = false;
                vp.isRenderMode = false;
                await new Promise(r => setTimeout(r, 400));
                const solids = ed.scene.visibleObjects.filter(o => o.constructor && o.constructor.name === 'Solid');
                return {
                    solids: solids.length,
                    visible: ed.scene.visibleObjects.length,
                };
            })();
        `);
        if (process.env.VR_VERBOSE) console.log('[VR] Loaded sample model:', modelStats);
    }

    // S3: MatCap Normal mode solids
    if (selectedScenes.has('s3')) {
        await setCamera(win, [6, -6, 4.5], [0, 0, 0.5], { ortho: false });
        results.push(await captureScenePng(win, 's3_matcap_solids'));
    }

    // S4: Selection & Hover OutlinePass + face/edge highlight
    if (selectedScenes.has('s4')) {
        await win.webContents.executeJavaScript(`
            (() => {
                const ed = window.editor;
                ed.selection.selected.removeAll();
                ed.selection.hovered.removeAll();
                const solids = ed.scene.visibleObjects.filter(o => o.constructor && o.constructor.name === 'Solid');
                if (solids[0]) ed.selection.selected.addSolid(solids[0]);
                if (solids[1]) {
                    ed.selection.hovered.addSolid(solids[1]);
                } else if (solids[0]) {
                    const firstFace = [...solids[0].faces][0];
                    if (firstFace) ed.selection.hovered.addFace(firstFace);
                }
                ed.signals.selectionChanged.dispatch({ selection: ed.selection.selected });
                ed.signals.hoverDelta.dispatch({ added: new Set(ed.selection.hovered.solids), removed: new Set() });
            })();
        `);
        await setCamera(win, [6, -6, 4.5], [0, 0, 0.5], { ortho: false });
        results.push(await captureScenePng(win, 's4_selection_hover_outline'));
    }

    // S5: X-Ray + Phantom preview object
    if (selectedScenes.has('s5')) {
        await win.webContents.executeJavaScript(`
            (() => {
                const ed = window.editor;
                const THREE = window.THREE;
                ed.selection.selected.removeAll();
                ed.selection.hovered.removeAll();
                const vp = [...ed.viewports][0];
                vp.outlinePassHover.selectedObjects = [];
                vp.outlinePassSelection.selectedObjects = [];
                vp.isXRay = true;
                ed.db.phantomObjects.clear();
                const phantomMat = new THREE.MeshBasicMaterial({
                    color: 0xff2222,
                    transparent: true,
                    opacity: 0.35,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                });
                const phantomMesh = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), phantomMat);
                phantomMesh.position.set(0.8, 0, 1.0);
                ed.db.phantomObjects.add(phantomMesh);
                ed.signals.selectionChanged.dispatch({ selection: ed.selection.selected });
            })();
        `);
        await setCamera(win, [6, -6, 4.5], [0, 0, 0.5], { ortho: false });
        results.push(await captureScenePng(win, 's5_xray_phantom'));
    }

    // S6: Rendered PBR mode (EXR IBL + MeshPhysicalMaterial)
    if (selectedScenes.has('s6')) {
        await win.webContents.executeJavaScript(`
            (async () => {
                const ed = window.editor;
                ed.db.phantomObjects.clear();
                const vp = [...ed.viewports][0];
                vp.isXRay = false;
                vp.outlinePassHover.selectedObjects = [];
                vp.outlinePassSelection.selectedObjects = [];
                vp.isRenderMode = true;
                // Wait for EXR environment texture to finish decoding
                const deadline = Date.now() + 8000;
                while (Date.now() < deadline) {
                    const env = vp.scene?.environment;
                    if (env && env.image && env.image.data) break;
                    await new Promise(r => setTimeout(r, 100));
                }
                vp.needsRender = true;
                await new Promise(r => setTimeout(r, 400));
            })();
        `);
        await setCamera(win, [6, -6, 4.5], [0, 0, 0.5], { ortho: false });
        results.push(await captureScenePng(win, 's6_rendered_pbr'));
    }

    // S7: Gizmo interactive state (MoveCommand gizmo axes/planes)
    if (selectedScenes.has('s7')) {
        await win.webContents.executeJavaScript(`
            (async () => {
                const ed = window.editor;
                const vp = [...ed.viewports][0];
                vp.isRenderMode = false;
                ed.selection.selected.removeAll();
                const solids = ed.scene.visibleObjects.filter(o => o.constructor && o.constructor.name === 'Solid');
                if (solids[0]) ed.selection.selected.addSolid(solids[0]);
                const cmd = new window.cmd.MoveCommand(ed);
                ed.enqueue(cmd, true);
                await new Promise(r => setTimeout(r, 350));
            })();
        `);
        await setCamera(win, [6, -6, 4.5], [0, 0, 0.5], { ortho: false });
        results.push(await captureScenePng(win, 's7_gizmo_move'));
        await win.webContents.executeJavaScript(`
            (async () => {
                window.editor.executor?.cancelActiveCommand?.();
                window.editor.selection.selected.removeAll();
                window.editor.selection.hovered.removeAll();
                const vp = [...window.editor.viewports][0];
                vp.outlinePassHover.selectedObjects = [];
                vp.outlinePassSelection.selectedObjects = [];
                window.editor.helpers.scene.clear();
                await new Promise(r => setTimeout(r, 150));
            })();
        `);
    }

    // S8: ImageEmpty (sRGB color bar test pattern) + ViewportNavigator verification
    if (selectedScenes.has('s8')) {
        const colorBarExpr = buildColorBarPngBase64();
        await win.webContents.executeJavaScript(`
            (async () => {
                const ed = window.editor;
                ed.clear();
                const vp = [...ed.viewports][0];
                vp.isXRay = false;
                vp.isRenderMode = false;
                const b64 = ${colorBarExpr};
                const buf = Buffer.from(b64, 'base64');
                const key = '__vr_colorbar__.png';
                await ed.images.add(key, buf);
                ed.empties.addImage(key);
                await new Promise(r => setTimeout(r, 250));
            })();
        `);
        await setCamera(win, [0, -8, 4], [0, 0, 0], { ortho: false });
        results.push(await captureScenePng(win, 's8_image_empty_navigator'));
    }

    // Optional deterministic 10s orbit MP4 video
    let videoResult = null;
    if (opts.video) {
        await win.webContents.executeJavaScript(`
            (async () => {
                const ed = window.editor;
                ed.clear();
                await ed.openFile(${sampleModelStr});
                const vp = [...ed.viewports][0];
                vp.outlinePassHover.selectedObjects = [];
                vp.outlinePassSelection.selectedObjects = [];
                await new Promise(r => setTimeout(r, 400));
            })();
        `);
        videoResult = await recordOrbitVideo(
            win,
            path.join(opts.out, 'orbit_demo.mp4'),
            opts.videoFrames,
            opts.videoFps
        );
    }

    const memoryInfo = await win.webContents.executeJavaScript(`
        (() => {
            const vp = [...window.editor.viewports][0];
            return vp.renderer.info.memory;
        })();
    `);

    const manifest = {
        timestamp: new Date().toISOString(),
        options: {
            width: opts.width,
            height: opts.height,
            dpr: opts.dpr,
            scenes: [...selectedScenes],
            video: opts.video,
        },
        env: envInfo,
        memoryInfo,
        captures: results,
        video: videoResult,
        consoleLogs,
    };

    fs.writeFileSync(path.join(opts.out, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(JSON.stringify(manifest, null, 2));

    win.destroy();
    server.close();
    app.quit();
}

app.whenReady()
    .then(run)
    .catch(err => {
        console.error('[VR] Fatal error:', err);
        process.exit(1);
    });
