import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const { prepareWiki, mapDocToWikiSlug } = require('../../tools/sync-wiki-prepare.cjs');

describe('tools/sync-wiki-prepare.cjs', () => {
    const rootDir = path.resolve(__dirname, '..', '..');
    let tmpDir: string;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crane3d-wiki-test-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('maps nested docs paths to collision-free flat Wiki slugs', () => {
        expect(mapDocToWikiSlug('docs/deisgn/README.md')).toBe('Design-Index');
        expect(mapDocToWikiSlug('docs/features/README.md')).toBe('Features-Index');
        expect(mapDocToWikiSlug('docs/topics/README.md')).toBe('Topics-Index');
        expect(mapDocToWikiSlug('docs/deisgn/09-diagnostics-logging-and-crash-reporting.md')).toBe(
            'Design-09-diagnostics-logging-and-crash-reporting'
        );
        expect(mapDocToWikiSlug('docs/cmds/ExtrudeCommand.md')).toBe('Cmd-ExtrudeCommand');
        expect(mapDocToWikiSlug('docs/plans/diagnostic.md')).toBe('Plan-diagnostic');
        expect(mapDocToWikiSlug('docs/topics/visulizatoin.md')).toBe('Topic-visulizatoin');
    });

    test('flattens docs/, generates Home/_Sidebar/_Footer/indexes, and rewrites links & images', () => {
        const summary = prepareWiki({
            rootDir,
            outDir: tmpDir,
            repo: 'crane3d/crane3d',
            branch: 'master',
        });

        expect(summary.designCount).toBeGreaterThanOrEqual(9);
        expect(summary.featureCount).toBeGreaterThanOrEqual(6);
        expect(summary.cmdCount).toBeGreaterThanOrEqual(70);
        expect(summary.planCount).toBeGreaterThanOrEqual(5);
        expect(summary.topicCount).toBeGreaterThanOrEqual(1);

        // Required Wiki navigation and index pages exist
        for (const required of [
            'Home.md',
            '_Sidebar.md',
            '_Footer.md',
            'Design-Index.md',
            'Features-Index.md',
            'Commands-Index.md',
            'Plans-Index.md',
            'Topics-Index.md',
            'Design-09-diagnostics-logging-and-crash-reporting.md',
            'Cmd-ExtrudeCommand.md',
            'Plan-gui.md',
            'Topic-visulizatoin.md',
        ]) {
            expect(fs.existsSync(path.join(tmpDir, required))).toBe(true);
        }

        // Non-markdown files like docs/changes.log must not be copied
        expect(fs.existsSync(path.join(tmpDir, 'changes.log'))).toBe(false);

        // Relative .md links in Design-Index are rewritten to Wiki page slugs
        const designIndex = fs.readFileSync(path.join(tmpDir, 'Design-Index.md'), 'utf8');
        expect(designIndex).toContain('(Design-01-architecture-overview)');
        expect(designIndex).toContain('(Design-09-diagnostics-logging-and-crash-reporting)');
        expect(designIndex).not.toContain('(./01-architecture-overview.md)');

        // Directory link ../cmds/ in Features-Index is rewritten to Commands-Index
        const featuresIndex = fs.readFileSync(path.join(tmpDir, 'Features-Index.md'), 'utf8');
        expect(featuresIndex).toContain('(Commands-Index)');
        expect(featuresIndex).not.toContain('(../cmds/)');

        // Relative image link in Plan-gui is rewritten to raw.githubusercontent.com
        const planGui = fs.readFileSync(path.join(tmpDir, 'Plan-gui.md'), 'utf8');
        expect(planGui).toContain('https://raw.githubusercontent.com/crane3d/crane3d/master/docs/plans/gui-layout.svg');

        // Relative image links in Topic-visulizatoin are rewritten to raw.githubusercontent.com
        const topicVis = fs.readFileSync(path.join(tmpDir, 'Topic-visulizatoin.md'), 'utf8');
        expect(topicVis).toContain(
            'https://raw.githubusercontent.com/crane3d/crane3d/master/docs/topics/images/threejs-architecture.svg'
        );

        // Topics-Index lists technical topic pages
        const topicsIndex = fs.readFileSync(path.join(tmpDir, 'Topics-Index.md'), 'utf8');
        expect(topicsIndex).toContain('[visulizatoin](Topic-visulizatoin)');

        // Home page links to Topics-Index
        const home = fs.readFileSync(path.join(tmpDir, 'Home.md'), 'utf8');
        expect(home).toContain('[Topics-Index](Topics-Index)');

        // Sidebar links to every major section including topics
        const sidebar = fs.readFileSync(path.join(tmpDir, '_Sidebar.md'), 'utf8');
        expect(sidebar).toContain('[首页 (Home)](Home)');
        expect(sidebar).toContain('[架构设计总览](Design-Index)');
        expect(sidebar).toContain('(Design-09-diagnostics-logging-and-crash-reporting)');
        expect(sidebar).toContain('[功能特性总览](Features-Index)');
        expect(sidebar).toContain('(Commands-Index)');
        expect(sidebar).toContain('[技术方案总览](Plans-Index)');
        expect(sidebar).toContain('[技术专题总览](Topics-Index)');
        expect(sidebar).toContain('(Topic-visulizatoin)');
    });
});
