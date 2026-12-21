#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_REPO = 'crane3d/crane3d';
const DEFAULT_BRANCH = 'master';

const SECTION_PREFIX = {
    deisgn: 'Design',
    design: 'Design',
    features: 'Features',
    cmds: 'Cmd',
    plans: 'Plan',
    topics: 'Topic',
};

const DIR_INDEX_SLUG = {
    'docs/deisgn': 'Design-Index',
    'docs/design': 'Design-Index',
    'docs/features': 'Features-Index',
    'docs/cmds': 'Commands-Index',
    'docs/plans': 'Plans-Index',
    'docs/topics': 'Topics-Index',
};

function toPosix(p) {
    return p.split(path.sep).join('/');
}

function walkMarkdownFiles(dir, baseDir) {
    const results = [];
    if (!fs.existsSync(dir)) return results;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkMarkdownFiles(full, baseDir));
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && entry.name.toLowerCase() !== 'agents.md') {
            results.push(toPosix(path.relative(baseDir, full)));
        }
    }
    return results.sort();
}

function mapDocToWikiSlug(relFromRoot) {
    // relFromRoot is e.g. "docs/deisgn/01-architecture-overview.md"
    const relFromDocs = relFromRoot.replace(/^docs\//, '');
    const parts = relFromDocs.split('/');
    const fileName = parts.pop();
    const stem = fileName.replace(/\.md$/i, '');

    if (parts.length === 0) {
        return stem.toLowerCase() === 'readme' ? 'Docs-Index' : stem;
    }

    const topDir = parts[0];
    const prefix = SECTION_PREFIX[topDir] || topDir.replace(/[^A-Za-z0-9_-]+/g, '-');
    const middle = parts.slice(1);

    if (middle.length === 0 && stem.toLowerCase() === 'readme') {
        if (topDir === 'deisgn' || topDir === 'design') return 'Design-Index';
        if (topDir === 'features') return 'Features-Index';
        if (topDir === 'cmds') return 'Commands-Index';
        if (topDir === 'plans') return 'Plans-Index';
        if (topDir === 'topics') return 'Topics-Index';
        return `${prefix}-Index`;
    }

    return [prefix, ...middle, stem].join('-').replace(/\s+/g, '-');
}

function extractTitle(markdown, fallback) {
    const match = markdown.match(/^\s*#\s+(.+?)\s*$/m);
    if (!match) return fallback;
    return match[1].replace(/`/g, '').trim();
}

function rewriteMarkdownLinks(content, sourceRelFromRoot, slugByRelPath, rootDir, repo, branch) {
    const sourceDir = path.posix.dirname(sourceRelFromRoot);

    // Rewrite images first: ![alt](target)
    let out = content.replace(/!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g, (full, alt, rawTarget) => {
        const titleMatch = rawTarget.match(/^([^\s]+)(\s+"[^"]*")?$/);
        if (!titleMatch) return full;
        const target = titleMatch[1];
        const titlePart = titleMatch[2] || '';
        if (/^(https?:|data:|mailto:|#)/i.test(target)) return full;

        const cleanTarget = target.split('#')[0];
        const resolved = path.posix.normalize(path.posix.join(sourceDir, cleanTarget));
        if (resolved.startsWith('..')) return full;
        return `![${alt}](https://raw.githubusercontent.com/${repo}/${branch}/${resolved}${titlePart})`;
    });

    // Rewrite regular markdown links (negative lookbehind for '!')
    out = out.replace(/(?<!!)\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g, (full, label, rawTarget) => {
        const titleMatch = rawTarget.match(/^([^\s]+)(\s+"[^"]*")?$/);
        if (!titleMatch) return full;
        const target = titleMatch[1];
        const titlePart = titleMatch[2] || '';
        if (/^(https?:|mailto:|#)/i.test(target)) return full;

        const hashIdx = target.indexOf('#');
        const targetPath = hashIdx >= 0 ? target.slice(0, hashIdx) : target;
        const anchor = hashIdx >= 0 ? target.slice(hashIdx) : '';
        if (!targetPath) return full;

        const resolved = path.posix.normalize(path.posix.join(sourceDir, targetPath)).replace(/\/+$/, '');
        if (slugByRelPath.has(resolved)) {
            return `[${label}](${slugByRelPath.get(resolved)}${anchor}${titlePart})`;
        }
        if (DIR_INDEX_SLUG[resolved]) {
            return `[${label}](${DIR_INDEX_SLUG[resolved]}${anchor}${titlePart})`;
        }
        if (!resolved.startsWith('..') && fs.existsSync(path.join(rootDir, resolved))) {
            return `[${label}](https://github.com/${repo}/blob/${branch}/${resolved}${anchor}${titlePart})`;
        }
        return full;
    });

    return out;
}

function buildCommandsIndex(cmdEntries) {
    const lines = [
        '# Crane3D 建模与编辑命令参考',
        '',
        `本页面汇总了 Crane3D 全部 **${cmdEntries.length}** 个内置建模与编辑命令的说明与源码映射。`,
        '',
        '| 命令 | 说明 |',
        '| :--- | :--- |',
    ];
    for (const entry of cmdEntries) {
        lines.push(`| [${entry.stem}](${entry.slug}) | ${entry.title} |`);
    }
    lines.push('');
    return lines.join('\n');
}

function buildPlansIndex(planEntries) {
    const lines = [
        '# Crane3D 技术方案与实施计划',
        '',
        '本页面汇总了 Crane3D 核心演进与专项工程的技术设计方案。',
        '',
        '| 方案 | 主题 |',
        '| :--- | :--- |',
    ];
    for (const entry of planEntries) {
        lines.push(`| [${entry.stem}](${entry.slug}) | ${entry.title} |`);
    }
    lines.push('');
    return lines.join('\n');
}

function buildTopicsIndex(topicEntries) {
    const lines = [
        '# Crane3D 技术专题与技术分析',
        '',
        '本页面汇总了 Crane3D 的深度技术专题与源码级技术分析文档。',
        '',
        '| 专题 | 主题 |',
        '| :--- | :--- |',
    ];
    for (const entry of topicEntries) {
        lines.push(`| [${entry.stem}](${entry.slug}) | ${entry.title} |`);
    }
    lines.push('');
    return lines.join('\n');
}

function buildHomePage(stats, repo, branch) {
    return [
        '# Crane3D 文档中心 (Wiki)',
        '',
        `欢迎来到 **Crane3D** 文档中心。本 Wiki 由主仓库 [\`${repo}\`](https://github.com/${repo}/tree/${branch}/docs) 的 \`docs/\` 目录自动同步生成。`,
        '',
        '## 文档导航',
        '',
        '| 板块 | 入口 | 说明 |',
        '| :--- | :--- | :--- |',
        `| **架构与设计** | [Design-Index](Design-Index) | 系统架构、SMLib 内核、渲染管线、选择捕捉、HUD 界面、CI 与诊断体系（${stats.design} 篇） |`,
        `| **功能指南** | [Features-Index](Features-Index) | 界面视口、选择捕捉、草图曲线、实体建模、变换阵列与文件 I/O（${stats.features} 篇） |`,
        `| **命令参考** | [Commands-Index](Commands-Index) | 全部内置建模与编辑命令的参数与源码映射（${stats.cmds} 个命令） |`,
        `| **技术方案** | [Plans-Index](Plans-Index) | SMLib 迁移、HUD 改版、诊断系统、测试矩阵等工程计划（${stats.plans} 篇） |`,
        `| **技术专题** | [Topics-Index](Topics-Index) | 核心子系统源码剖析、可视化架构与专项技术分析（${stats.topics} 篇） |`,
        '',
        '## 相关链接',
        '',
        `- [主仓库 README](https://github.com/${repo}/blob/${branch}/README.md)`,
        `- [更新日志 (CHANGELOG)](https://github.com/${repo}/blob/${branch}/CHANGELOG.md)`,
        `- [贡献指南 (CONTRIBUTING)](https://github.com/${repo}/blob/${branch}/CONTRIBUTING.md)`,
        '',
    ].join('\n');
}

function buildSidebar(designEntries, featureEntries, cmdCount, planEntries, topicEntries) {
    const lines = [
        '### 快速开始',
        '* [首页 (Home)](Home)',
        '',
        '### 架构与设计',
        '* [架构设计总览](Design-Index)',
    ];
    for (const entry of designEntries) {
        lines.push(`  * [${entry.title}](${entry.slug})`);
    }
    lines.push('', '### 功能指南', '* [功能特性总览](Features-Index)');
    for (const entry of featureEntries) {
        lines.push(`  * [${entry.title}](${entry.slug})`);
    }
    lines.push(
        '',
        '### 命令参考',
        `* [全部建模命令索引 (${cmdCount})](Commands-Index)`,
        '',
        '### 技术方案',
        '* [技术方案总览](Plans-Index)'
    );
    for (const entry of planEntries) {
        lines.push(`  * [${entry.title}](${entry.slug})`);
    }
    lines.push('', '### 技术专题', '* [技术专题总览](Topics-Index)');
    for (const entry of topicEntries) {
        lines.push(`  * [${entry.title}](${entry.slug})`);
    }
    lines.push('');
    return lines.join('\n');
}

function buildFooter(repo, branch) {
    return `> 本文档由 [\`${repo}\`](https://github.com/${repo}/tree/${branch}/docs) \`docs/\` 目录通过 GitHub Actions 自动同步，请勿直接在 Wiki 网页端手动修改。\n`;
}

function prepareWiki({ rootDir, outDir, repo = DEFAULT_REPO, branch = DEFAULT_BRANCH }) {
    const docsDir = path.join(rootDir, 'docs');
    const mdFiles = walkMarkdownFiles(docsDir, rootDir);

    const slugByRelPath = new Map();
    const usedSlugs = new Map();
    for (const rel of mdFiles) {
        const slug = mapDocToWikiSlug(rel);
        if (usedSlugs.has(slug)) {
            throw new Error(`Wiki slug collision "${slug}" between "${usedSlugs.get(slug)}" and "${rel}"`);
        }
        usedSlugs.set(slug, rel);
        slugByRelPath.set(rel, slug);
    }

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });

    const designEntries = [];
    const featureEntries = [];
    const cmdEntries = [];
    const planEntries = [];
    const topicEntries = [];

    for (const rel of mdFiles) {
        const slug = slugByRelPath.get(rel);
        const raw = fs.readFileSync(path.join(rootDir, rel), 'utf8');
        const rewritten = rewriteMarkdownLinks(raw, rel, slugByRelPath, rootDir, repo, branch);
        fs.writeFileSync(path.join(outDir, `${slug}.md`), rewritten, 'utf8');

        const stem = path.posix.basename(rel, '.md');
        const title = extractTitle(raw, stem);
        if ((rel.startsWith('docs/deisgn/') || rel.startsWith('docs/design/')) && slug !== 'Design-Index') {
            designEntries.push({ rel, stem, slug, title });
        } else if (rel.startsWith('docs/features/') && slug !== 'Features-Index') {
            featureEntries.push({ rel, stem, slug, title });
        } else if (rel.startsWith('docs/cmds/')) {
            cmdEntries.push({ rel, stem, slug, title });
        } else if (rel.startsWith('docs/plans/')) {
            planEntries.push({ rel, stem, slug, title });
        } else if (rel.startsWith('docs/topics/') && slug !== 'Topics-Index') {
            topicEntries.push({ rel, stem, slug, title });
        }
    }

    fs.writeFileSync(path.join(outDir, 'Commands-Index.md'), buildCommandsIndex(cmdEntries), 'utf8');
    fs.writeFileSync(path.join(outDir, 'Plans-Index.md'), buildPlansIndex(planEntries), 'utf8');
    if (!fs.existsSync(path.join(outDir, 'Topics-Index.md'))) {
        fs.writeFileSync(path.join(outDir, 'Topics-Index.md'), buildTopicsIndex(topicEntries), 'utf8');
    }
    fs.writeFileSync(
        path.join(outDir, 'Home.md'),
        buildHomePage(
            {
                design: designEntries.length,
                features: featureEntries.length,
                cmds: cmdEntries.length,
                plans: planEntries.length,
                topics: topicEntries.length,
            },
            repo,
            branch
        ),
        'utf8'
    );
    fs.writeFileSync(
        path.join(outDir, '_Sidebar.md'),
        buildSidebar(designEntries, featureEntries, cmdEntries.length, planEntries, topicEntries),
        'utf8'
    );
    fs.writeFileSync(path.join(outDir, '_Footer.md'), buildFooter(repo, branch), 'utf8');

    return {
        totalSourceDocs: mdFiles.length,
        designCount: designEntries.length,
        featureCount: featureEntries.length,
        cmdCount: cmdEntries.length,
        planCount: planEntries.length,
        topicCount: topicEntries.length,
        generatedFiles: fs.readdirSync(outDir).sort(),
    };
}

if (require.main === module) {
    const argv = process.argv.slice(2);
    let outDir = path.resolve(__dirname, '..', 'build-wiki');
    let repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
    let branch = process.env.WIKI_SOURCE_BRANCH || DEFAULT_BRANCH;

    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--out' && argv[i + 1]) {
            outDir = path.resolve(argv[++i]);
        } else if (argv[i] === '--repo' && argv[i + 1]) {
            repo = argv[++i];
        } else if (argv[i] === '--branch' && argv[i + 1]) {
            branch = argv[++i];
        }
    }

    const summary = prepareWiki({
        rootDir: path.resolve(__dirname, '..'),
        outDir,
        repo,
        branch,
    });
    console.log(
        `[sync-wiki] Prepared ${summary.generatedFiles.length} wiki pages ` +
            `(design=${summary.designCount}, features=${summary.featureCount}, ` +
            `cmds=${summary.cmdCount}, plans=${summary.planCount}, topics=${summary.topicCount}) in ${outDir}`
    );
}

module.exports = {
    prepareWiki,
    mapDocToWikiSlug,
    rewriteMarkdownLinks,
};
