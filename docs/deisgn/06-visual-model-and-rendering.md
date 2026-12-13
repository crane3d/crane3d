# 06. 可视化模型与 Three.js 渲染管线

## 1. B-Rep 到 Three.js 场景图的映射 (`src/visual_model/`)

C3D 内核中的精确数学曲面无法直接被 GPU 光栅化。`src/visual_model/` 负责在 C3D 拓扑实体与 Three.js `Object3D` 之间建立一对一的可视化代理层：

```text
c3d.Solid (C++ B-Rep)
   │
   ▼  MeshCreator.ts (调用 C3D 离散化 + MeshAddon.cc 批量读取缓冲区)
visual.Solid (Three.js Group)
   ├── visual.Face[]       # 每个 B-Rep 面对应独立的 BufferGeometry 与材质槽，支持单独高亮与射线命中
   ├── visual.CurveEdge[]  # 独立的高精度折线几何体 (Line2 / BufferGeometry)，支持单独选中与加粗渲染
   └── visual.ControlPoint[] # 可选显示的 NURBS 控制点与控制多边形
```

### 1.1 核心构建器
* **`MeshCreator.ts`**：调用 C3D 网格化接口（`CalculateMesh`），控制弦高误差（Sag）与角度容差，生成兼顾曲面平滑度与帧率的三角面片和边折线数据。
* **`VisualModelBuilder.ts` & `RenderedSceneBuilder.ts`**：将离散化后的缓冲区组装为 `VisualModel` 实例，并同步更新场景图节点、图层可见性与材质绑定。

---

## 2. 视口交互与拾取加速 (`GeometryPicker.ts`)

* **`VisualModelRaycasting.ts` & `VisualModelBoxcasting.ts`**：针对 CAD 模型的细长边（`CurveEdge`）与密集控制点实现了屏幕空间像素容差射线检测，解决了标准 Three.js `Raycaster` 难以点中 1px 边线的问题。
* **`GeometryPicker.ts`**：作为 `ViewportSelector` 与底层 `VisualModel` 之间的桥梁，根据当前 `SelectionModeSet` 过滤可命中图层并返回标准化的拓扑命中结果。

---

## 3. 视口组件与着色后处理 (`src/components/viewport/`)

`<plasticity-viewport>` 封装了完整的 WebGL 渲染循环与相机控制器：

* **相机与导航**：支持透视/正交切换、聚焦选中物体（Focus）、构造平面自动对齐，以及多款主流软件的鼠标/触控板旋转平移映射（`OrbitMode`）。
* **着色模式与光影**：
  * 内置多套工作室 **MatCap** 贴图（`src/img/matcap/`）用于快速检查曲面高光连续性（Zebra / 斑马纹效果）。
  * 支持 **HDRI** 环境光照（`src/img/hdri/`）与 PBR 物理材质渲染。
* **轮廓高亮后处理 (`OutlinePass.js`)**：
  * 对当前选中的 `Solid`、`Face`、`CurveEdge` 进行屏幕空间边缘检测与发光描边渲染，确保复杂遮挡下仍能清晰辨识选区轮廓。
  * **兼容提示**：`OutlinePass.js` 与 `Viewport.tsx` 深度依赖 Three.js `0.140.0` 的 `sRGBEncoding`、`PlaneBufferGeometry` 与 `GammaCorrectionShader`，升级 Three.js 时需同步迁移着色器接口。
