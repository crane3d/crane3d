# 01. 系统架构总览 (Architecture Overview)

> 对齐 DeepWiki 章节：`Architecture Overview`  
> 核心源码：`src/index.ts`, `src/renderer.ts`, `src/editor/Editor.ts`, `src/editor/GeometryDatabase.ts`, `src/components/viewport/Viewport.tsx`

---

## 1. 应用框架与双进程模型

Plasticity（及衍生项目 Crane3D）基于 Electron 构建，利用 Web 技术栈与原生 C++ 能力实现跨平台桌面端 NURBS/B-Rep CAD 建模：

```mermaid
graph TD
    subgraph "Main Process (主进程)"
        main["Main Process (src/index.ts)"]
        menu["Menu System (src/Menu.ts)"]
        dialog["File Dialogs"]
    end
    
    subgraph "Renderer Process (渲染进程)"
        renderer["Renderer (src/renderer.ts)"]
        editor["Editor (src/editor/Editor.ts)"]
        ui["UI Components (Web Components)"]
    end
    
    main --> |"creates"| renderer
    main --> |"manages"| menu
    main --> |"provides"| dialog
    renderer --> |"initializes"| editor
    renderer --> |"initializes"| ui
    editor <--> ui
```

* **主进程 (`src/index.ts`)**：负责应用生命周期、浏览器窗口创建（隐藏原生标题栏）、原生菜单栏（`Menu.ts`）、系统文件对话框与崩溃上报（`crashReporter`）。
* **渲染进程 (`src/renderer.ts`)**：承载核心几何编辑器（`Editor`）、Three.js 渲染视口与 Preact 自定义元素界面，直接加载原生模块 `c3d.node`。
* **进程间通信（IPC）**：通过 Electron IPC 与 `@electron/remote` 请求文件读写、窗口状态切换（最小化/最大化/关闭）及应用重启。

---

## 2. 核心子系统依赖架构

`Editor` 类是整个应用的中央协调枢纽，在初始化时实例化并连接所有核心子系统与辅助子系统：

```mermaid
graph TD
    subgraph "Core Systems (核心系统)"
        Editor["Editor"]
        GeometryDB["GeometryDatabase"]
        Scene["Scene"]
        SelectionDB["SelectionDatabase"]
        History["History"]
        EditorSignals["EditorSignals"]
        CommandExecutor["CommandExecutor"]
    end
    
    subgraph "Support Systems (支撑系统)"
        Materials["MaterialDatabase"]
        Snaps["SnapManager"]
        Layers["LayerManager"]
        Planes["PlaneDatabase"]
        Visual["RenderedSceneBuilder"]
    end
    
    Editor --> GeometryDB
    Editor --> Scene
    Editor --> SelectionDB
    Editor --> History
    Editor --> EditorSignals
    Editor --> CommandExecutor
    Editor --> Materials
    Editor --> Snaps
    Editor --> Layers
    Editor --> Planes
    Editor --> Visual
    
    GeometryDB --> |"uses"| C3D["C3D Kernel (c3d.node)"]
```

| 子系统 | 职责说明 |
| :--- | :--- |
| **`Editor`** | 中央枢纽，初始化并连接各子系统，管理活跃视口（`activeViewport`）与文件打开/保存入口 |
| **`GeometryDatabase`** | 维护 C3D 内核数学对象与 Three.js 可视化代理的双向映射及生命周期 |
| **`Scene`** | 管理对象层级树（`Groups`、`Nodes`、`Empties`）、可见性、可选性与材质分配 |
| **`SelectionDatabase`** | 维护当前选中（`selected`）与悬停（`hovered`）的多粒度拓扑集合及选择模式（`SelectionModeSet`） |
| **`History`** | 基于 Memento（备忘录）模式实现多子系统协同的 Undo/Redo 撤销栈 |
| **`EditorSignals`** | 基于信号（Signals）的强类型事件总线，实现组件间低耦合响应式通信 |
| **`CommandExecutor`** | 调度建模命令与选择命令的入队、中断、取消与历史记录提交 |

---

## 3. 几何管理与命令数据流

### 3.1 几何管理 (`GeometryDatabase`)
`GeometryDatabase` 作为底层 C3D 几何内核与上层 Three.js 渲染场景之间的桥梁：
* 管理三类核心几何容器：**`Solid`**（实体/片体）、**`SpaceInstance`**（3D 空间曲线/曲面）与 **`PlaneInstance`**（2D 平面区域）。
* 所有几何变更操作通过内部串行队列（`SequentialExecutor`）按序处理，并在增删改时派发信号通知视口与大纲视图。
* 支持命令执行期间的**临时对象（Temporary Objects）**与**幻影预览（Phantom Objects）**，实现非破坏性实时交互预览。

### 3.2 命令系统执行流
命令系统严格分离**用户交互控制**与**底层几何计算**：
1. **Commands（命令层）**：负责收集参数、启动 3D Gizmo 与浮动对话框、处理取消/确认生命周期。
2. **Factories（工厂层，继承 `GeometryFactory`）**：封装纯几何计算逻辑，异步调用 C3D 内核生成预览或最终几何体。
3. **Executors（执行器）**：维护命令队列、中断处理与执行前后的 `Memento` 状态快照保存。

---

## 4. 视口、可视化表示与事件通信

* **视口系统 (`Viewport`)**：封装 `THREE.Scene`、`ProxyCamera`（透视/正交切换）、`WebGLRenderer`、`EffectComposer`（轮廓描边与 Gamma 校正后处理）以及输入多路复用器（`ViewportControlMultiplexer`）。
* **可视化表示 (`VisualModel` & `RenderedSceneBuilder`)**：维护与 C3D 实体平行的 Three.js 场景图节点（支持多级细节 `SolidLOD`、独立面/边高亮与材质模式切换）。
* **事件信号流 (`EditorSignals`)**：通过 `objectAdded`、`objectRemoved`、`objectReplaced`、`selectionChanged`、`historyChanged`、`commandEnded` 等信号驱动视口重绘与 UI 面板刷新。

---

## 5. C3D 内核集成与跨平台支持

* **C3D 几何内核**：通过 N-API 原生扩展 `build/Release/c3d.node` 提供精确 NURBS 曲线曲面求交、实体布尔、倒角圆角、放样扫掠及拓扑关系管理。
* **跨平台构建**：支持 Windows、macOS（Intel & Apple Silicon）与 Linux；平台相关窗口控制与菜单隔离在主进程中，渲染进程核心建模逻辑保持平台无关。
