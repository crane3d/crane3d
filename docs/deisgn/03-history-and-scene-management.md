# 03. 历史撤销系统与场景层级管理 (History & Scene Management)

> 对齐 DeepWiki 章节：`History and Undo System`, `Scene Management`  
> 核心源码：`src/editor/History.ts`, `src/editor/Scene.ts`, `src/editor/Groups.ts`, `src/editor/Nodes.ts`, `src/editor/serialization/PlasticityDocument.ts`

---

## 1. 历史与撤销系统 (`src/editor/History.ts`)

Plasticity 采用 **Memento（备忘录）模式** 实现全状态快照式的撤销（Undo）与重做（Redo），并复用同一套 `Memento` 结构完成 `.plasticity` 项目文件的保存与加载。

### 1.1 Memento 聚合层级
`EditorOriginator` 负责遍历所有实现了 `MementoOriginator` 接口的子系统，收集并组装完整的不可变 `Memento` 快照：

```mermaid
classDiagram
    class History {
        -_undoStack: HistoryStackItem[]
        -_redoStack: HistoryStackItem[]
        +add(name, before)
        +undo()
        +redo()
    }
    class EditorOriginator {
        +saveToMemento(): Memento
        +restoreFromMemento(m: Memento)
        +validate()
        +clear()
    }
    class Memento {
        +version: number
        +db: GeometryMemento
        +empties: EmptyMemento
        +scene: SceneMemento
        +materials: MaterialMemento
        +selection: SelectionMemento
        +snaps: SnapMemento
        +crosses: CrossPointMemento
        +curves: CurveMemento
    }
    History o-- EditorOriginator
    EditorOriginator --> Memento
```

| 子系统备忘录 | 保存的核心状态 |
| :--- | :--- |
| **`GeometryMemento`** | `geometryModel`、正反向版本映射 `version2id`/`id2version`、拓扑与控制点映射、`automatics` 集合 |
| **`SceneMemento`** | 当前工作组 `cwd`、节点属性 `NodeMemento`（材质/隐藏/不可见/不可选/名称/变换）与 `GroupMemento` |
| **`SelectionMemento`** | 8 类选区 ID 集合（Solid、Edge、Face、Curve、Region、ControlPoint、Group、Empty） |
| **`MaterialMemento`** | 材质计数器与自定义 PBR/MatCap 材质定义映射 |
| **`EmptyMemento`** | 参考图等非几何辅助对象（Empties）状态 |
| **`SnapMemento` / `CurveMemento` / `CrossPointMemento`** | 捕捉缓存状态、平面曲线与曲线交点状态 |

### 1.2 命令与撤销栈交互时序
1. `CommandExecutor` 在执行任何修改状态的操作前，先调用 `originator.saveToMemento()` 获取 `before` 快照。
2. 命令执行并提交变更后，调用 `history.add(commandName, before)`，内部再次抓取 `after` 快照，将 `{ name, before, after }` 压入 `_undoStack` 并清空 `_redoStack`。
3. 触发 `undo()` 时，从 `_undoStack` 弹出记录，调用 `originator.restoreFromMemento(item.before)` 按严格依赖顺序恢复各子系统，并将记录压入 `_redoStack`；`redo()` 则恢复 `item.after`。
4. 每次恢复后支持调用 `originator.validate()` 校验引用完整性，或通过 `debug()` 折叠输出各子系统诊断信息。

---

## 2. 文档序列化与分块存储 (`src/editor/serialization/`)

* **`PlasticityDocument.ts` & `Chunkifier.ts`**：
  * **保存 (`serialize`)**：通过 `EditorOriginator.saveToMemento()` 抓取全量状态，将 C3D 几何体序列化为原生二进制流块，将场景层级、材质、图层、名称与视图设置序列化为 JSON 块，由 `Chunkifier` 封装为分块文件。
  * **加载 (`load`)**：解析分块数据，重建 C3D 实体与 `VisualModel` 实例，再通过 `originator.restoreFromMemento()` 精确还原历史快照与场景树。
* **`Backup.ts` & `TempDir.ts`**：定时在临时目录写入 `backup.<env>.plasticity`，支持异常退出后的自动现场恢复。

---

## 3. 场景层级管理 (`Scene.ts`, `Groups.ts`, `Nodes.ts`)

`Scene` 协调 `GeometryDatabase`（几何体）、`Empties`（辅助对象）、`Groups`（树状分组）与 `Nodes`（节点元数据），构建场景大纲树。

### 3.1 节点类型与虚拟分组 (`VirtualGroup`)
```text
Root Group (id = 0)
 ├── Group 1
 │    ├── Solids (VirtualGroup)   ──► Solid 1, Solid 2
 │    ├── Curves (VirtualGroup)   ──► Curve 1
 │    └── Empties (VirtualGroup)  ──► Reference Image 1
 └── Group 2
      └── Sub-Group ...
```
* **真实节点 (`RealNodeItem`)**：包括容器节点 **`Group`** 与叶子节点 **`LeafNodeItem`**（`Solid`、`SpaceInstance`、`Empty`）。
* **虚拟分组 (`VirtualGroup`)**：每个 `Group` 内部自动按类型划分为 `Solids`、`Curves`、`Empties` 三个逻辑分类节点，便于在 Outliner 中折叠管理。

### 3.2 可见性（Visibility）与可选性（Selectability）传播规则
`Nodes` 维护 `hidden`（用户显式隐藏）、`invisible`（系统临时隐藏，如命令预览期间隐藏原物体）和 `unselectable`（锁定不可选）三个集合：
1. **层级继承**：若父级 `Group` 被设为 `hidden` 或 `unselectable`，其下所有子孙节点自动继承不可见或不可选状态。
2. **独立覆盖**：在可见的父组内，单个对象仍可独立切换 `makeHidden(node, value)`、`makeVisible(node, value)` 与 `makeSelectable(node, value)`。
3. **快速查询**：`scene.visibleObjects` 与 `scene.selectableObjects` 结合层级状态高效计算当前视口可渲染和可拾取的对象集合。
4. **当前工作组 (`cwd`)**：如 `MirrorFactory` / `SymmetryFactory` 等命令生成的新对象会自动归入当前活跃工作组 `scene.cwd`。
