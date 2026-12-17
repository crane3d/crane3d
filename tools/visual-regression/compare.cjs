#!/usr/bin/env node
'use strict';

/**
 * Pixel-level visual regression comparator using `canvas` (already in devDependencies).
 *
 * Computes per-image MAE (0-255), RMSE, max channel delta, and percentage of
 * pixels exceeding tolerance (delta > 5), generates amplified diff heatmaps,
 * and evaluates pass/fail against Phase 0 (self-check) or Phase 4 (upgrade) thresholds.
 *
 * Usage:
 *   node tools/visual-regression/compare.cjs \
 *     --baseline .visual-regression/r140-dpr1 \
 *     --candidate .visual-regression/r140-dpr1-check \
 *     --diff-out .visual-regression/r140-self-check-diff \
 *     --mode self-check
 */

const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('canvas');

function parseArgs(argv) {
    const args = {
        baseline: '',
        candidate: '',
        diffOut: '',
        mode: 'upgrade', // 'self-check' | 'upgrade'
        pixelTolerance: 5,
    };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i];
        const v = argv[i + 1];
        if (k === '--baseline' && v) { args.baseline = path.resolve(v); i++; }
        else if (k === '--candidate' && v) { args.candidate = path.resolve(v); i++; }
        else if (k === '--diff-out' && v) { args.diffOut = path.resolve(v); i++; }
        else if (k === '--mode' && v) { args.mode = v; i++; }
        else if (k === '--tolerance' && v) { args.pixelTolerance = Number(v); i++; }
    }
    if (!args.baseline || !args.candidate) {
        console.error('Usage: compare.cjs --baseline <dir> --candidate <dir> [--diff-out <dir>] [--mode self-check|upgrade]');
        process.exit(2);
    }
    return args;
}

function getThresholds(filename, mode) {
    if (mode === 'self-check') {
        return { maxMae: 0.05, maxDiffPct: 0.01, manualReviewOnly: false };
    }
    if (filename.startsWith('s6_')) {
        return { maxMae: Infinity, maxDiffPct: Infinity, manualReviewOnly: true };
    }
    if (filename.startsWith('s3_')) {
        return { maxMae: 5.1, maxDiffPct: 2.0, manualReviewOnly: false };
    }
    return { maxMae: 2.0, maxDiffPct: 0.5, manualReviewOnly: false };
}

async function readRgba(pngPath) {
    const img = await loadImage(pngPath);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, img.width, img.height);
    return { width: img.width, height: img.height, data: imgData.data };
}

async function comparePng(basePath, candPath, diffPath, tolerance) {
    const baseImg = await readRgba(basePath);
    const candImg = await readRgba(candPath);

    const { width: w1, height: h1 } = baseImg;
    const { width: w2, height: h2 } = candImg;

    if (w1 !== w2 || h1 !== h2) {
        return {
            dimensionMismatch: true,
            baseSize: `${w1}x${h1}`,
            candSize: `${w2}x${h2}`,
            mae: 255,
            rmse: 255,
            maxDelta: 255,
            diffPixelPct: 100,
        };
    }

    const totalPixels = w1 * h1;
    const b = baseImg.data;
    const c = candImg.data;
    const diffCanvas = diffPath ? createCanvas(w1, h1) : null;
    const diffCtx = diffCanvas ? diffCanvas.getContext('2d') : null;
    const diffImgData = diffCtx ? diffCtx.createImageData(w1, h1) : null;
    const diffBuf = diffImgData ? diffImgData.data : null;

    let sumAbs = 0;
    let sumSq = 0;
    let maxDelta = 0;
    let diffPixels = 0;

    for (let p = 0; p < totalPixels; p++) {
        const idx = p * 4;
        const dr = Math.abs(b[idx] - c[idx]);
        const dg = Math.abs(b[idx + 1] - c[idx + 1]);
        const db = Math.abs(b[idx + 2] - c[idx + 2]);
        const maxC = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);

        sumAbs += dr + dg + db;
        sumSq += dr * dr + dg * dg + db * db;
        if (maxC > maxDelta) maxDelta = maxC;
        if (maxC > tolerance) diffPixels++;

        if (diffBuf) {
            if (maxC > tolerance) {
                const intensity = Math.min(255, 128 + maxC * 3);
                diffBuf[idx] = intensity;
                diffBuf[idx + 1] = 0;
                diffBuf[idx + 2] = Math.min(255, 80 + maxC * 2);
                diffBuf[idx + 3] = 255;
            } else {
                const gray = Math.round((b[idx] * 0.299 + b[idx + 1] * 0.587 + b[idx + 2] * 0.114) * 0.35);
                diffBuf[idx] = gray;
                diffBuf[idx + 1] = gray;
                diffBuf[idx + 2] = gray;
                diffBuf[idx + 3] = 255;
            }
        }
    }

    if (diffCtx && diffImgData && diffPath) {
        diffCtx.putImageData(diffImgData, 0, 0);
        fs.writeFileSync(diffPath, diffCanvas.toBuffer('image/png'));
    }

    const mae = sumAbs / (totalPixels * 3);
    const rmse = Math.sqrt(sumSq / (totalPixels * 3));
    const diffPixelPct = (diffPixels / totalPixels) * 100;

    return {
        dimensionMismatch: false,
        width: w1,
        height: h1,
        mae: +mae.toFixed(4),
        rmse: +rmse.toFixed(4),
        maxDelta,
        diffPixels,
        totalPixels,
        diffPixelPct: +diffPixelPct.toFixed(4),
    };
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.diffOut) fs.mkdirSync(opts.diffOut, { recursive: true });

    const baseFiles = fs.readdirSync(opts.baseline).filter(f => f.endsWith('.png')).sort();
    if (baseFiles.length === 0) {
        console.error(`No PNG files found in baseline directory: ${opts.baseline}`);
        process.exit(2);
    }

    const report = {
        mode: opts.mode,
        tolerance: opts.pixelTolerance,
        baseline: opts.baseline,
        candidate: opts.candidate,
        passed: true,
        items: [],
    };

    console.log(`\nVisual Regression Comparison (mode=${opts.mode}, tolerance=${opts.pixelTolerance})`);
    console.log('-----------------------------------------------------------------------------------------');
    console.log('Scene                          | Size      | MAE     | MaxΔ | Diff%    | Status');
    console.log('-----------------------------------------------------------------------------------------');

    for (const file of baseFiles) {
        const basePath = path.join(opts.baseline, file);
        const candPath = path.join(opts.candidate, file);
        if (!fs.existsSync(candPath)) {
            report.passed = false;
            report.items.push({ file, missingInCandidate: true, status: 'FAIL (missing)' });
            console.log(`${file.padEnd(30)} | MISSING   | -       | -    | -        | FAIL`);
            continue;
        }

        const diffPath = opts.diffOut ? path.join(opts.diffOut, `diff_${file}`) : null;
        const metrics = await comparePng(basePath, candPath, diffPath, opts.pixelTolerance);
        const th = getThresholds(file, opts.mode);

        let status = 'PASS';
        if (metrics.dimensionMismatch) {
            status = 'FAIL (size)';
            report.passed = false;
        } else if (th.manualReviewOnly) {
            status = 'REVIEW';
        } else if (metrics.mae > th.maxMae || metrics.diffPixelPct > th.maxDiffPct) {
            status = 'FAIL';
            report.passed = false;
        }

        report.items.push({ file, ...metrics, thresholds: th, status });
        const sizeStr = metrics.dimensionMismatch ? `${metrics.baseSize}!=${metrics.candSize}` : `${metrics.width}x${metrics.height}`;
        console.log(
            `${file.padEnd(30)} | ${sizeStr.padEnd(9)} | ${String(metrics.mae).padEnd(7)} | ${String(metrics.maxDelta).padEnd(4)} | ${(metrics.diffPixelPct + '%').padEnd(8)} | ${status}`
        );
    }

    console.log('-----------------------------------------------------------------------------------------');
    console.log(`Overall: ${report.passed ? 'PASS' : 'FAIL'}\n`);

    if (opts.diffOut) {
        fs.writeFileSync(path.join(opts.diffOut, 'comparison-report.json'), JSON.stringify(report, null, 2));
    }

    process.exit(report.passed ? 0 : 1);
}

main().catch(err => {
    console.error('[VR Compare] Fatal error:', err);
    process.exit(1);
});
