# 04. 视口系统与渲染管线 (Viewport & Rendering Pipeline)

> 对齐 DeepWiki 章节：`Viewport System`, `Rendering Pipeline`  
> 核心源码：`src/components/viewport/Viewport.tsx`, `src/visual_model/VisualModel.ts`, `src/visual_model/RenderedSceneBuilder.ts`, `src/visual_model/VisualModelRaycasting.ts`

---

## 1. 视口架构 (`src/components/viewport/Viewport.tsx`)

`<plasticity-viewport>` 自定义元素封装了 `Viewport` 核心类，负责 WebGL 渲染、相机控制、构造平面管理与多路输入分发：

```mermaid
classDiagram
    class Viewport {
        -THREE.Scene scene
        -THREE.Scene phantomsScene
        -THREE.Scene helpersScene
        -ProxyCamera camera
        -OrbitControls navigationControls
        -EffectComposer composer
        -ViewportControlMultiplexer multiplexer
        -ViewportSelector selector
        -ViewportPointControl points
        -ConstructionPlaneGenerator cplanes
        +render()
        +togglePerspective()
        +toggleXRay()
        +toggleEdges()
        +toggleFaces()
        +toggleOverlays()
        +focus()
    }
```

### 1.1 多场景分层与输入多路复用
* **三层渲染场景**：
  * `scene`：正式几何体（实体、曲线、面域、辅助空物体）。
  * `phantomsScene`：命令执行期间的半透明预览体（Phantoms）。
  * `helpersScene`：3D Gizmo 操纵器、捕捉指示器、网格与坐标轴辅助线。
* **`ViewportControlMultiplexer`**：统一接收 DOM 指针与滚轮事件，按当前操作上下文在 **`OrbitControls`**（相机轨道导航）、**`ViewportSelector`**（点击/框选拾取）与 **`ViewportPointControl`**（控制点直接拖拽）之间路由事件。
* **`ProxyCamera`**：无缝代理透视相机（`PerspectiveCamera`）与正交相机（`OrthographicCamera`），支持一键视图对齐（前/右/顶视图）与选中聚焦（`focus`）。

---

## 2. 后处理渲染管线 (`EffectComposer`)

`Viewport.render()` 通过 Three.js `EffectComposer` 按固定通道顺序合成最终画面：

```mermaid
flowchart LR
    A["1. Main Scene Pass<br>(主几何场景)"] --> B["2. Hover Outline Pass<br>(悬停轮廓描边)"]
    B --> C["3. Selection Outline Pass<br>(选中轮廓描边)"]
    C --> D["4. Phantoms Pass<br>(半透明幻影预览)"]
    D --> E["5. Helpers Pass<br>(3D Gizmo 与网格)"]
    E --> F["6. Navigator Pass<br>(右上角视图导航球)"]
    F --> G["7. Gamma Correction Pass<br>(Gamma 色彩校正)"]
```

> **版本兼容约束**：`OutlinePass.js` 与 `Viewport.tsx` 深度依赖 Three.js `0.140.0` 的 `sRGBEncoding`、`PlaneBufferGeometry` 与 `GammaCorrectionShader`，升级 Three.js 前需完整迁移这些着色器接口。

---

## 3. 可视化模型与多级细节 (`VisualModel.ts`)

`VisualModel` 构建了与 C3D 拓扑一一对应的 Three.js 对象层次：

* **`Solid` -> `SolidLOD` (`THREE.LOD`)**：
  * 包含 `high`（高细节）与 `low`（远距低细节）两个 `SolidLevel`。
  * 每个 `SolidLevel` 拆分为 **`FaceGroup`**（合并所有 B-Rep 面的三角网格 `THREE.Mesh`，通过 `GeometryGroup` 区分单个 `visual.Face`）与 **`CurveGroup`**（使用 `LineSegments2` 渲染高精度的 `visual.CurveEdge` 边线与 X-Ray 透视线 `occludedLine`）。
* **`Curve3D` / `Surface` / `Region`**：分别封装空间曲线折线、独立曲面网格与平面区域网格，支持 `slice()` 局部切片预览与 `GeometryGroupUtils.compact()` 缓冲区合并优化。

---

## 4. 材质系统与渲染模式 (`RenderedSceneBuilder.ts` & `MaterialDatabase.ts`)

`RenderedSceneBuilder` 响应选区与模式信号，动态为场景对象切换材质：

| 材质模式 (`MaterialMode`) | 视觉表现说明 |
| :--- | :--- |
| **`matcap`** | 默认模式，使用工作室 MatCap 贴图检查曲面连续性与高光走向 |
| **`colored-matcap`** | 在 MatCap 光照基础上叠加对象自定义颜色 |
| **`colored-silhouette`** | 扁平彩色剪影模式，便于检查整体轮廓比例 |
| **`black-silhouette`** | 纯黑剪影模式，用于评估剪影识别度 |
| **Rendered (Physical)** | 基于物理的 PBR 材质（金属度/粗糙度）与环境光照 |

此外，`MaterialDatabase` 预置了专用高亮材质：选中面（半透明黄色 `face_highlighted`）、悬停面（亮黄色 `face_hovered`）、未选中边线（蓝色 `line_unselected`）、选中边线（加粗黄色 `line_selected`）以及紫/黄色控制点材质。

---

## 5. CAD 专用射线检测与优先级排序 (`VisualModelRaycasting.ts` & `GeometryPicker.ts`)

标准 Three.js `Raycaster` 难以准确点选 1px 宽度的空间边线或微小顶点。`VisualModelRaycasting.ts` 为各拓扑元素重写了 `raycast()`：
* **`ControlPoint.raycast`**：根据相机距离动态调整屏幕空间拾取半径（最高优先级 `1`）。
* **`Curve3D.raycast` & `CurveEdge.raycast`**：引入屏幕像素容差检测细长边线（优先级 `2` 与 `3`）。
* **`Region.raycast` & `Face.raycast`**：基于三角形网格或 C3D 精确求交（优先级 `4` 与 `4.1`）。
* `GeometryPicker` 对命中结果按 **拓扑优先级 + 射线深度** 综合排序，确保在实体表面上也能轻松点选边缘与顶点。
