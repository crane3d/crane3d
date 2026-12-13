# Plasticity / Crane3D 架构与设计文档索引

> 本目录严格对齐 [DeepWiki (`nkallen/plasticity`)](https://deepwiki.com/nkallen/plasticity) 的 23 个原始章节结构，并融合当前 `crane3d/plasticity` 仓库的最新技术栈基线（Node 22、TypeScript 5.9、Electron 19.1.9 兼容边界与 CI 配置），以中文重新整理归档于 `docs/deisgn/` 下。

## 目录结构（对齐 DeepWiki 23 章节体系）

| 章节组 | 文档文件 | 涵盖的 DeepWiki 原始章节 | 核心内容与源码映射 |
| :--- | :--- | :--- | :--- |
| **01** | [01-architecture-overview.md](./01-architecture-overview.md) | `1. Architecture Overview` | Electron 主进程/渲染进程边界、核心子系统依赖图、C3D 内核集成与跨平台架构 |
| **02** | [02-core-editor-and-database.md](./02-core-editor-and-database.md) | `2. Core Editor System`<br>`2.1 Geometry Database` | `Editor` 中央协调器、`GeometryDatabase` 映射与 ID 管理（正/负 ID）、临时与幻影（Phantom）对象、网格精度分级 |
| **03** | [03-history-and-scene-management.md](./03-history-and-scene-management.md) | `2.2 History and Undo System`<br>`2.3 Scene Management` | Memento 备忘录层级（8 大子系统快照）、`.plasticity` 序列化、`Scene`/`Groups`/`Nodes`/`VirtualGroup` 层级与可见性规则 |
| **04** | [04-viewport-and-rendering.md](./04-viewport-and-rendering.md) | `3. Viewport System`<br>`3.3 Rendering Pipeline` | `EffectComposer` 渲染管线（主通道/轮廓/幻影/导航器/Gamma）、`ProxyCamera`、`SolidLOD`、5 种材质模式与自定义射线检测优先级 |
| **05** | [05-selection-and-snapping.md](./05-selection-and-snapping.md) | `3.1 Selection System`<br>`3.2 Snapping System` | 8 种 `TypedSelection` 集合、点击/框选/双击策略、`LayerManager` 图层联动、`Snap` 约束（`OrRestriction`）与衍生捕捉（切线/法线/交点） |
| **06** | [06-geometry-commands-and-creation.md](./06-geometry-commands-and-creation.md) | `4. Geometry Commands`<br>`4.1 Creation Commands` | Command-Factory 分离模式、`GeometryFactory` 状态机、20 种创建命令与 `PlanarCurveDatabase`/`RegionManager` 自动面域提取 |
| **07** | [07-modification-boolean-and-extrusion.md](./07-modification-boolean-and-extrusion.md) | `4.2 Modification Commands`<br>`4.3 Boolean Operations`<br>`4.4 Extrusion and Sweep Operations` | 变换/倒角/抽壳命令、`BooleanFactory`/`MovingBooleanFactory`/`MultiBooleanFactory` 布尔管线、`PossiblyBooleanExtrudeFactory` 联合挤出 |
| **08** | [08-curve-face-gizmo-and-mirror.md](./08-curve-face-gizmo-and-mirror.md) | `4.5 Curve and Contour Editing`<br>`4.6 Face Modification`<br>`4.7 Transformation Gizmos`<br>`4.8 Mirror and Symmetry` | 轮廓点/段偏移/圆角编辑、面偏移/拔模（Draft）/倒角、三轴组合 Gizmo 与状态机、`MirrorFactory`/`SymmetryFactory` 切割合并矩阵 |
| **09** | [09-ui-outliner-and-keybindings.md](./09-ui-outliner-and-keybindings.md) | `5. User Interface`<br>`5.1 Toolbar and Command Palette`<br>`5.2 Outliner`<br>`5.3 Keybindings and Configuration` | `<plasticity-*>` 自定义元素、动态工具栏与长按按钮组、`FlattenOutline` 扁平化大纲树、`~/.plasticity/` 配置与 CSS 选择器快捷键 |
| **10** | [10-developer-guide-and-ci.md](./10-developer-guide-and-ci.md) | `6. Developer Guide` + Crane3D 工程基线 | 开发环境搭建、`generate/` N-API 代码生成、Webpack/Forge 打包、Electron 19 / `c3d.node` 边界约束与 CI 工作流 |
