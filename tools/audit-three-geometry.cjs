#!/usr/bin/env node
'use strict';

/**
 * Audit tool for detecting Three.js imports and Three.js geometric calculations
 * in src/commands/ and public geometry/snap modules (e.g. CrossPointDatabase.ts).
 *
 * Usage:
 *   node tools/audit-three-geometry.cjs            # summary & detailed report (exit 0)
 *   node tools/audit-three-geometry.cjs --strict   # exit 1 if any violations remain
 */

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const STRICT = process.argv.includes('--strict');
const SUMMARY_ONLY = process.argv.includes('--summary');

// Whitelisted files in src/commands/ that legitimately belong to Three.js rendering/UI/export
function isWhitelistedCommandFile(relPath) {
    const norm = relPath.replace(/\\/g, '/');
    const base = path.basename(norm);
    if (base.includes('Gizmo')) return true;
    if (norm.startsWith('src/commands/material/')) return true;
    if (norm === 'src/commands/export/ExportFactory.ts') return true;
    if (norm === 'src/commands/translate/TranslateEmptyFactory.ts') return true;
    return false;
}

const GEOMETRY_THREE_METHODS = new Set([
    'crossVectors', 'cross', 'dot', 'angleTo', 'distanceTo', 'distanceToSquared',
    'projectOnPlane', 'projectOnVector', 'applyQuaternion', 'applyMatrix4', 'applyAxisAngle',
    'setFromUnitVectors', 'setFromAxisAngle', 'setFromRotationMatrix', 'setFromCoplanarPoints',
    'setFromNormalAndCoplanarPoint', 'intersectLine', 'intersectPlane', 'projectPoint',
    'makeBasis', 'makeRotationFromQuaternion', 'makeRotationAxis', 'makeTranslation', 'makeScale',
    'compose', 'decompose', 'invert', 'setFromObject', 'expandByObject', 'getCenter', 'getSize',
    'intersectsBox', 'closestPointToPoint', 'distanceToPoint', 'reflect', 'lerp', 'lerpVectors',
]);

const GEOMETRY_THREE_CLASSES = new Set([
    'Plane', 'Box3', 'Ray', 'Line3', 'Matrix4', 'Matrix3', 'Triangle', 'Sphere', 'Spherical',
]);

const MATH_TRIG_METHODS = new Set(['acos', 'atan2', 'asin']);

function walk(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(full, out);
        else if (ent.name.endsWith('.ts') || ent.name.endsWith('.tsx')) out.push(full);
    }
    return out;
}

function scanFile(absPath) {
    const relPath = path.relative(ROOT, absPath).replace(/\\/g, '/');
    const code = fs.readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(absPath, code, ts.ScriptTarget.Latest, true);

    let importsThree = false;
    let importLine = 0;
    const geomHits = [];

    function visit(node) {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            if (node.moduleSpecifier.text === 'three') {
                importsThree = true;
                importLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            }
        }
        if (ts.isNewExpression(node)) {
            const exprText = node.expression.getText(sf);
            for (const cls of GEOMETRY_THREE_CLASSES) {
                if (exprText === `THREE.${cls}` || exprText === cls) {
                    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
                    geomHits.push({ line, kind: `new THREE.${cls}` });
                }
            }
        }
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            const prop = node.expression.name.text;
            const objText = node.expression.expression.getText(sf);
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            if (GEOMETRY_THREE_METHODS.has(prop)) {
                geomHits.push({ line, kind: `.${prop}()` });
            } else if (objText === 'Math' && MATH_TRIG_METHODS.has(prop)) {
                geomHits.push({ line, kind: `Math.${prop}()` });
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(sf);

    return { relPath, importsThree, importLine, geomHits };
}

function main() {
    const cmdFiles = walk(path.join(ROOT, 'src/commands')).sort();
    const extraFiles = [
        path.join(ROOT, 'src/editor/curves/CrossPointDatabase.ts'),
    ].filter((p) => fs.existsSync(p));

    const factoryViolations = [];
    const commandViolations = [];
    const otherCmdViolations = [];
    const publicGeomViolations = [];
    let whitelistedCount = 0;

    for (const absPath of cmdFiles) {
        const relPath = path.relative(ROOT, absPath).replace(/\\/g, '/');
        if (isWhitelistedCommandFile(relPath)) {
            whitelistedCount++;
            continue;
        }
        const res = scanFile(absPath);
        if (res.importsThree || res.geomHits.length > 0) {
            const base = path.basename(relPath);
            if (base.includes('Factory')) factoryViolations.push(res);
            else if (base.includes('Command')) commandViolations.push(res);
            else otherCmdViolations.push(res);
        }
    }

    for (const absPath of extraFiles) {
        const res = scanFile(absPath);
        if (res.geomHits.length > 0) {
            publicGeomViolations.push(res);
        }
    }

    const totalViolations =
        factoryViolations.length +
        commandViolations.length +
        otherCmdViolations.length +
        publicGeomViolations.length;

    console.log('=== Three.js Geometry Audit (src/commands + CrossPointDatabase) ===');
    console.log(`Scanned src/commands files : ${cmdFiles.length} (whitelisted UI/Gizmo/Material/Export/Empty: ${whitelistedCount})`);
    console.log(`Factory violations         : ${factoryViolations.length}`);
    console.log(`Command violations         : ${commandViolations.length}`);
    console.log(`Other src/commands         : ${otherCmdViolations.length}`);
    console.log(`Public geometry violations : ${publicGeomViolations.length}`);
    console.log(`Total violation files      : ${totalViolations}`);

    if (!SUMMARY_ONLY && totalViolations > 0) {
        const printGroup = (title, list) => {
            if (list.length === 0) return;
            console.log(`\n--- ${title} (${list.length}) ---`);
            for (const item of list) {
                const kinds = [...new Set(item.geomHits.map((h) => h.kind))].slice(0, 6).join(', ');
                console.log(`  ${item.relPath} | threeImport=${item.importsThree} | geomHits=${item.geomHits.length}${kinds ? ` [${kinds}]` : ''}`);
            }
        };
        printGroup('Factory Violations', factoryViolations);
        printGroup('Command Violations', commandViolations);
        printGroup('Other src/commands Violations', otherCmdViolations);
        printGroup('Public Geometry Violations', publicGeomViolations);
    }

    if (STRICT && totalViolations > 0) {
        process.exit(1);
    }
}

main();
