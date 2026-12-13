# 05. 拓扑选择系统与三维几何捕捉 (Selection & Snapping)

> 对齐 DeepWiki 章节：`Selection System`, `Snapping System`  
> 核心源码：`src/selection/*`, `src/editor/snaps/*`, `src/editor/LayerManager.ts`, `src/command/point-picker/*`

---

## 1. 多粒度拓扑选择系统 (`src/selection/`)

Plasticity 的选择系统将**选区数据存储**、**视口输入拾取**与**选择逻辑策略**彻底解耦：

```mermaid
graph TD
    User["User Input (Click / Drag / Hover)"] --> ViewportSelector["ViewportSelector"]
    ViewportSelector --> Commands["Selection Commands<br>(Click / Box / DblClick / DeselectAll)"]
    Commands --> Executor["ChangeSelectionExecutor"]
    Executor --> Strategy["ClickStrategy / HoverStrategy"]
    Strategy --> SelectionDB["SelectionDatabase"]
    SelectionDB --> Selected["selected (8 类 TypedSelection)"]
    SelectionDB --> Hovered["hovered (8 类 TypedSelection)"]
    SelectionDB --> Mode["SelectionModeSet"]
    Mode --> LayerManager["LayerManager (更新可见与可射线检测图层)"]
```

### 1.1 `SelectionDatabase` 与 8 类 `TypedSelection`
`SelectionDatabase` 维护 `selected`（已选）和 `hovered`（悬停）两套集合，每套包含 8 个独立的 `TypedSelection<T>` 泛型容器（内部仅存储对象 ID 以避免内存泄漏并支持快速快照）：
* 拓扑子元素：`FaceSelection`、`EdgeSelection`、`ControlPointSelection`
* 独立几何体：`SolidSelection`、`CurveSelection`、`RegionSelection`
* 组织节点：`GroupSelection`、`EmptySelection`

### 1.2 选择模式与 `LayerManager` 图层联动
`SelectionModeSet` 控制当前激活的选择模式（`ControlPoint`、`CurveEdge`、`Face`、`Solid`、`Curve`、`Region`、`Empty`）。当模式切换时，`LayerManager.selectionModeChanged()` 自动更新 Three.js 的 `_visible` 与 `_intersectable` 图层掩码：
* 启用 `ControlPoint` 模式时，自动显示曲线与曲面的控制点图层。
* 开启 **X-Ray 模式** 时，启用 `CurveEdge_XRay` 与 `CurveFragment_XRay` 图层，允许穿透遮挡面直接拾取背面边线。

### 1.3 选择交互行为与策略 (`Click.ts` & `ChangeSelectionExecutor.ts`)
* **修饰键 (`ChangeSelectionModifier`)**：默认 `Replace`（替换选区）、`Shift` 对应 `Add`（加选）、`Alt` 对应 `Remove`（减选）。
* **拓扑规则**：
  * 在 `Solid` 模式下单击选中整个实体；再次单击已选中实体的面或边可钻取子拓扑，选中面/边时自动取消父级 `Solid` 的选中状态。
  * 双击实体的任意部分会直接选中整个 `Solid`。
  * 配合 `Extend` 选项可自动扩展选中相切边链（Tangent Chain）或闭合边界环。
* **框选方向区分 (`Boxcaster.ts`)**：从左向右拖拽执行全包含框选（Contains），从右向左拖拽执行相交框选（Intersects）。
* **信号聚合 (`aggregate`)**：`ChangeSelectionExecutor` 在单次操作结束时合并派发 `selectionDelta` / `hoverDelta` 信号，避免 UI 多次重绘。

---

## 2. 三维几何捕捉系统 (`src/editor/snaps/`)

捕捉系统使鼠标光标在建模过程中自动吸附到精确几何特征点与参考轴上。

### 2.1 捕捉目标类层次 (`Snap.ts`)
```mermaid
classDiagram
    class Restriction {
        <<interface>>
        +isValid(pt: Vector3): boolean
        +project(point: Vector3, snapToGrid?): SnapProjection
    }
    class Snap {
        <<abstract>>
        +project(point, snapToGrid): SnapProjection
        +restrictionFor(point): Restriction
        +additionalSnapsFor(point): RaycastableSnap[]
        +additionalSnapsGivenPreviousSnap(point, lastPickedSnap): Snap[]
    }
    Restriction <|.. Snap
    Snap <|-- PointSnap
    Snap <|-- AxisSnap
    Snap <|-- RaycastableSnap
    RaycastableSnap <|-- CurveSnap
    RaycastableSnap <|-- FaceSnap
    PointSnap <|-- EdgePointSnap
    PointSnap <|-- CircleCenterPointSnap
```

### 2.2 三大捕捉类别 (`SnapManager.ts`)
1. **基础捕捉 (`Basic Snaps`)**：全局坐标原点（`originSnap`）及 X/Y/Z 坐标轴（`xAxisSnap`、`yAxisSnap`、`zAxisSnap`）。
2. **几何特征捕捉 (`Geometry Snaps`)**：随场景对象增删动态注册，涵盖端点、线段中点、圆弧/圆心、象限点、曲线最近点与曲面表面捕捉。
3. **交点捕捉 (`Cross Snaps`)**：自动计算平面曲线之间的交点（`CrossPointSnap`）。

### 2.3 高级捕捉特性与缓存优化
* **几何约束 (`OrRestriction`)**：支持将点输入限制在特定直线、平面或一组候选约束的并集内。
* **上下文衍生捕捉**：
  * 当光标吸附到曲线上时，`additionalSnapsFor()` 动态生成该点处的**切线（Tangent）**、**法线（Normal）**与**副法线（Binormal）**参考轴。
  * 当连续拾取两点涉及两条曲线时，`additionalSnapsGivenPreviousSnap()` 自动计算两曲线间的**公切线（Tan/Tan）**捕捉点。
* **增量几何缓存 (`SnapManagerGeometryCache.ts`)**：监听 `objectAdded`、`objectRemoved`、`objectHidden` 等信号增量更新射线检测缓存，并在 `PointPicker` 中按屏幕像素距离与特征权重选出最佳捕捉投影（`{ position, orientation }`）。
