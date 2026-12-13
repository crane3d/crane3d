# 02. 核心编辑器与几何数据库 (Core Editor & Geometry Database)

> 对齐 DeepWiki 章节：`Core Editor System`, `Geometry Database`  
> 核心源码：`src/editor/Editor.ts`, `src/editor/GeometryDatabase.ts`, `src/editor/EditorSignals.ts`, `src/visual_model/VisualModel.ts`

---

## 1. Core Editor System (`src/editor/Editor.ts`)

`Editor` 类是应用程序的核心协调者，负责子系统初始化、命令入队执行、文件读写以及全局撤销/重做管理。

### 1.1 `Editor` 核心属性一览
| 属性名 | 类型 | 职责说明 |
| :--- | :--- | :--- |
| **`_db` / `db`** | `GeometryDatabase` / `DatabaseLike` | 几何数据存储与内核操作接口 |
| **`scene`** | `Scene` | 管理场景树层级、分组、可见性与材质绑定 |
| **`selection`** | `SelectionDatabase` | 追踪当前选中与悬停的几何/拓扑元素 |
| **`signals`** | `EditorSignals` | 全局信号事件总线 |
| **`executor`** | `CommandExecutor` | 协调命令入队、中断、取消与状态快照 |
| **`history`** | `History` | 管理 Undo / Redo 历史栈 |
| **`originator`** | `EditorOriginator` | 聚合各子系统生成/恢复 `Memento` 状态快照 |
| **`viewports`** | `Set<Viewport>` | 当前打开的所有 3D 视口实例集合 |
| **`importer`** | `ImporterExporter` | 处理 `.plasticity` 项目及外部 CAD/网格格式导入导出 |

### 1.2 核心事件信号 (`EditorSignals.ts`)
| 信号名称 | 触发时机 |
| :--- | :--- |
| `objectAdded` / `objectRemoved` / `objectReplaced` | 几何数据库中新增、删除或替换对象时 |
| `selectionChanged` / `selectionDelta` / `hoverDelta` | 选区或鼠标悬停目标发生变化时 |
| `historyChanged` | 执行命令、撤销或重做导致历史栈变化时 |
| `factoryUpdated` | `GeometryFactory` 参数更新并完成临时预览计算时 |
| `commandEnded` | 建模命令正常提交或取消结束时 |
| `viewportActivated` | 用户切换或激活某个 3D 视口时 |

---

## 2. Geometry Database (`src/editor/GeometryDatabase.ts`)

`GeometryDatabase` 维护 C3D 内核数学模型与 Three.js 可视化模型之间的双向映射。

### 2.1 核心数据结构
```mermaid
classDiagram
    class GeometryDatabase {
        -Map~SimpleName, Item~ geometryModel
        -Map~SimpleName, SimpleName~ version2id
        -Map~SimpleName, SimpleName~ id2version
        -Set~SimpleName~ automatics
        -Map~string, TopologyData~ topologyModel
        -Map~string, ControlPointData~ controlPointModel
        +addItem(model, agent, name)
        +replaceItem(from, model, agent)
        +removeItem(view, agent)
        +lookup(object)
        +find(klass, includeAutomatics)
        +duplicate(model)
        +addPhantom(object, materials)
        +addTemporaryItem(model)
    }
```

* **`geometryModel`**：以 `SimpleName`（整数 ID）为键，保存 `{ view: visual.Item, model: c3d.Item }` 配对记录。
* **`version2id` / `id2version`**：追踪对象替换前后的版本映射，支撑历史撤销与拓扑追溯。
* **`topologyModel`**：按唯一拓扑字符串键索引每个 `visual.Face` 与 `visual.CurveEdge` 及其底层 C3D 拓扑引用。
* **`controlPointModel`**：索引曲线与曲面的控制点（`visual.ControlPoint`）及其序号。
* **`automatics`**：记录自动生成的辅助几何体（例如由闭合平面曲线自动提取的 `Region` 面域）。

### 2.2 ID 分配规则 (`SimpleName`)
* **正整数 ID（`1, 2, 3, ...`）**：分配给正式提交到场景中的持久化几何对象。
* **负整数 ID（`-1, -2, -3, ...`）**：分配给命令执行过程中的临时对象（Temporary Objects），与正式对象严格隔离。

### 2.3 C3D 与 VisualModel 映射对照
| 类别 | C3D 内核对象 | Three.js 可视化代理 | 包含子拓扑元素 |
| :--- | :--- | :--- | :--- |
| **三维实体** | `c3d.Solid` | `visual.Solid` | `visual.Face[]`、`visual.CurveEdge[]` |
| **空间曲线/曲面** | `c3d.SpaceInstance` | `visual.SpaceInstance<T>` | `visual.Curve3D`、`visual.ControlPoint[]` |
| **平面区域** | `c3d.PlaneInstance` | `visual.PlaneInstance<Region>` | `visual.Region` |

---

## 3. 几何入库、网格化与临时预览机制

### 3.1 添加几何体流程 (`addItem`)
```mermaid
sequenceDiagram
    participant Command as "Command / Factory"
    participant DB as "GeometryDatabase"
    participant Mesh as "MeshCreator"
    participant Builder as "VisualBuilder"
    participant VM as "VisualModel"
    
    Command->>DB: addItem(c3d.Item)
    DB->>DB: queue.enqueue() (串行化入队)
    activate DB
    DB->>Mesh: create(model, stepData, formNote)
    Mesh-->>DB: MeshBuffer (顶点/法线/索引)
    DB->>Builder: build(name, topologyModel, controlPointModel)
    Builder-->>VM: visual.Item
    DB->>DB: 写入 geometryModel / version2id / id2version
    DB-->>Command: 返回 visual.Item
    deactivate DB
```

### 3.2 多级网格离散精度
`GeometryDatabase` 针对不同用途配置了三档离散弦高容差（Precision Distance）：
* **`mesh_precision_distance`**：正式三维实体（`Solid`）的高精度渲染网格。
* **`other_precision_distance`**：空间曲线（`Curve3D`）与平面区域（`Region`）的采样精度。
* **`temporary_precision_distance`**：命令交互拖拽期间临时预览对象的快速离散精度，保证高帧率响应。

### 3.3 临时对象与幻影对象（Temporary & Phantom Objects）
* **临时对象 (`temporaryObjects: THREE.Scene`)**：通过 `addTemporaryItem()` 或 `replaceWithTemporaryItem()` 在独立 Three.js 场景中渲染当前命令的实时计算结果（如拉伸后的新实体），原实体可暂时隐藏。
* **幻影对象 (`phantomObjects: THREE.Scene`)**：通过 `addPhantom()` 渲染半透明参考预览（如布尔差集操作中红色半透明的工具体），帮助用户直观预判切割位置。
* 当命令取消时，数据库直接清空临时场景并恢复原对象；当命令确认时，调用 `commit()` 将结果正式写入 `geometryModel` 并纳入 `History`。
