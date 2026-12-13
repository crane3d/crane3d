# 07. 修改命令、布尔运算与拉伸扫掠 (Modification, Boolean & Extrusion)

> 对齐 DeepWiki 章节：`Modification Commands`, `Boolean Operations`, `Extrusion and Sweep Operations`  
> 核心源码：`src/commands/boolean/BooleanFactory.ts`, `src/commands/extrude/ExtrudeFactory.ts`, `src/commands/translate/*`

---

## 1. 修改命令分类体系 (Modification Commands)

修改命令作用于场景中已有的几何体或拓扑子元素，按功能划分为五大类：

| 类别 | 代表命令 | 适用目标 |
| :--- | :--- | :--- |
| **空间变换 (Transformation)** | `Move`、`Rotate`、`Scale` | 实体、曲线、面、控制点 |
| **面修改 (Face Modification)** | `OffsetFace`、`DraftSolid`、`ActionFace` | 实体的单个或多个面 |
| **边修改 (Edge Modification)** | `FilletSolid`（圆角/倒角） | 实体的边线 |
| **抽壳与加厚 (Shell / Thickness)** | `Shell` | 实体或曲面 |
| **复制与阵列 (Duplication & Array)** | `Mirror`、`RadialArray`、`RectangularArray` | 实体、曲线 |

---

## 2. 布尔运算系统 (`src/commands/boolean/BooleanFactory.ts`)

布尔运算通过 C3D 内核的 `c3d.ActionSolid.UnionResult_async` 实现实体间的集合运算（`Union` 并集、`Difference` 差集、`Intersect` 交集）。

### 2.1 工厂类层次与参数 (`BooleanParams`)
```mermaid
classDiagram
    GeometryFactory <|-- BooleanFactory
    BooleanFactory <|-- MovingBooleanFactory
    GeometryFactory <|-- MultiBooleanFactory
    MultiBooleanFactory o-- MovingBooleanFactory
    MovingBooleanFactory *-- BooleanPhantomStrategy
    MultiBooleanFactory *-- BooleanPhantomStrategy
```

* **`BooleanParams`**：包含 `operationType`（Union / Difference / Intersect）、`mergingFaces`（合并共面）、`mergingEdges`（合并共线边）与 `keepTools`（是否保留工具体）。
* **`BooleanFactory`**：处理单个目标体（`target`）与一个或多个工具体（`tools`）的基础布尔运算。
* **`MovingBooleanFactory`**：在执行布尔前先对工具体副本施加 `move` 位移变换，支持交互式拖动定位后再切割/合并。
* **`MultiBooleanFactory`**：为多个目标实体批量创建独立的 `MovingBooleanFactory` 实例并统一调度。

### 2.2 幻影预览策略 (`BooleanPhantomStrategy`)
在交互调整工具体位置或切换布尔模式时，`BooleanPhantomStrategy` 为目标体与工具体分配颜色编码的半透明幻影材质：
* **Difference（差集）**：工具体显示为**红色**半透明幻影（直观标识将被切除的体积）。
* **Intersect（交集）**：工具体显示为**绿色**半透明幻影。
* **Union（并集）**：目标体与工具体显示为**蓝色**半透明幻影。

---

## 3. 拉伸与扫掠运算 (`src/commands/extrude/ExtrudeFactory.ts`)

拉伸运算将 2D 轮廓或现有面沿指定方向延伸生成 3D 实体，底层调用 `c3d.ActionSolid.ExtrusionSolid_async` 或 `ExtrusionResult_async`。

### 3.1 拉伸参数 (`ExtrudeParams`)
| 参数 | 说明 |
| :--- | :--- |
| `distance1` / `distance2` | 负方向与正方向的拉伸距离 |
| `race1` / `race2` | 两端的拔模斜角（Rake Angle） |
| `thickness1` / `thickness2` | 薄壁拉伸时的双侧壁厚（继承自 `SweptParams`） |

### 3.2 三类输入源工厂与布尔联合拉伸
1. **`CurveExtrudeFactory`**：沿指定方向拉伸 3D 空间曲线。
2. **`RegionExtrudeFactory`**：提取 `PlaneInstance<Region>` 的所在平面法向作为默认拉伸方向生成实体。
3. **`FaceExtrudeFactory`**：提取目标 `Face` 的曲面法向；若存在所属父级 `Solid`，自动联合执行布尔加厚或切割。
4. **`PossiblyBooleanExtrudeFactory` & `MultiBooleanExtrudeFactory`**：
   * 组合 `AbstractExtrudeFactory`（或 `MultiExtrudeFactory`）与 `MultiBooleanFactory`。
   * 允许用户在单次拉伸拖拽过程中直接与相交的现有实体进行 **Union（合并）**、**Difference（切穿挖孔）** 或 **Intersect（交集）**，是直接建模最核心的高效工作流之一。
