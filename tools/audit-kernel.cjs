#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const COMPAT_TYPES_FILE = path.join(SRC_DIR, 'kernel', 'compat-types.ts');
const COMPAT_ENUMS_FILE = path.join(SRC_DIR, 'kernel', 'compat-enums.ts');

const args = new Set(process.argv.slice(2));
const summaryOnly = args.has('--summary');
const jsonOutput = args.has('--json');
const filterFile = process.argv.find(a => a.startsWith('--file='))?.slice('--file='.length);

function extractCompatSymbols(filePath) {
  const symbols = new Set();
  if (!fs.existsSync(filePath)) return symbols;
  const src = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isVariableStatement(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          const text = decl.initializer?.getText(sf) || '';
          if (text.includes('kernelCompat.')) {
            symbols.add(decl.name.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return symbols;
}

function extractEnumSymbols(filePath) {
  const symbols = new Set();
  if (!fs.existsSync(filePath)) return symbols;
  const src = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isEnumDeclaration(node) || ts.isVariableStatement(node)) {
      if (ts.isEnumDeclaration(node) && node.name) {
        symbols.add(node.name.text);
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) symbols.add(decl.name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return symbols;
}

const LEGACY_INSTANCE_METHODS = new Set([
  'GetSpaceItem', 'Duplicate', 'Transform', 'GetCube', 'GetUseCount', 'GetType',
  'IsA', 'GetFace', 'GetFaces', 'GetEdges', 'GetCurve', 'GetCurveEdge', 'GetCurveEdges',
  'GetShell', 'GetShells', 'GetSegment', 'GetSegments', 'GetSegmentsCount', 'GetPoints',
  'GetPoint', 'GetPointOn', 'GetTMin', 'GetTMax', 'GetTMid', 'GetParamLength',
  'GetLimitPoint', 'GetMetricLength', 'GetPlacement', 'GetBasisCurve', 'GetBasisPoints',
  'GetBasisPointsAsMatrix', 'GetMatrixFrom', 'GetMatrixInto', 'GetAxisX', 'GetAxisY', 'GetAxisZ',
  'GetOrigin', 'GetSurface', 'GetFacePlus', 'GetFaceMinus', 'GetBegPoint', 'GetEndPoint',
  'GetCenter', 'GetRadius', 'IsClosed', 'IsPlanar', 'IsStraight', 'IsPeriodic',
  'GetPlanar', 'GetPlaneCurve', 'PointOn', 'Derive', 'Tangent', 'Normal', 'FirstDer',
  'SecondDer', 'NearPointProjection', 'PointProjection', 'DistanceToPoint', 'DistanceToSurface',
  'CurveTangent', 'PointNormal', 'AddSegment', 'DeleteSegment', 'CalculateGabarit',
  'Reverse', 'SetPlacement', 'Move', 'Rotate', 'Scale', 'Init', 'Cast', 'SimpleName',
  'GetName', 'GetNameHash', 'GetMainName', 'GetCurves3D', 'GetContours', 'GetOuterLoop',
  'GetLoopsCount', 'GetLoop', 'GetOrientedEdge', 'GetOrientedEdges', 'GetCurve3D',
  'GetCurve2D', 'GetPlane', 'GetSmooth', 'GetCount', 'GetItem', 'GetItems',
  'AddCurveWithRuledCheck', 'MakeContour', 'GetControlPoints', 'GetKnots', 'GetWeights',
  'GetDegree', 'GetOrder', 'Step', 'StepD', 'Length', 'Trimmed', 'Inverse', 'Invert',
  'Div', 'Mult', 'Cross', 'Dot', 'Colinear', 'Orthogonal', 'Normalize', 'SetOrigin',
  'SetAxes', 'TransformVector', 'TransformPoint', 'GetMesh', 'CalculateMesh', 'GetGrid',
  'GetGridsCount', 'GetPolygon', 'GetPolygonsCount', 'GetApex', 'GetApexesCount',
  'GetTrianglesCount', 'GetQuadranglesCount', 'GetPointsCount', 'GetNormalsCount',
  'GetParamsCount', 'GetBuffers', 'GetBuffers2', 'GetEdgeBuffers', 'GetFaceBuffers',
  'GetSimpleName', 'GetIndex', 'GetParent', 'GetHistory', 'GetCreator', 'GetCreatorsCount',
  'DeleteCreators', 'Flush', 'AddRef', 'Release', 'Equals', 'Same', 'IsSame',
  'GetMinParam', 'GetMaxParam', 'GetStartPoint', 'GetEndPoint', 'IsLine', 'IsArc',
  'IsCircle', 'IsEllipse', 'IsNurbs', 'IsContour', 'IsPolyline', 'IsPolyCurve',
  'GetWireFrame', 'GetWireFrames', 'GetCurveFromEdge', 'GetVertex', 'GetVertices',
  'GetBegVertex', 'GetEndVertex', 'GetSense', 'IsSameSense', 'GetOrient',
]);

function walkTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') continue;
      walkTsFiles(full, out);
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

const compatSymbols = extractCompatSymbols(COMPAT_TYPES_FILE);
const enumSymbols = extractEnumSymbols(COMPAT_ENUMS_FILE);

const files = walkTsFiles(SRC_DIR).filter(f => {
  const rel = path.relative(ROOT, f);
  if (rel === 'src/kernel/compat-types.ts' || rel === 'src/kernel/compat-enums.ts' || rel === 'src/kernel/kernel.ts') {
    return false;
  }
  if (filterFile && !rel.includes(filterFile)) return false;
  return true;
});

const findings = [];
const perFile = new Map();
const totals = {
  constructor: 0,
  staticCall: 0,
  instanceofCheck: 0,
  otherDirectRef: 0,
  legacyMethod: 0,
  boundaryViolation: 0,
};

function addFinding(relPath, line, category, code) {
  totals[category]++;
  if (!perFile.has(relPath)) {
    perFile.set(relPath, {
      file: relPath,
      total: 0,
      constructor: 0,
      staticCall: 0,
      instanceofCheck: 0,
      otherDirectRef: 0,
      legacyMethod: 0,
      boundaryViolation: 0,
      items: [],
    });
  }
  const entry = perFile.get(relPath);
  entry.total++;
  entry[category]++;
  entry.items.push({ line, category, code });
  findings.push({ file: relPath, line, category, code });
}

for (const file of files) {
  const relPath = path.relative(ROOT, file);
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);

  // Track local namespace imports of kernel (e.g., import * as gk from '.../kernel/kernel' or compat-types)
  const kernelNamespaces = new Set();
  const directCompatImports = new Set();

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const mod = stmt.moduleSpecifier.text;
      if (mod.endsWith('/kernel/kernel') || mod.endsWith('/kernel/compat-types') || mod === './kernel' || mod === './compat-types' || mod.endsWith('kernel/kernel')) {
        const clause = stmt.importClause;
        if (clause && !clause.isTypeOnly) {
          if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
            kernelNamespaces.add(clause.namedBindings.name.text);
          } else if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            for (const spec of clause.namedBindings.elements) {
              if (spec.isTypeOnly) continue;
              const importedName = spec.propertyName ? spec.propertyName.text : spec.name.text;
              if (compatSymbols.has(importedName) && !enumSymbols.has(importedName)) {
                directCompatImports.add(spec.name.text);
              }
            }
          }
        }
      }
    }
  }

  function isTypePosition(node) {
    let cur = node;
    while (cur.parent) {
      const p = cur.parent;
      if (ts.isTypeNode(p) || ts.isTypeQueryNode(p) || ts.isHeritageClause(p)) {
        // Exception: extends clause on a class is runtime, implements is type-only
        if (ts.isHeritageClause(p) && p.token === ts.SyntaxKind.ExtendsKeyword) return false;
        return true;
      }
      if (ts.isImportSpecifier(p) || ts.isImportClause(p)) return true;
      cur = p;
    }
    return false;
  }

  function getLine(node) {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  function visit(node) {
    // 1. Property access on kernel namespace: gk.Foo
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const ns = node.expression.text;
      const prop = node.name.text;
      if (kernelNamespaces.has(ns) && compatSymbols.has(prop) && !enumSymbols.has(prop)) {
        if (!isTypePosition(node)) {
          const parent = node.parent;
          const line = getLine(node);
          if (ts.isNewExpression(parent) && parent.expression === node) {
            addFinding(relPath, line, 'constructor', parent.getText(sf).slice(0, 120));
          } else if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === node) {
            addFinding(relPath, line, 'instanceofCheck', parent.getText(sf).slice(0, 120));
          } else if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
            const gp = parent.parent;
            if (ts.isCallExpression(gp) && gp.expression === parent) {
              addFinding(relPath, line, 'staticCall', gp.getText(sf).slice(0, 120));
            } else {
              addFinding(relPath, line, 'otherDirectRef', parent.getText(sf).slice(0, 120));
            }
          } else if (ts.isCallExpression(parent) && parent.expression === node) {
            addFinding(relPath, line, 'staticCall', parent.getText(sf).slice(0, 120));
          } else {
            addFinding(relPath, line, 'otherDirectRef', node.getText(sf).slice(0, 120));
          }
        }
      }
    }

    // 2. Direct imported compat symbol usage
    if (ts.isIdentifier(node) && directCompatImports.has(node.text)) {
      const parent = node.parent;
      if (!ts.isImportSpecifier(parent) && !ts.isPropertyAccessExpression(parent) && !isTypePosition(node)) {
        const line = getLine(node);
        if (ts.isNewExpression(parent) && parent.expression === node) {
          addFinding(relPath, line, 'constructor', parent.getText(sf).slice(0, 120));
        } else if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === node) {
          addFinding(relPath, line, 'instanceofCheck', parent.getText(sf).slice(0, 120));
        } else {
          addFinding(relPath, line, 'otherDirectRef', parent.getText(sf).slice(0, 120));
        }
      }
    }

    // 3. Candidate legacy instance method calls: foo.GetSpaceItem(...)
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const methodName = node.expression.name.text;
      if (LEGACY_INSTANCE_METHODS.has(methodName)) {
        // Ignore if expression is kernel namespace (already counted as staticCall)
        const expr = node.expression.expression;
        const isKernelNs = ts.isIdentifier(expr) && kernelNamespaces.has(expr.text);
        const isKernelCompatProp = ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && kernelNamespaces.has(expr.expression.text);
        if (!isKernelNs && !isKernelCompatProp) {
          addFinding(relPath, getLine(node), 'legacyMethod', node.getText(sf).slice(0, 120));
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);

  // 4. Architectural boundary guards for src/commands/ & src/editor/
  if (relPath.startsWith('src/commands/') || relPath.startsWith('src/editor/')) {
    const hasSampleCurve = /\.sampleCurve\s*\(/.test(src);
    const hasCurveRebuild = /\.(createInterpolatedSpline|createLine)\s*\(/.test(src);
    if (relPath.startsWith('src/commands/') && hasSampleCurve && hasCurveRebuild) {
      addFinding(relPath, 1, 'boundaryViolation', 'sampleCurve combined with JS curve reconstruction in command factory (use native SMLib curve ops)');
    }
    if (/function\s+createHalfSpaceBox\b/.test(src)) {
      addFinding(relPath, 1, 'boundaryViolation', 'createHalfSpaceBox hack detected (use native SMLib cutBrep plane cutting)');
    }
  }
}

const sortedFiles = Array.from(perFile.values()).sort((a, b) => b.total - a.total);
const grandTotal = Object.values(totals).reduce((a, b) => a + b, 0);
const directTotal = totals.constructor + totals.staticCall + totals.instanceofCheck + totals.otherDirectRef;

if (jsonOutput) {
  console.log(JSON.stringify({ compatSymbolsCount: compatSymbols.size, grandTotal, directTotal, totals, files: sortedFiles }, null, 2));
} else if (summaryOnly) {
  console.log(`Compat proxy symbols in compat-types.ts: ${compatSymbols.size}`);
  console.log(`Files with hits: ${sortedFiles.length}`);
  console.log(`Total hits: ${grandTotal} (direct compat refs: ${directTotal})`);
  console.log(`  - constructors (new gk.*):       ${totals.constructor}`);
  console.log(`  - static/direct calls (gk.*.*):  ${totals.staticCall}`);
  console.log(`  - instanceof checks:             ${totals.instanceofCheck}`);
  console.log(`  - other direct refs:             ${totals.otherDirectRef}`);
  console.log(`  - candidate legacy methods:      ${totals.legacyMethod}`);
  console.log(`  - boundary violations:           ${totals.boundaryViolation}`);
  console.log('\nBy file:');
  for (const f of sortedFiles) {
    const direct = f.constructor + f.staticCall + f.instanceofCheck + f.otherDirectRef;
    console.log(`  ${String(f.total).padStart(4)} (direct:${String(direct).padStart(3)}, meth:${String(f.legacyMethod).padStart(3)})  ${f.file}`);
  }
} else {
  for (const f of sortedFiles) {
    console.log(`\n=== ${f.file} (${f.total}) ===`);
    for (const item of f.items) {
      console.log(`  L${item.line} [${item.category}] ${item.code.replace(/\s+/g, ' ')}`);
    }
  }
}
