// Run from the repository root. Use --summary to omit individual locations.
const ts = require('typescript');
const path = require('node:path');

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
if (config.error) throw new Error(config.error.messageText);
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
const files = ts.sys.readDirectory('src', ['.ts', '.tsx']);
const program = ts.createProgram(files, options);
const checker = program.getTypeChecker();
const compat = program.getSourceFile('src/kernel/compat-types.ts');
if (!compat) throw new Error('Cannot find the kernel compatibility module');

const counts = new Map();
const totals = new Map();
const summary = process.argv.includes('--summary');

function report(node, kind) {
    const source = node.getSourceFile();
    const file = path.relative(process.cwd(), source.fileName);
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart());
    counts.set(kind, (counts.get(kind) || 0) + 1);
    totals.set(file, (totals.get(file) || 0) + 1);
    if (!summary) console.log(`${file}:${line + 1}:${character + 1} ${kind} ${node.getText()}`);
}

function isProxy(node) {
    let symbol = checker.getSymbolAtLocation(node);
    if (!symbol) return false;
    if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const declaration = symbol.valueDeclaration;
    return declaration?.getSourceFile() === compat && ts.isVariableDeclaration(declaration);
}

function visit(node) {
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node) && isProxy(node)) {
        let target = node;
        while (ts.isPropertyAccessExpression(target.parent)) target = target.parent;
        const parent = target.parent;
        if (ts.isNewExpression(parent) && parent.expression === target) report(target, 'construct');
        else if (ts.isCallExpression(parent) && parent.expression === target) report(target, 'call');
        else if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
            && parent.right === target) report(target, 'instanceof');
        else report(target, 'reference');
    }
    // Dynamic instance methods can lose their type through the compatibility index signature.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const { expression, name } = node.expression;
        if (/^[A-Z]/.test(name.text) && !/^gk(?:\.|$)/.test(expression.getText())
            && (checker.getTypeAtLocation(expression).flags & ts.TypeFlags.Any
                || checker.getSymbolAtLocation(name)?.valueDeclaration?.getSourceFile() === compat)) {
            report(node.expression, 'review');
        }
    }
    ts.forEachChild(node, visit);
}

for (const file of files) {
    const source = program.getSourceFile(file);
    if (source && source !== compat && !source.isDeclarationFile) visit(source);
}
console.log(Object.fromEntries(counts), totals.size, 'files');
for (const [file, count] of [...totals].sort((a, b) => b[1] - a[1])) console.log(count, file);
