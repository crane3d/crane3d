# 05. 多粒度拓扑选择与三维捕捉管线

## 1. 拓扑选择架构 (`src/selection/`)

CAD 建模需要精确区分并操作不同维度的几何元素。Plasticity 构建了独立于 Three.js 渲染网格的拓扑选区系统：

### 1.1 选择粒度 (`SelectionModeSet.ts` & `TypedSelection.ts`)
系统支持 7 种可独立启用或组合的 `Selectable` 粒度：
* **拓扑子元素**：`ControlPoint`（控制点）、`CurveEdge`（实体边）、`Face`（实体面）
* **独立对象**：`Curve3D`（空间曲线）、`Region`（平面区域）、`Solid`（三维实体）
* **组织对象**：`Group`（分组）、`Empty`（辅助空物体）

`SelectionDatabase.ts` 为每种类型维护独立的双向索引集合（`TypedSelection`），支持 `O(1)` 成员查询与按 ID 反查视图对象；`SelectionProxy.ts` 则为外部模块提供受控的读写代理。

### 1.2 交互拾取与选择转换
* **点击与框选 (`Click.ts` & `Boxcaster.ts`)**：
  * 点击拾取结合屏幕空间容差与深度排序，优先命中顶点与边，其次为面与体。
  * 框选区分 **从左向右（全包含 Window Select）** 与 **从右向左（相交 Crossing Select）** 两种模式。
* **智能拓扑扩展与转换**：
  * `SelectionExtensionStrategy.ts`：支持双击或快捷键自动扩展选中 **相切边链（Tangent Chain）**、**闭合边界环（Edge Loop）** 或 **共面相邻面**。
  * `SelectionConversionStrategy.ts`：支持跨维度转换选区（例如将选中的 `Solid` 转换为其所有 `Face` 或 `CurveEdge`）。
  * `ChangeSelectionExecutor.ts`：统一封装选区修改指令并记录到撤销栈中。

---

## 2. 三维几何捕捉系统 (`src/editor/snaps/` & `src/command/point-picker/`)

精确建模依赖实时、无延迟的几何特征捕捉。Plasticity 在渲染层和内核层之上构建了一套分层捕捉引擎：

```text
PointPicker (src/command/point-picker/PointPicker.ts)
 ├── PointPickerModel            # 维护当前已拾取点序列、动态参考轴与临时构造平面
 └── PointPickerSnapPicker       # 协调多源捕捉候选点评估与优先级排序
      └── SnapManager            # 集中管理全场景可捕捉几何特征
           ├── SnapManagerGeometryCache  # 缓存实体顶点、边中点、圆心、象限点与面法线
           ├── PointSnap                 # 端点、中点、圆心、交点捕捉
           ├── AxisSnap                  # X/Y/Z 全局轴、局部切线与法线方向引导线
           ├── PlaneSnap                 # 投影到指定工作平面
           └── ConstructionPlaneSnap     # 自定义构造平面捕捉
```

### 2.1 性能优化与视觉反馈
* **增量几何缓存 (`SnapManagerGeometryCache.ts`)**：监听 `GeometryDatabase` 的增删改信号，仅对发生变更的实体重新提取特征点与曲线采样点，避免在鼠标移动时全量遍历 C3D 拓扑。
* **屏幕空间投影与优先级**：`SnapPickerStrategy.ts` 将 3D 候选捕捉点投影到 2D 屏幕坐标，按像素距离与特征权重（端点 > 中点 > 圆心 > 曲线最近点 > 轴向引导线）选出最佳命中点。
* **实时指示器 (`SnapIndicator.ts` & `SnapPresenter.ts`)**：在 3D 视口中渲染对应的捕捉图标（方块表示端点、三角表示中点、圆圈表示圆心）与虚线引导轴。
