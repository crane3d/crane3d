#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ADDON_PATH = path.join(ROOT, 'build', 'Release', 'smlib.node');

function parseNumArg(flag, fallback) {
    const idx = process.argv.indexOf(flag);
    if (idx !== -1 && process.argv[idx + 1]) {
        const parsed = Number(process.argv[idx + 1]);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return fallback;
}

const TOTAL_ROUNDS = parseNumArg('--rounds', 200);
const WARMUP_ROUND = Math.min(50, Math.floor(TOTAL_ROUNDS / 4));
const MAX_RSS_GROWTH_MB = parseNumArg('--max-rss-mb', 25);
const MAX_AB_GROWTH_MB = parseNumArg('--max-ab-mb', 25);

function toMB(bytes) {
    return bytes / (1024 * 1024);
}

function assertOk(res, label) {
    if (!res || !res.ok) {
        const msg = res && res.error ? `${res.error.code}: ${res.error.message}` : 'unknown error';
        throw new Error(`${label} failed (${msg})`);
    }
    return res.value;
}

function sampleMem(addon) {
    if (typeof global.gc === 'function') {
        global.gc();
    }
    const proc = process.memoryUsage();
    const nativeMemRes = typeof addon.getProcessMemoryStats === 'function' ? addon.getProcessMemoryStats() : null;
    const nativeRssBytes = nativeMemRes && nativeMemRes.ok ? nativeMemRes.value.rssBytes : proc.rss;
    return {
        rssMB: toMB(Math.max(proc.rss, nativeRssBytes)),
        heapUsedMB: toMB(proc.heapUsed),
        arrayBuffersMB: toMB(proc.arrayBuffers || 0),
    };
}

function runOneRound(addon, roundIdx) {
    const toDispose = [];
    const track = (h) => {
        if (h) toDispose.push(h);
        return h;
    };

    try {
        // 1. Primitives: box + sphere
        const box = track(assertOk(addon.createBox({ center: [0, 0, 0], size: [2, 2, 2] }), 'createBox'));
        const sphere = track(assertOk(addon.createSphere({ center: [0.8, 0, 0], radius: 0.9 }), 'createSphere'));

        // 2. Boolean union + subtract + intersect
        const unionRes = assertOk(addon.booleanUnion({ target: box, tools: [sphere] }), 'booleanUnion');
        const unionSolid = track(unionRes.handle);

        const box2 = track(assertOk(addon.createBox({ center: [0.5, 0.5, 0], size: [1.5, 1.5, 1.5] }), 'createBox2'));
        const subRes = assertOk(addon.booleanSubtract({ target: box, tools: [box2] }), 'booleanSubtract');
        track(subRes.handle);

        const interRes = assertOk(addon.booleanIntersect({ target: box, tools: [box2] }), 'booleanIntersect');
        track(interRes.handle);

        // 3. Circle + planar region + extrude + revolve
        const circle = track(assertOk(
            addon.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 1.0 }),
            'createCircle'
        ));
        const regionRes = assertOk(
            addon.createPlanarRegion({ planeOrigin: [0, 0, 0], planeNormal: [0, 0, 1], outerLoopCurves: [circle] }),
            'createPlanarRegion'
        );
        const region = track(regionRes.handle);

        const extrudeRes = assertOk(
            addon.extrude({ profileHandle: region, direction: [0, 0, 1], distance: 3.0, capEnds: true }),
            'extrude'
        );
        const extruded = track(extrudeRes.handle);

        const rect = track(assertOk(
            addon.createRectangle({ center: [3, 0, 0], normal: [0, 1, 0], xAxis: [1, 0, 0], width: 1, height: 1 }),
            'createRectangle'
        ));
        const revRes = assertOk(
            addon.revolve({ profileHandle: rect, axisOrigin: [0, 0, 0], axisDir: [0, 0, 1], angleRad: Math.PI, capEnds: true }),
            'revolve'
        );
        track(revRes.handle);

        // 4. Tessellation across all quality levels
        for (const quality of ['preview', 'standard', 'fine']) {
            const mesh = assertOk(addon.tessellate(extruded, { quality }), `tessellate:${quality}`);
            if (!mesh.faces || mesh.faces.length === 0) {
                throw new Error(`tessellate:${quality} produced zero faces`);
            }
        }
        assertOk(addon.tessellate(unionSolid, { quality: 'standard' }), 'tessellate:union');

        // 5. SMB serialize + deserialize roundtrip
        const smbBytes = assertOk(addon.serializeToSmb(extruded), 'serializeToSmb');
        const restored = track(assertOk(addon.deserializeFromSmb(smbBytes), 'deserializeFromSmb'));
        assertOk(addon.tessellate(restored, { quality: 'preview' }), 'tessellate:restored');

        // 6. Optional fillet on box every 10 rounds
        if (roundIdx % 10 === 0) {
            const boxMesh = assertOk(addon.tessellate(box, { quality: 'preview' }), 'tessellate:box');
            if (boxMesh.edges && boxMesh.edges.length > 0) {
                const filletRes = addon.filletEdges({
                    brepHandle: box,
                    edgeIds: [boxMesh.edges[0].edgeId],
                    radius: 0.15,
                });
                if (filletRes && filletRes.ok && filletRes.value && filletRes.value.handle) {
                    track(filletRes.value.handle);
                }
            }
        }
    } finally {
        for (const h of toDispose) {
            addon.disposeHandle(h);
        }
    }
}

function main() {
    if (!fs.existsSync(ADDON_PATH)) {
        console.error(`[check:leaks] Native addon not found at ${ADDON_PATH}. Run 'yarn ensure:smlib' first.`);
        process.exit(1);
    }

    const addon = require(ADDON_PATH);
    assertOk(addon.initContext(), 'initContext');
    addon.disposeAll();

    const t0 = Date.now();
    const samples = [];
    let warmupSample = null;

    console.log(`[check:leaks] Running ${TOTAL_ROUNDS} modeling + tessellation + SMB rounds (warmup=${WARMUP_ROUND})...`);

    for (let i = 1; i <= TOTAL_ROUNDS; i++) {
        runOneRound(addon, i);

        if (i === WARMUP_ROUND) {
            warmupSample = sampleMem(addon);
            samples.push({ round: i, ...warmupSample });
            console.log(
                `[check:leaks] Round ${String(i).padStart(3)} (baseline): RSS=${warmupSample.rssMB.toFixed(1)} MB, Heap=${warmupSample.heapUsedMB.toFixed(1)} MB, ArrayBuffers=${warmupSample.arrayBuffersMB.toFixed(1)} MB`
            );
        } else if (i % 50 === 0 || i === TOTAL_ROUNDS) {
            const s = sampleMem(addon);
            samples.push({ round: i, ...s });
            console.log(
                `[check:leaks] Round ${String(i).padStart(3)}           : RSS=${s.rssMB.toFixed(1)} MB, Heap=${s.heapUsedMB.toFixed(1)} MB, ArrayBuffers=${s.arrayBuffersMB.toFixed(1)} MB`
            );
        }
    }

    const stats = assertOk(addon.getHandleStats(), 'getHandleStats');
    const finalSample = samples[samples.length - 1];
    const baseline = warmupSample || samples[0];
    const rssDelta = finalSample.rssMB - baseline.rssMB;
    const abDelta = finalSample.arrayBuffersMB - baseline.arrayBuffersMB;
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);

    console.log(
        `[check:leaks] HandleStats: activeBrep=${stats.activeBrepCount}, activeCurve=${stats.activeCurveCount}, activeSurface=${stats.activeSurfaceCount}, allocated=${stats.totalAllocated}, disposed=${stats.totalDisposed}`
    );
    console.log(
        `[check:leaks] Memory delta (round ${WARMUP_ROUND} -> ${TOTAL_ROUNDS}): RSS=${rssDelta >= 0 ? '+' : ''}${rssDelta.toFixed(1)} MB (limit ${MAX_RSS_GROWTH_MB} MB), ArrayBuffers=${abDelta >= 0 ? '+' : ''}${abDelta.toFixed(1)} MB (limit ${MAX_AB_GROWTH_MB} MB)`
    );

    const failures = [];
    if (stats.activeBrepCount !== 0 || stats.activeCurveCount !== 0 || stats.activeSurfaceCount !== 0) {
        failures.push(
            `Active native handles leaked: brep=${stats.activeBrepCount}, curve=${stats.activeCurveCount}, surface=${stats.activeSurfaceCount}`
        );
    }
    if (rssDelta > MAX_RSS_GROWTH_MB) {
        failures.push(`RSS grew by ${rssDelta.toFixed(1)} MB (exceeds ${MAX_RSS_GROWTH_MB} MB threshold)`);
    }
    if (abDelta > MAX_AB_GROWTH_MB) {
        failures.push(`ArrayBuffers grew by ${abDelta.toFixed(1)} MB (exceeds ${MAX_AB_GROWTH_MB} MB threshold)`);
    }

    if (failures.length > 0) {
        console.error('[check:leaks] FAILED:');
        for (const f of failures) console.error(`  - ${f}`);
        process.exit(1);
    }

    console.log(`[check:leaks] PASSED in ${elapsedSec}s`);
}

main();
