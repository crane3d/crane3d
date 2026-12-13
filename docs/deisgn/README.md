# Plasticity / Crane3D 架构与设计文档索引

> 本目录参考 [DeepWiki (nkallen/plasticity)](https://deepwiki.com/nkallen/plasticity) 的文档结构与源码实现整理，归档于 `docs/deisgn/` 下，用于指导 Crane3D 的架构演进、二次开发与重构验证。

## 目录结构

| 编号 | 模块文档 | 核心覆盖范围 | 对应源码路径 |
| :--- | :--- | :--- | :--- |
| **01** | [01-overview-and-architecture.md](./01-overview-and-architecture.md) | 整体技术栈、Electron 多进程边界、启动初始化时序与核心子系统依赖图 | `src/index.ts`, `src/renderer.ts`, `src/editor/Editor.ts` |
| **02** | [02-c3d-kernel-and-codegen.md](./02-c3d-kernel-and-codegen.md) | C3D 几何内核封装、N-API 代码生成流水线、手写 C++ Addon 与异步执行队列 | `generate/`, `lib/c3d/`, `src/kernel/`, `src/util/SequentialExecutor.ts` |
| **03** | [03-editor-state-and-database.md](./03-editor-state-and-database.md) | 几何数据库 (`GeometryDatabase`)、历史快照 (`History`/`Memento`)、图层/组/空物体与 `.plasticity` 序列化 | `src/editor/GeometryDatabase.ts`, `History.ts`, `serialization/` |
| **04** | [04-command-system-and-gizmos.md](./04-command-system-and-gizmos.md) | 命令生命周期、协程/Promise 取消机制 (`CancellablePromise`)、`GeometryFactory` 参数驱动与 3D Gizmo 交互 | `src/command/`, `src/commands/`, `src/util/Cancellable*.ts` |
| **05** | [05-selection-and-snapping.md](./05-selection-and-snapping.md) | 多层级拓扑选择模型、射线/框选命中策略、模式转换与三维捕捉 (`SnapManager`) 管线 | `src/selection/`, `src/editor/snaps/`, `src/command/point-picker/` |
| **06** | [06-visual-model-and-rendering.md](./06-visual-model-and-rendering.md) | Three.js 场景图映射 (`VisualModel`)、B-Rep 网格化 (`MeshCreator`)、轮廓高亮 (`OutlinePass`) 与视口交互 | `src/visual_model/`, `src/components/viewport/`, `src/editor/MeshCreator.ts` |
| **07** | [07-ui-components-and-keybindings.md](./07-ui-components-and-keybindings.md) | Preact Web Components 自定义元素体系、面板布局、上下文敏感快捷键 (`atom-keymap-plasticity`) 与主题配置 | `src/components/`, `src/startup/`, `dot-plasticity/` |
| **08** | [08-build-packaging-and-ci.md](./08-build-packaging-and-ci.md) | Webpack 双端打包、Electron Forge v7 构建保护、Node 22 / Electron 19 兼容性与 CI 工作流 | `forge.config.js`, `webpack.*.config.js`, `.github/workflows/ci.yml` |
