# 01. 系统总览与整体架构 (Overview & Architecture)

## 1. 项目定位与技术选型

Plasticity（现作为 **Crane3D** 的上游基线）是一款面向工业设计与硬表面建模的 NURBS / B-Rep 桌面 CAD 软件，核心设计理念是**以艺术家友好的直接建模交互驱动工业级 C3D 实体几何内核**。

| 架构层次 | 核心技术 | 职责边界 |
| :--- | :--- | :--- |
| **桌面宿主层** | Electron (`^19.1.9`) + `@electron/remote` | 原生窗口管理、原生菜单 (`Menu.ts`)、文件系统对话框、崩溃上报 |
| **几何内核层** | C3D Kernel (`build/Release/c3d.node`) | 实体布尔、倒角/圆角、放样、扫掠、曲线曲面求交与三角化网格生成 |
| **状态与模型层** | TypeScript (`^5.9.3`) + `signals` | `Editor` 中央协调器、`GeometryDatabase`、拓扑选区、撤销/重做栈 |
| **交互与命令层** | 可取消异步流 (`CancellablePromise`) + `GeometryFactory` | 多步骤拾取状态机、实时参数预览、3D Gizmo 操纵器 |
| **三维渲染层** | Three.js (`^0.140.0`) | 实体/面/边/顶点可视化代理、射线与框选加速、MatCap/HDRI 材质与轮廓后处理 |
| **界面与快捷键层** | Preact (`^10.29.8`) Web Components + Tailwind CSS + `atom-keymap-plasticity` | 无框架侵入的自定义元素 UI、动态命令面板、上下文快捷键映射 |

---

## 2. 进程模型与启动初始化时序

### 2.1 Electron 主进程 (`src/index.ts`)
1. 启动 `crashReporter`（Backtrace minidump 上报）。
2. 初始化 `@electron/remote/main` 并创建主窗口（隐藏原生标题栏，集成自定义 `<plasticity-titlebar>`）。
3. 通过 `buildMenu(mainWindow)` (`src/Menu.ts`) 注册原生菜单（支持切换 Blender / Moi3D / Maya / Fusion360 等 `OrbitMode` 导航习惯）。
4. 将 `dot-plasticity/` 默认配置目录随 `webpack.main.config.js` 的 `CopyPlugin` 复制到产物目录。

### 2.2 渲染进程装配 (`src/renderer.ts` & `src/editor/Editor.ts`)
渲染进程是整个 CAD 引擎的运行主体，启动按以下顺序装配依赖：

```text
renderer.ts
 ├── 1. 加载主题与用户配置 (ConfigFiles.loadTheme / loadSettings)
 ├── 2. 实例化 Editor (src/editor/Editor.ts)
 │    ├── EditorSignals       (全局事件总线，基于 mini-signals)
 │    ├── GeometryDatabase    (管理 Solid / SpaceInstance / PlaneInstance 及 C3D 实体生命周期)
 │    ├── MaterialDatabase    (PBR / MatCap 材质管理)
 │    ├── LayerManager        (图层可见性与冻结状态)
 │    ├── Groups / Empties    (逻辑分组与参考图/辅助空物体)
 │    ├── SelectionDatabase   (多粒度拓扑选区状态)
 │    ├── SnapManager         (三维几何捕捉引擎)
 │    ├── CommandExecutor     (命令调度与事务提交)
 │    └── History             (基于 Memento 模式的 Undo/Redo 栈)
 ├── 3. 注册所有建模命令 (GeometryCommands.ts -> CommandRegistrar)
 ├── 4. 加载默认快捷键与自定义 keymap.json
 └── 5. 挂载 Preact 根视图与 Web Components (<plasticity-viewport>, <plasticity-toolbar>, <plasticity-outliner> 等)
```

---

## 3. 核心子系统协作数据流

一次典型的交互式建模操作（例如选中一条边执行倒角 `Fillet`）遵循单向闭环数据流：

```text
[用户输入: 快捷键 / 点击工具栏 / 拖拽 Gizmo]
        │
        ▼
[CommandExecutor] ──► 启动 Command 实例 (CancellablePromise 协程)
        │
        ├──► [ViewportSelector / PointPicker] ──► 借助 SnapManager & GeometryPicker 拾取拓扑/点
        │
        ▼
[GeometryFactory] ──► 接收实时参数，调用 C3D C++ 内核计算临时几何体
        │
        ▼
[GeometryDatabase (临时替换)] ──► [MeshCreator] ──► [RenderedSceneBuilder] ──► Three.js 视口实时预览
        │
        ▼ (用户确认提交)
[GeometryDatabase.commit()] ──► 写入正式版本 + [History.add(Memento)] ──► 触发 EditorSignals 刷新 Outliner 与选区
```
