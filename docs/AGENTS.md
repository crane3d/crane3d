# docs/AGENTS.md — 代码与设计文档联动维护规范

本文件定义 **Crane3D** 源码与 `docs/deisgn/`（架构与设计文档）、`docs/features/`、`docs/cmds/` 之间的**强制关联与同步刷新机制**，以及新增代码必须遵守的 **Three.js GPU 资源治理红线**。所有开发者与 AI Agent 在修改代码时均须遵循本规范，确保架构文档始终与最新代码实现保持一致。

---

## 1. 核心原则

1. **架构改动必刷文档**：只要代码改动影响了架构边界、运行时/依赖大版本、核心类/模块职责、数据流、序列化格式、C++ 内核/N-API 约束、GUI 布局、诊断与构建流程，必须在推送代码前同步刷新对应的 `docs/deisgn/` 文档。
2. **单一事实来源（SSOT）**：所有文档只在主仓库 `docs/` 下维护；推送至 `master` 后，`.github/workflows/sync-wiki.yml` 会通过 `tools/sync-wiki-prepare.cjs` 自动同步至 GitHub Wiki，禁止直接在 Wiki 网页端手工修改。
3. **数据必须实测核对**：文档中出现的依赖版本（Node.js / Yarn / Electron / TypeScript / Jest / ESLint）、C++ 断言总数、Jest CI 套件总数、脚本命令名称，必须与 `package.json`、`jest.ci.config.ts` 及实测结果一致，禁止沿用历史旧数字。
4. **只读归档保护**：严禁修改 `docs/changes.log`（历史归档日志）；版本发布摘要请统一更新根目录 `CHANGELOG.md`。

---

## 2. 源码路径与设计文档映射矩阵

提交代码前，按本次改动涉及的文件路径对照下表，逐一检查并刷新对应的设计文档：

| 源码路径 / 变更范围 | 对应必查设计文档 | 触发刷新的典型变更 |
| :--- | :--- | :--- |
| `src/index.ts`, `src/Menu.ts`, `src/renderer.ts`, `src/editor/Editor.ts` | [`docs/deisgn/01-architecture-overview.md`](./deisgn/01-architecture-overview.md) | Electron/TS 主版本升级、主/渲染进程启动装配时序变化、窗口创建/标题栏/菜单入口变动、子系统依赖图变更 |
| `backends/smlib/**`, `external/usd-brep`, `src/kernel/**`, `tools/cad-converter/**` | [`docs/deisgn/02-smlib-kernel-architecture.md`](./deisgn/02-smlib-kernel-architecture.md) | 新增/重构 N-API 算子、HandleTable/拓扑 ID/CoW 机制变更、异常边界与内存安全策略变更、2D DCEL 或 STEP/IGES 转换器变更、C++ 单测套件/断言数显著变化 |
| `src/editor/**`（不含 `snaps/` 与 `MeshCreator.ts`）, `src/editor/serialization/**` | [`docs/deisgn/03-editor-database-and-history.md`](./deisgn/03-editor-database-and-history.md) | `Editor`/`EditorSignals`/`GeometryDatabase`/`Scene`/`History`/`Images`/`Empties` 职责与引用计数变化、`New Document` 清理流程、`.crane`/`.smb` 格式变更、`Backup` 崩溃恢复与隔离机制变更 |
| `src/components/viewport/**`, `src/editor/MeshCreator.ts`, `src/visual_model/**` | [`docs/deisgn/04-viewport-and-rendering.md`](./deisgn/04-viewport-and-rendering.md) | 视口三层场景/后处理通道变更、SMLib 网格细分策略与 `TessellationOptions` 变更、Three.js GPU 资源生命周期与动态缓冲复用策略变更、材质模式或纯 Three.js 射线检测策略变更 |
| `src/selection/**`, `src/editor/snaps/**`, `src/editor/LayerManager.ts`, `src/command/point-picker/**` | [`docs/deisgn/05-selection-and-snapping.md`](./deisgn/05-selection-and-snapping.md) | 拓扑选择类别/模式/图层掩码变化、框选/钻取策略变化、SMLib 几何捕捉与衍生捕捉算法变更 |
| `src/command/**`, `src/commands/**`, `tools/audit-three-geometry.cjs` | [`docs/deisgn/06-command-system-and-modeling.md`](./deisgn/06-command-system-and-modeling.md) | `Command`/`GeometryFactory` 状态机与错误韧性策略变更、新增/重构建模算子与 Gizmo、`src/commands/` 零 Three.js 几何约束变化（新增命令同步补齐 `docs/cmds/`） |
| `src/index.html`, `src/css/index.css`, `src/components/**`, `src/startup/**`, `dot-crane3d/**` | [`docs/deisgn/07-gui-layout-and-keybindings.md`](./deisgn/07-gui-layout-and-keybindings.md) | 全画幅 HUD 布局结构、`pointer-events` / `z-index` 契约、响应式断点、`TitleBar`/菜单/`Outliner`/`Snaps`/`Planes`/`Dialog` 交互变化、快捷键或 `~/.crane3d/` 配置结构变化 |
| `package.json`, `tsconfig.json`, `forge.config.js`, `webpack.*.config.js`, `jest*.config.ts`, `eslint.config.mjs`, `.nvmrc`, `tools/ensure-smlib.cjs`, `tools/sync-wiki-prepare.cjs`, `.github/workflows/**` | [`docs/deisgn/08-build-testing-and-ci.md`](./deisgn/08-build-testing-and-ci.md) | 运行时/构建链/测试框架版本升级、`package.json` 脚本增删、CMake/Webpack/Forge 打包配置变更、CI 矩阵或 Wiki 自动同步流水线变更 |
| `src/diagnostics/**`, `backends/smlib/src/crash_diagnostics.*`, `tools/check-*.cjs`, `tools/collect-diagnostics.cjs`, `tools/symbolize-crash.cjs` | [`docs/deisgn/09-diagnostics-logging-and-crash-reporting.md`](./deisgn/09-diagnostics-logging-and-crash-reporting.md) | 会话日志路径/轮转/清理策略变化、原生崩溃信号/DbgHelp 捕获或飞行记录器结构变化、`DiagnosticsMonitor` 监控指标或本地 ASan/泄漏检查脚本变更 |
| 新增/删除/重命名任意 `docs/deisgn/*.md` | [`docs/deisgn/README.md`](./deisgn/README.md) | 同步更新架构文档索引表与摘要 |
| 新增用户可见的建模功能或命令 | `docs/features/*.md`、`docs/cmds/<Command>.md` | 同步更新功能特性总览与对应命令参考文档 |

---

## 3. Three.js GPU 资源治理原则（新增代码必守）

详细机制、反例分析与实现范式见 [`docs/deisgn/03-editor-database-and-history.md`](./deisgn/03-editor-database-and-history.md)（第 2–4 节）与 [`docs/deisgn/04-viewport-and-rendering.md`](./deisgn/04-viewport-and-rendering.md)（第 5 节）。新增可视化对象、命令、导出器、Gizmo 或渲染通道时必须遵守：

1. **单点所有权**：共享材质/纹理（`MaterialDatabase`、`GizmoMaterialDatabase`、`Images`）归仓库统一释放，视图实例严禁跨所有权 `dispose()`。
2. **进历史栈必走引用计数**：凡被 `Memento` 捕获的 GPU 视图对象须采用 `retain` / `release` 对称计数（恢复时先 `retain` 目标再 `release` 旧状态，移除时先发信号解绑再 `release`），禁止直接 `dispose()` 或永久不释放。
3. **瞬态资源 `try ... finally` 兜底**：非入栈的临时 `saveToMemento()` 以及导出/计算中的临时 `BufferGeometry` 必须在 `finally` 块中即时释放。
4. **热路径禁止重复分配几何体**：`pointermove` / `hover` / 渲染循环中复用持久化 `THREE.DynamicDrawUsage` 缓冲（原地更新 + `instanceCount` + 2× 扩容释旧），清空仅隐藏不重建。
5. **懒缓存与容器清理闭环**：懒加载 GPU 缓存字段（如 `_outline`）须同步接入 `dispose()`；`Group.clear()` / `Scene.clear()` 前先递归释放子节点；固定尺寸 Gizmo 几何体提升为模块级常量，实例私有几何体通过 `AbstractGizmo.registerDisposableGeometry()` 托管。
6. **回归验证门禁**：新增可视化/空物体/导出/Gizmo 代码须在 `__tests__/visual_model/ThreeResourceDisposal.test.ts` 补齐生命周期单测；涉及渲染管线或历史栈的重大变更须通过 `node tools/perf/viewport-benchmark.cjs` 确认 `steadyGeometriesDelta === 0` 与 `stress200.geometriesDelta === 0`。

---

## 4. 什么情况可豁免刷新

以下改动如未改变模块契约、架构行为或对外接口，无需刷新 `docs/deisgn/`：
- 纯代码注释、格式调整（`.clang-format` / ESLint 风格修复）或局部私有变量重命名。
- 仅修复实现细节中的局部 Bug，且未引入新机制、新状态、新环境变量或新配置项。
- 仅补充单元测试用例且未改变测试分层架构或显著改变 CI 套件规模。

---

## 5. 文档刷新与校验流程

1. **定位受影响文档**：对照第 2 节映射矩阵列出本次改动涉及的 `docs/deisgn/*.md`（及 `docs/deisgn/README.md`）。
2. **精准更新内容**：
   - 更新过时的版本号、文件路径、类/函数名、命令表与 Mermaid 架构图。
   - 保持简体中文表达，技术标识符、文件路径与命令使用行内反引号。
   - 跨文档链接使用相对路径（如 `./09-diagnostics-logging-and-crash-reporting.md`），图片置于同目录并以相对路径引用，确保主仓库阅读与 Wiki 自动改写双端正常。
3. **验证 Wiki 同步完整性**：
   ```bash
   npx jest __tests__/tools/SyncWikiPrepare.test.ts --config jest.ci.config.ts
   ```
   确认所有 `docs/` Markdown 文档均能无冲突映射为 Wiki 页面，且相对链接与图片引用全部正确改写。
4. **同步提交**：将刷新后的设计文档与对应代码变更一并提交推送至 `origin`。
