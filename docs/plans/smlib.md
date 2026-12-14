# C3D 替换为 SMLib（usd-brep）几何引擎详细设计与开发计划

> **目标**：将 Crane3D 当前依赖的闭源/授权受限的 C3D 内核（`c3d.node`），渐进式替换为 `vendor/usd-brep` 中的开源几何内核 **SMLib**（Apache-2.0），并解耦应用层与底层几何引擎的强绑定。
>
> **核心原则**：按 **数据分析 → 接口分析 → 功能分析** 的路线推进；**禁止**直接按 C3D 的 136 个类 1:1 仿写 SMLib 包装，而是先整理数据结构与内核抽象层，再分阶段替换实现与测试。

---

## 一、思路可行性评估

**总体结论：思路可行，但需调整“针对 C3D 封装写 SMLib 封装”的边界。**

- **可行性基础**：
  - `vendor/usd-brep` 内的 `SMLib` + `SM_API` 是完整的 NURBS + 解析曲面 BRep 实体造型内核，支持基础体素、曲线/曲面、拉伸/旋转/扫掠/放样、布尔、圆角/倒角、抽壳/偏移、修剪/缝合、求交/最近点查询以及三角化（`SmApiTessellate`）。
  - `SmPolyBrep` 的网格元素保留了指向原始 BRep 的反查指针（`SmPolyFace::GetOriginalFace()`、`SmPolyEdge::GetOriginalEdgeuse()`、`SmPolyVertex::GetOriginalVertex()`），能够支撑 Crane3D 按面/按边分组渲染与拓扑选中的核心交互模型。
  - 自研 `smlib.node`（N-API）可直接采用 V8 托管 `ArrayBuffer` + `memcpy`，顺带彻底解决当前阻塞 Electron 升级的 `External buffers are not allowed` 问题（详见 `TODO.md`）。
- **必须修正的前提**：
  - 当前 `src/` 中 296 个 TS/TSX 文件有 **97 个文件**直接引用了 **136 个 `c3d.*` 符号**（其中 7 个文件甚至直接 `import` 了 `build/Release/c3d.node`）。C3D 与 SMLib 在对象所有权、并发模型、拓扑命名和直接建模能力上存在本质差异，如果试图保留 C3D 风格接口让 SMLib 去兼容，会产生极高适配成本和隐蔽 Bug。
  - 正确姿势是：**先在 `src/kernel/` 建立引擎无关的抽象门面（Kernel Facade）和数据契约，将现有代码重构到抽象层上，再接入 SMLib 实现。**

---

## 二、核心遗漏与风险分析（按 数据 → 接口 → 功能）

### 1. 数据分析：数据结构、生命周期与持久化差异
| 维度 | C3D 现状 | SMLib (`usd-brep`) 特性 | 遗漏点与风险 |
|---|---|---|---|
| **核心实体层次** | 统一继承 `MbItem`（`Solid` / `SpaceInstance` / `PlaneInstance`）+ `Placement3D` 局部坐标系 | `SmBrep`、`SmCurve`、`SmSurface`、`SmPolyBrep` 分离，无 `PlaneInstance` / `Region` 包装 | 需要在适配层定义统一的 `KernelItem`（Solid / Curve / Sheet-Region），统一管理局部坐标系与二维草图平面 |
| **所有权与变异语义** | 引用计数（`AddRef`/`DeleteItem`）+ `CopyMode`，多数操作返回新对象 | `SM_API` 严格区分 **Pure**（新建）、**Consumes**（布尔等操作会消耗输入句柄）、**Mutates**（倒角/切割/变换原地修改输入） | **高风险**：Undo/Redo（`History.ts` / `GeometryMemento`）会长期持有旧状态引用；调用 `Consumes`/`Mutates` 前若不显式 `SmApiBrepCopy`，会导致悬垂指针或历史快照被原地污染 |
| **拓扑命名与稳定 ID** | 深度依赖 `SNameMaker`、`SimpleName`（`GetNameHash()`）、`SolidCopier`（`SolidDuplicate` 面 ID 映射） | 无 C3D 式的拓扑哈希命名器；仅提供拓扑指针/索引及 `SmTrackTopologyChanges` | **高风险**：影响 `SelectionDatabase`、增量面缓存（`FaceCacheMeshCreator`）和 Undo 选中恢复；需在内核封装层建立稳定 ID 分配机制，初期应先关闭/降级面级增量缓存 |
| **三角化与射线拾取** | `Grid` 自带三角网，[VisualModelRaycasting.ts](../../src/visual_model/VisualModelRaycasting.ts) 直接调用 `c3d.MeshGrid.LineGridIntersect` | `SmApiTessellate` 输出 `SmPolyBrep`，可按 `GetOriginalFace` / `GetOriginalEdgeuse` 组装 `MeshBuffer`/`EdgeBuffer` | 射线拾取需迁移到 Three.js 网格拾取（或 BVH / `SmPolyBrep` 求交）；另需规避 `KNOWN_ISSUES.md` 中的网格缺陷（圆角邻面法向翻转、球极细长三角、多截面蒙皮弦高偏差） |
| **序列化格式** | `.plasticity` 使用 `Chunkifier` 打包 JSON + `c3d.Writer` 二进制块 | 支持原生 `.smb`（`SmApiRead/WriteBrepFromFile`）与 OpenUSD `BrepArray`（`SM_API_USD`） | 无法直接读取历史 `.c3d` 二进制块；需升级 `.plasticity` 文档版本（v2 嵌入 `.smb` 或 USD 数据块），并明确是否需要旧文档迁移策略 |
| **内存与 Electron V8 笼** | 旧 `c3d.node` 用外部 `ArrayBuffer`，导致 Electron 21+ 崩溃 | 新建 N-API 模块完全可控 | **必须硬性约定**：所有 N-API 返回的 TypedArray/ArrayBuffer 一律在 V8 堆内分配并拷贝，禁止使用 `napi_create_external_arraybuffer` |

### 2. 接口分析：耦合面、并发模型与构建链差异
- **并发与线程安全（最关键的架构盲区）**：
  - C3D 大量使用 `*_async`、`Mutex.EnterParallelRegion()`、`ParallelMeshCreator`（多线程按面并发三角化）和 `SolidPool`（后台线程预拷贝）。
  - SMLib 官方源码注释（`source/SM_API/inc/SmApiGeneral.h`）明确指出：**`SM_API` 默认共享无锁的进程全局 `SmContext`（`SmApiGetOrCreateContext()`），其遍历标记计数器未加锁，单进程内多线程并发调用不安全；并发粒度必须是独立进程（Worker Process）而非线程。**
  - **应对**：禁止在 N-API 中直接用 `Napi::AsyncWorker` 并发调用多个 `SmApi*`；初期采用“单线程串行执行队列”封装所有内核调用，后续若交互预览或网格化卡顿，再通过独立子进程（Node `child_process` / Electron `utilityProcess`）扩展并行度。
- **代码耦合收口**：
  - 必须先消除 7 个文件绕过 `src/kernel/kernel.ts` 直连 `c3d.node` 的问题（`Clipboard.ts`、`MeshCreator.ts`、`SolidCopier.ts`、`Conversion.ts`、`VisualModelBuilder.ts`、`renderer.ts`、`kernel.ts`），以及 `lib/c3d/enums.ts` 裸枚举值的全局扩散。
- **构建链集成风险**：
  - `vendor/usd-brep` 采用 `premake5` + `repo.bat`/Packman（Windows 默认要求 VS MSVC v142 工具集，且全量构建包含 OpenUSD/Python）。
  - **应对**：将 SMLib 构建与 Electron 打包解耦——先独立编出纯 C++ 的 `SMLib` + `SM_API` 库产物（先不强绑 OpenUSD/Python），再通过轻量 CMake / `binding.gyp` 编出 `smlib.node` 供 Crane3D 加载。

### 3. 功能分析：命令覆盖度与能力缺口
对照 `src/commands/`（30+ 命令目录）与 `SM_API` 导出接口，功能分为三个梯队：

1. **高匹配（可直接映射）**：
   - 基础体素：`box`、`sphere`、`cylinder` → `SmApiPrimitives.h`（`SmApiCreateBox` / `Sphere` / `Cylinder`）
   - 曲线与草图：`line`、`arc`、`circle`、`ellipse`、`rect`、`polygon`、`spiral`、`curve`（插值/逼近/偏移/投影）→ `SmApiCurves.h`
   - 特征建模：`extrude`（`SmApiCreateLinearSweep` / `TaperExtrude`）、`evolution`（`RotationalSweep` / `PipeSweep` / `CurveSweep`）、`loft`（`SmApiCreateSkin`）、`boolean`（`SmApiBooleanUnion/Subtract/Intersect` / `SmApiCut`）、`fillet`（`SmApiCircularFillet` / `SmApiChamferFillet` / `VariableRadiusFillet`）、`thin-solid`（`SmApiShellBrepFull` / `SmApiOffsetBrepFull`，需处理 `KNOWN_ISSUES.md` 中部分失败边界）、`translate` / `mirror` / `array` / `duplicate`
   - 辅助查询：吸附（`snaps`）与相交查询 → `SmApiQueries.h`、`SmApiIntersectors.h`
2. **中/高风险缺口（SMLib 缺少直接对应 API，需组合或自研）**：
   - **直接建模（`modifyface`：`FaceModifiedSolid`、`EdgeModifiedSolid`、`DraftSolid`）**：Plasticity 的核心特色（推拉/移动/旋转/删除面并自动重构相邻面）。SMLib 仅有 `SmApiRemoveFillet`、`SmApiOffsetBrepFull` 和 `SmApiCreateDraftSweep`，**缺乏通用的 Direct Modeling 引擎**，需分梯队交付。
   - **2D 区域自动提取（`region`：`ActionRegion.GetCorrectRegions`）与轮廓编辑（`modify_contour`、`multiline`、`character-curve`）**：需在封装层或 TS 层补齐平面曲线求交建图（Planar Graph Face Extraction）、2D 轮廓倒角及参数方程曲线采样。
   - **组合替代项**：`hole`（`HoleSolid` / 槽口）改用草图扫掠 + 布尔差集；`extend`（`ExtensionShell`）与 `BridgeCurve`（G1/G2 连续桥接）需用 SMLib 底层曲线/曲面构造补齐。
3. **CAD 文件导入导出缺口（`ImporterExporter.ts`）**：
   - 现支持 `STEP / IGES / SAT / X_T / X_B`；**SMLib 原生仅支持 `.smb` 与 USD（`.usd/.usda/.usdc`）**。
   - 如需保留 `STEP / IGES` 导入导出，后续需单独引入独立进程转换器（复用 `vendor/usd-brep/source/OCCT_BREP_IMPORT` 与 `OCCT_BREP_EXPORT`）。

---

## 三、总体目标架构设计

### 1. 五层解耦架构

整个迁移过程采用**双内核可切换架构（Dual-Backend Architecture）**，在过渡期允许通过配置或环境变量（`CRANE_KERNEL=c3d | smlib`）在 C3D 与 SMLib 之间切换，支撑功能逐命令迁移和双引擎差分回归测试。

```text
+-------------------------------------------------------------------------------+
| 1. 交互与命令层 (src/commands/*, src/command/*, src/components/*)               |
|    GeometryFactory / Gizmo / ObjectPicker / PointPicker / CommandExecutor     |
+---------------------------------------+---------------------------------------+
                                        | 仅依赖引擎无关契约
+---------------------------------------v---------------------------------------+
| 2. 编辑器领域层 (src/editor/*, src/selection/*, src/visual_model/*)            |
|    GeometryDatabase / History / SelectionDatabase / SnapManager / VisualModel |
+---------------------------------------+---------------------------------------+
                                        | 调用统一抽象门面 IKernel
+---------------------------------------v---------------------------------------+
| 3. 内核抽象与类型契约层 (src/kernel/)                                           |
|    IKernel / KernelTypes / TopologyId / KernelMeshData / KernelError / Queue  |
+-------------------+---------------------------------------+-------------------+
                    | (过渡期兼容/差分对比)                    | (目标生产后端)
+-------------------v-------------------+   +---------------v-------------------+
| 4a. C3dKernelAdapter                  |   | 4b. SmlibKernelAdapter            |
|     src/kernel/adapters/c3d/          |   |     src/kernel/adapters/smlib/    |
|     封装历史 c3d.node（逐步淘汰）        |   |     串行队列 + 写时拷贝 + ID 追踪    |
+-------------------+-------------------+   +---------------+-------------------+
                    |                                       | N-API (V8 托管内存)
+-------------------v-------------------+   +---------------v-------------------+
| 5a. build/Release/c3d.node            |   | 5b. build/Release/smlib.node      |
|     (旧版闭源二进制，Phase 4 移除)      |   |     native/smlib/ (C++17 N-API)   |
|                                       |   |     静态链接 SMLib + SM_API        |
+---------------------------------------+   +-----------------------------------+
```

### 2. 目标目录结构规划

```text
plasticity/
├── native/
│   └── smlib/                          # 新增：独立 N-API 原生绑定工程
│       ├── CMakeLists.txt              # 纯 C++ 构建 SMLib + SM_API + smlib.node（剥离 OpenUSD/Python）
│       ├── src/
│       │   ├── addon.cc                # N-API 模块入口与 SmContext 单次初始化
│       │   ├── handle_table.h/.cc      # 世代标签句柄表（防悬垂指针/重复释放）
│       │   ├── ownership_guard.h       # RAII 守卫与 Consumes/Mutates 写时拷贝包装
│       │   ├── topology_id.h/.cc       # 基于 SmAttribute / SmCopyBrepMap / SmTrackTopologyChanges 的稳定 ID
│       │   ├── error_mapper.h/.cc      # SmApiStatus -> 结构化 KernelError 映射
│       │   ├── tessellator.h/.cc       # SmApiTessellate -> SmPolyBrep -> V8 ArrayBuffer 网格提取
│       │   ├── ops_primitives.cc       # Box / Sphere / Cylinder / Cone / Torus / Plane
│       │   ├── ops_curves.cc           # Line / Arc / Circle / Ellipse / Spline / Offset / Project
│       │   ├── ops_solids.cc           # Sweep / Revolve / Loft / Boolean / Cut / Fillet / Shell
│       │   ├── ops_queries.cc          # ClosestPoint / Intersect / FaceEdgeInfo / BBox / MassProps
│       │   └── ops_io.cc               # .smb 读写（内存/临时文件桥接）
│       └── tests/                      # 纯 C++ 单元测试（脱离 Electron 直接跑几何与内存泄漏测试）
├── src/
│   └── kernel/
│       ├── index.ts                    # 统一内核入口（导出 getKernel() 与所有抽象类型）
│       ├── types.ts                    # 引擎无关数据结构（Handle / TopologyId / MeshData / Error / Enums）
│       ├── interfaces.ts               # IKernel 拆分门面（Primitives / Curves / Solids / Queries / Tessellation / IO）
│       ├── queue.ts                    # 单线程串行执行队列 + 预览防抖/取消令牌（Latest-Wins）
│       ├── geometry2d/                 # 纯 TS/混合算法：2D 平面曲线求交建图与封闭区域提取（DCEL）
│       └── adapters/
│           ├── c3d/                    # 过渡期 C3D 适配实现（用于双引擎 A/B 契约对比）
│           └── smlib/                  # 目标 SMLib 适配实现（调用 smlib.node）
├── tools/
│   └── cad-converter/                  # Phase 3 可选：独立进程 OCCT 转换 CLI（STEP/IGES <-> SMB/USD）
└── __tests__/
    └── kernel/
        └── contract/                   # 参数化内核契约测试（同时对 C3D 与 SMLib 跑差分验证）
```

---

## 四、核心子系统详细设计

### 1. C++ 纯内核构建链与 N-API 模块设计（`native/smlib/`）

#### 1.1 剥离 OpenUSD/Python 的轻量 CMake 构建
`vendor/usd-brep` 默认的 `repo.bat` / `premake5` 会拉取 Packman、OpenUSD 和 Python 依赖。对于 Crane3D 内核替换，**仅需编译两个纯 C++ 目标**：
1. **`SMLib`**（静态库）：源码位于 `vendor/usd-brep/source/SMLib/src`，头文件位于 `vendor/usd-brep/source/SMLib/inc`（包含 NURBS、Radial-Edge 拓扑、布尔、圆角、抽壳、三角化等全部核心算法）。
2. **`SM_API`**（静态库）：源码位于 `vendor/usd-brep/source/SM_API/src`，头文件位于 `vendor/usd-brep/source/SM_API/inc`（14 个高层 API 头文件：`SmApiGeneral.h`、`SmApiPrimitives.h`、`SmApiCurves.h`、`SmApiSurfaces.h`、`SmApiTrimmedSurfaces.h`、`SmApiBrep.h`、`SmApiFillets.h`、`SmApiHeal.h`、`SmApiIntersectors.h`、`SmApiQueries.h`、`SmApiPolygons.h`、`SmApiTessellationParams.h`、`SmApiImportExport.h`、`SmApiTypes.h`）。
3. **`smlib.node`**（N-API 动态库）：通过 `cmake-js`（或独立 `cmake --build` 产物 + `node-addon-api` 头文件）编译，静态链接 `SM_API` 与 `SMLib`，输出到 `build/Release/smlib.node`。

**编译约定**：
- Windows：使用 VS 2022（兼容当前环境），运行时库统一 `/MD`（与 Node.js / Electron 匹配），定义 `NAPI_VERSION=8`、`NODE_ADDON_API_DISABLE_CPP_EXCEPTIONS=0`（内部捕获所有 C++ 异常转换为 JS `Error`，防止进程崩溃）。
- 导出符号宏：静态链接 `SM_API` 时覆写 `SMAPI_EXPORT` 为空（避免 `dllimport`/`dllexport` 冲突），或按动态库方式随 `smlib.node` 同目录分发 `SM_API.dll` / `SMLib.dll` 并配置 `webpack.renderer.config.js` 的 `CopyPlugin`。**优先采用静态库直链到单一 `smlib.node`**，减少 DLL 路径与分发复杂度。
- 跨平台：同一份 `native/smlib/CMakeLists.txt` 同时支持 Windows（MSVC）、Linux（GCC/Clang `-fPIC`）、macOS（AppleClang arm64/x64），使 CI 三平台均能自动编出对应平台的 `smlib.node`。

#### 1.2 句柄表与内存安全模型（HandleTable & Copy-on-Write）
为彻底解决 `SM_API` 原始指针的所有权陷阱（**Pure / Consumes / Mutates**）与 JS GC / Undo 历史快照的生命周期冲突，C++ 层采用 **不透明世代句柄（Generational Handle）+ 不可变语义包装**：

```cpp
// native/smlib/src/handle_table.h
enum class HandleKind : uint8_t { Brep = 1, Curve = 2, Surface = 3, PolyBrep = 4 };

struct KernelHandle {
    uint32_t index;       // 槽位索引
    uint32_t generation;  // 世代号，每次释放递增，杜绝悬垂句柄误用
    HandleKind kind;
};
```

- **强制写时拷贝（Copy-on-Write）**：
  - 所有对外暴露的 `smlib.node` 建模接口在语义上均为 **不可变函数（Immutable）**：输入句柄永远不被原地修改或销毁，操作成功时返回**新句柄**，失败时原句柄保持完好。
  - 在 C++ 实现内部，凡调用 `SM_API` 的 `Mutates` 或 `Consumes` 接口（如 `SmApiBooleanUnion/Subtract/Intersect`、`SmApiCircularFillet`、`SmApiChamferFillet`、`SmApiHealBrep`、`SmApiTrimProjectParallel`），**强制先通过 `SmApiBrepCopy` 克隆工作副本**，操作失败时立即析构临时副本；只有显式传入 `consumeInputs: true`（仅限内部临时链式管道优化）时才允许原地消耗。
- **确定性释放 + GC 兜底**：
  - `History.ts` 中的 `GeometryMemento` 持有句柄引用计数（TS 侧 `HandleRef` 包装，通过 `retain()` / `release()` 跟踪存活实体与历史栈引用）；当实体既不在当前场景又被历史栈淘汰时，主动调用 `native.disposeHandle(handle)` 立即释放 C++ `SmBrep` 内存。
  - 同时为 JS 包装对象注册 `FinalizationRegistry` 作为兜底，防止异常路径导致的原生内存泄漏。

#### 1.3 V8 托管内存硬性规范（解除 Electron 升级阻塞）
`TODO.md` 中记录的旧版 `c3d.node` 阻塞点是 `napi_create_external_arraybuffer`。`smlib.node` 严格遵守以下红线：

```cpp
// 唯一允许的二进制缓冲区返回模式（V8 托管堆分配 + memcpy）
Napi::ArrayBuffer CreateManagedBuffer(Napi::Env env, const void* src, size_t byteLength) {
    auto buf = Napi::ArrayBuffer::New(env, byteLength);
    if (byteLength > 0 && src != nullptr) {
        std::memcpy(buf.Data(), src, byteLength);
    }
    return buf;
}
```
- 所有顶点坐标（`Float32Array`）、法线（`Float32Array`）、索引（`Uint32Array`）、边折线点（`Float32Array`）与 `.smb` 序列化字节流（`Uint8Array`）一律经 `CreateManagedBuffer` 返回。
- 由此可在 Phase 4 无痛将 `electron` 从 `^19.1.9` 升级至 `^35.x` LTS。

#### 1.4 结构化错误契约（`SmApiStatus` → `KernelError`）
不直接向外抛出裸数字错误码，所有 N-API 调用统一返回结构化结果对象：

```ts
export type KernelErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_HANDLE'
  | 'NON_MANIFOLD_TOPOLOGY'
  | 'BOOLEAN_FAILED'
  | 'FILLET_FAILED'
  | 'SHELL_FAILED'
  | 'TESSELLATION_FAILED'
  | 'IO_ERROR'
  | 'CANCELLED'
  | 'INTERNAL_ERROR';

export interface KernelError {
  code: KernelErrorCode;
  smStatus?: number;         // 原始 SmApiStatus
  operation: string;         // 触发操作名（如 'booleanSubtract', 'filletEdges'）
  message: string;           // 人类可读与诊断日志
  failingTopologyIds?: number[]; // 失败关联的 faceId / edgeId（辅助高亮提示与 Agent 诊断）
}
```

---

### 2. 并发与交互调度设计（单线程队列 + 最新优先防抖）

鉴于 `SmApiGetOrCreateContext()` 的单进程全局非线程安全限制，彻底移除 C3D 的 `Mutex.EnterParallelRegion()`、`*_async` 多线程 worker 和 `SolidPool` 后台线程预拷贝：

1. **Phase 0–2（单线程串行队列 `KernelExecutionQueue`）**：
   - 所有对 `smlib.node` 的调用统一经由 `KernelExecutionQueue` 串行排入微任务/宏任务队列，确保任意时刻仅有一个 `SmApi*` 调用在执行。
   - **交互式 Gizmo 拖拽优化（Latest-Wins Coalescing）**：在 `GeometryFactory.update()` 拖动参数（如拉伸高度、圆角半径）时，每个预览任务携带 `channelId`（例如 `'preview:extrude'`）；若队列中已有同一 `channelId` 的待执行任务，直接丢弃旧任务、仅保留最新参数任务，避免鼠标快速拖动导致队列堆积。
   - **分级三角化（LOD）**：拖拽预览阶段自动使用低精度 `TessellationQuality = 'preview'`（较大弦高/角度容差），松手提交（`commit()`）时切换至 `'standard'` 精细三角化。
2. **Phase 3 按需扩展（独立 Worker 进程池，非线程）**：
   - 仅当实测复杂布尔或大模型网格化阻塞主渲染帧率（单次 > 80ms）时，引入 Electron `utilityProcess`（独立 OS 进程，各自拥有独立的 `SmContext`），通过 `.smb` 二进制缓冲传递输入/输出，实现真正安全的多核并行，**严禁在单进程内用 `worker_threads` 并发调 SMLib**。

---

### 3. 统一数据模型与稳定拓扑命名（Topology Naming）

Plasticity 的选中系统（`SelectionDatabase`）、面级高亮（`VisualModel`）、撤销选中恢复（`History`）高度依赖每个 `Face` / `Edge` / `Vertex` 在建模生命周期中拥有稳定的整型标识（原 C3D 的 `SimpleName` / `GetNameHash()`）。

#### 3.1 稳定拓扑 ID 机制设计（`native/smlib/src/topology_id.cc`）
采用 **三层 ID 保障机制**：
1. **属性持久化（`SmAttribute`）**：
   - 在 `native/smlib` 定义轻量级自定义属性类 `CraneTopologyIdAttr : public SmAttribute`（携带 `uint32_t topoId`），附加在每个 `SmFace`、`SmEdge`、`SmVertex` 上；每个 `SmBrep` 内维护单调递增计数器 `nextTopoId`。
   - 新建基元（Box/Sphere/Cylinder/Sweep）时按确定性顺序（如 Box 的 6 个标准面顺序 `+Z, -Z, +X, -X, +Y, -Y`）分配初始 ID。
2. **拷贝与建模传播（`SmCopyBrepMap` & `SmTrackTopologyChanges`）**：
   - 执行 `SmApiBrepCopy` 时，利用 `SmCopyBrepMap`（`SmCopyBrepMap.h`）将源 `SmFace`/`SmEdge` 的 `topoId` 1:1 复制到目标副本。
   - 执行布尔、切割、圆角、抽壳前，启用 `SmTrackTopologyChanges`（`SmTrackTopologyChanges.h`），操作完成后遍历变更记录：
     - **未修改/直接继承的实体**：保留原 `topoId`。
     - **被分裂的实体（Split）**：主子面继承原 `topoId`（或分配新 ID 并在 `TopologyChangeMap` 中记录 `parentId -> childIds[]`），供 `SelectionDatabase` 更新映射。
     - **新生成的实体（Created，如圆角过渡面）**：分配新的唯一 `topoId`。
3. **几何指纹兜底（Geometric Fallback）**：
   - 若某些 `SM_API` 算子未完整填充 `SmTrackTopologyChanges`，对未标记 ID 的实体计算确定性几何签名（`surfaceType + quantizedCentroid(1e-3) + quantizedArea(1e-3)`），并与操作前拓扑表做匹配或稳定哈希，避免同一模型重新计算时 ID 剧烈抖动。

#### 3.2 统一实体与网格数据契约（`src/kernel/types.ts`）

```ts
export type KernelEntityKind = 'solid' | 'sheet' | 'curve' | 'region';

export interface KernelEntityHandle {
  readonly id: number;          // 原生 HandleTable index
  readonly generation: number;  // 原生世代号
  readonly kind: KernelEntityKind;
}

export interface FaceMeshChunk {
  readonly faceId: number;      // 对应原 C3D SimpleName / model.Id()
  readonly positions: Float32Array;  // xyz * N (V8 托管)
  readonly normals: Float32Array;    // nxnynz * N (V8 托管)
  readonly indices: Uint32Array;     // 三角形索引 (V8 托管)
  readonly boundingBox: [number, number, number, number, number, number];
}

export interface EdgePolylineChunk {
  readonly edgeId: number;
  readonly positions: Float32Array;  // 折线顶点序列 xyz * M (V8 托管)
  readonly startVertexId: number;
  readonly endVertexId: number;
}

export interface KernelMeshData {
  readonly faces: FaceMeshChunk[];
  readonly edges: EdgePolylineChunk[];
  readonly vertices: Array<{ vertexId: number; position: [number, number, number] }>;
}

export interface KernelFaceInfo {
  readonly faceId: number;
  readonly surfaceType: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'nurbs' | 'other';
  readonly area: number;
  readonly centroid: [number, number, number];
  readonly normalAtCentroid: [number, number, number];
  readonly isPlanar: boolean;
  readonly planeOrigin?: [number, number, number];
  readonly planeNormal?: [number, number, number];
  readonly adjacentEdgeIds: number[];
}

export interface KernelEdgeInfo {
  readonly edgeId: number;
  readonly curveType: 'line' | 'circle' | 'arc' | 'ellipse' | 'nurbs' | 'other';
  readonly length: number;
  readonly isClosed: boolean;
  readonly startPoint: [number, number, number];
  readonly endPoint: [number, number, number];
  readonly midpoint: [number, number, number];
  readonly adjacentFaceIds: number[];
}
```

---

### 4. 三角化管线、网格缓存与射线拾取改造

#### 4.1 `SmApiTessellate` 网格提取与 `KNOWN_ISSUES.md` 防护（`native/smlib/src/tessellator.cc`）
1. **调用路径**：对 `SmBrep` 调用 `SmApiTessellate`（参数由 `SmApiTessellationParams.h` 控制）生成临时 `SmPolyBrep`，提取完成后立即销毁 `SmPolyBrep` 避免内存驻留。
2. **按面/按边分组**：
   - 遍历 `SmPolyBrep` 中的所有 `SmPolyFace`，通过 `GetOriginalFace()` 反查其 `SmFace*` 并读取 `topoId`，将三角形顶点、法线、索引聚合进对应的 `FaceMeshChunk`。
   - 遍历所有 `SmPolyEdge`，通过 `GetOriginalEdgeuse()` → `GetEdge()` 反查 `SmEdge*` 并读取 `topoId`，组装 `EdgePolylineChunk`（供 `VisualModelBuilder` 构造 `LineSegments2`）。
3. **针对 `vendor/usd-brep/KNOWN_ISSUES.md` 的内置防护**：
   - **圆角邻面法向翻转防护**：对每个三角形计算几何叉乘法向并与 `SmFace` 解析法向（考虑 `SmFaceuse` 朝向标志）做点积校验；若整体反向，自动翻转三角形绕序与顶点法线。
   - **球面/圆锥极点退化防护**：过滤面积小于 $10^{-12}$ 的退化三角形；限制最大最小角度参数，避免球极产生极端细长三角影响 Three.js 拾取与法线插值。
   - **多截面蒙皮（Skin/Loft）弦高防护**：对 NURBS 自由曲面默认收紧 `chordHeightTolerance` 与 `normalAngleTolerance`（Preview: `angle=20°`，Standard: `angle=8°`）。

#### 4.2 `MeshCreator.ts` 与 `VisualModelRaycasting.ts` 解耦
- **`MeshCreator.ts`**：
  - 将 `MeshLike` 中的 `c3d.MeshBuffer` / `c3d.EdgeBuffer` 替换为 `KernelMeshData`（`FaceMeshChunk` / `EdgePolylineChunk`）。
  - Phase 1–2 停用依赖 C3D 内部 `SolidDuplicate` 拓扑映射的 `FaceCacheMeshCreator` 与 `ParallelMeshCreator`，改为 `CachedSerialMeshCreator`（以 `(handle.id, handle.generation, quality)` 为 Key 的 LRU 缓存）。
- **`VisualModelRaycasting.ts` & `VisualModelBoxcasting.ts`**：
  - 彻底移除对 `c3d.MeshGrid.LineGridIntersect` 的直接调用。
  - 面/边/实体拾取统一改为 **Three.js `Raycaster` 对 `VisualModel` 渲染网格求交**（中大型装配体可按需引入 `three-mesh-bvh` 保持 <1ms 拾取延迟）；仅当需要精确几何吸附（如圆心、切点、精确法向）时，用拾取到的 `faceId` / `edgeId` + 粗略命中点回查 `kernel.queries.closestPointOnFace/Edge()` 获取双精度解析解。

---

### 5. 内核抽象门面接口设计（`src/kernel/interfaces.ts`）

将内核能力拆分为 7 个正交子接口，避免单体上帝类：

| 子接口 | 核心方法 | SMLib 对应底层头文件/API |
|---|---|---|
| **`IKernelLifecycle`** | `init()`, `dispose()`, `clone(h)`, `transform(h, mat4)`, `getBoundingBox(h)`, `getTopology(h)`, `validate(h)` | `SmApiGeneral.h`, `SmApiBrep.h` (`SmApiBrepCopy`, `SmApiTransformBrep`, `SmApiHealBrep`) |
| **`IKernelPrimitives`** | `createBox()`, `createSphere()`, `createCylinder()`, `createCone()`, `createTorus()`, `createPlaneSheet()` | `SmApiPrimitives.h` (`SmApiCreateBox`, `SmApiCreateSphere`, `SmApiCreateCylinder`, `SmApiCreateCone`, `SmApiCreateTorus`, `SmApiCreatePlane`) |
| **`IKernelCurves`** | `createLine()`, `createArc()`, `createCircle()`, `createEllipse()`, `createRectangle()`, `createPolygon()`, `createSpline()`, `createSpiral()`, `offsetCurve()`, `projectCurve()`, `joinCurves()`, `evaluateCurve()` | `SmApiCurves.h`, `NL_Spiral.h`, `SmOffsetCurve.h`, `SmProjectedCurve.h` |
| **`IKernelSolids`** | `extrude()`, `revolve()`, `sweep()`, `loft()`, `booleanUnion()`, `booleanSubtract()`, `booleanIntersect()`, `cut()`, `filletEdges()`, `chamferEdges()`, `variableFillet()`, `shell()`, `offsetBrep()`, `mirror()`, `stitch()` | `SmApiBrep.h`, `SmApiFillets.h`, `SmApiTrimmedSurfaces.h`, `SmStitch.h` |
| **`IKernelQueries`** | `getFaceInfo()`, `getEdgeInfo()`, `closestPointOnCurve()`, `closestPointOnFace()`, `intersectCurves()`, `intersectCurveBrep()`, `evaluateSurface()`, `classifyPoint()`, `computeMassProperties()` | `SmApiQueries.h`, `SmApiIntersectors.h`, `SmApiSurfaces.h` |
| **`IKernelTessellation`** | `tessellate(handle, quality)`, `sampleCurve(handle, tol)` | `SmApiBrep.h` (`SmApiTessellate`), `SmApiTessellationParams.h`, `SmPoly.h` |
| **`IKernelIO`** | `serializeToSmb(handles)`, `deserializeFromSmb(buffer)`, `exportUsd()`, `importUsd()` | `SmApiImportExport.h` (`SmApiWriteBrepToFile`, `SmApiReadBrepFromFile`), `SM_API_USD` |

---

### 6. 核心缺口专项技术方案

#### 6.1 2D 草图区域提取（替代 `ActionRegion.GetCorrectRegions`）
Plasticity 的 `PlanarCurveDatabase` + `RegionManager` 会在共面曲线相交时自动识别封闭区域并高亮供拉伸。SMLib 无现成的一键区域提取 API，需在 `src/kernel/geometry2d/PlanarRegionExtractor.ts` 实现确定性平面图算法：
1. **共面分组**：按平面法向（归一化且统一符号）与原点距离（容差 `1e-4`）将场景中的平面曲线分桶。
2. **求交打断**：对同平面内的曲线对，通过包围盒粗筛后调用 `kernel.queries.intersectCurves()` 求交点参数，按参数将每条曲线切分为互不相交的原子弧段（Half-Edge 段）。
3. **DCEL 平面图建面**：
   - 将顶点量化合并（容差 `1e-5`），去除悬挂边（度数 $\le 1$ 的自由端点递归剪枝）。
   - 在每个顶点处按切线极角对出边排序，沿“左转最小角”规则追踪所有最小封闭环（Minimal Cycles）。
   - 计算每个环的有向面积（区分外环 CCW 与内孔 CW）并通过点在多边形内测试构建外环-内孔嵌套树。
4. **生成可拉伸 Sheet BRep**：将每个外环及其内孔曲线传给 `SmApiTrimSurfaceWith3dCurves` 构造精确的平面裁剪曲面 `SmBrep`（`kind: 'region'`），直接喂给 `extrude` 命令。

#### 6.2 直接建模（`modifyface`）分梯队实现策略
| 梯队 | 覆盖命令/能力 | 实现方案 | 目标阶段 |
|---|---|---|---|
| **Tier 1（原生直通）** | 删除圆角、等距偏移面、抽壳、拔模拉伸 | 直接调用 `SmApiRemoveFillet`、`SmApiOffsetBrepFull`、`SmApiShellBrepFull`、`SmApiCreateDraftSweep` | Phase 2 / 3 |
| **Tier 2（构造替代）** | 推拉平面（Push/Pull Face） | 提取目标平面的边界环，沿法向执行 `SmApiCreateLinearSweep` 生成增量体，正向与原实体 `SmApiBooleanUnion`、负向 `SmApiBooleanSubtract` | Phase 3 |
| **Tier 3（局部重构）** | 任意曲面移动/旋转/删除面并自动延伸重修剪相邻面 | 基于 `SmSurfaceIntersector` + `SmTrimmingTools` + `SmStitch` 自研局部邻面延伸求交与拓扑缝合引擎（作为长期研发专项，不阻塞 C3D 替换收口） | Phase 4+ |

#### 6.3 文档持久化 v2（`PlasticityDocument.ts` & `Chunkifier.ts`）
- 升级 `.plasticity` 存档格式为 **v2**（保留文件扩展名，通过 JSON 元数据中的 `schemaVersion: 2` 和 `kernel: 'smlib'` 区分）：
  - 几何块：每个持久化实体写入独立二进制 `.smb` Chunk（通过 `SmApiWriteBrepToFile` 写入 `TempDir` 或内存流封装读取为 `Uint8Array`），并附带该实体的 `topologyIdTable` JSON 映射，保证重新打开文档后拓扑 ID 一致。
  - 元数据块：完整复用现有 `Nodes`、`Groups`、`LayerManager`、`MaterialDatabase`、`Empties`、`Images` 序列化结构。
  - 旧文档（v1 C3D 二进制）兼容策略：检测 `schemaVersion === 1` 时，若运行在 C3D 模式则正常加载；若运行在纯 SMLib 模式则提示用户通过历史版本或转换工具导出 STEP/USD 再导入。

#### 6.4 外部 CAD 格式转换（STEP / IGES）
- **原生支持（进程内）**：`.smb`、`.obj`、`.stl`（直接从 `KernelMeshData` 导出），以及按需启用的 `.usd`/`.usda`/`.usdc`。
- **STEP / IGES 支持（独立进程 CLI）**：
  - 将 `vendor/usd-brep/source/OCCT_BREP_IMPORT` 与 `OCCT_BREP_EXPORT` 编译为独立可执行程序 `crane-cad-converter(.exe)`（避免把 OCCT 庞大依赖直接链接进主进程）。
  - `ImporterExporter.ts` 在导入/导出 `.step`/`.stp`/`.igs`/`.iges` 时，通过 `child_process.execFile` 调用该 CLI 完成 `STEP/IGES <-> SMB/USD` 转换，再由 `smlib.node` 读入场景。

---

## 五、详细开发计划与里程碑排期（WBS）

按 1～2 名熟悉 C++ 与 TypeScript 的工程师节奏估算，总周期约 **14～18 周**，划分为 5 个阶段、13 个可独立验收的里程碑（Milestone）。

### Phase 0：SMLib 独立构建链与 N-API 最小闭环（第 1～2 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M0.1 纯 C++ 构建打通** | 1. 编写 `native/smlib/CMakeLists.txt`，直接收集 `vendor/usd-brep/source/SMLib/src` 与 `SM_API/src` 编为静态库（不依赖 Packman / OpenUSD / Python）。<br>2. 在 `package.json` 增加 `build:smlib` 脚本。<br>3. 解决 Windows MSVC 2022 下的宏定义、警告与 `/MD` 运行时一致性。 | 本地 Windows 成功编译 `SMLib.lib` + `SM_API.lib`；零 OpenUSD/Python 依赖；生成最小 C++ 控制台验证程序创建 Box 并三角化成功。 |
| **M0.2 `smlib.node` 原型与安全基座** | 1. 实现 `native/smlib/src/addon.cc`、`handle_table.h/.cc`、`ownership_guard.h`、`error_mapper.h/.cc`、`tessellator.h/.cc`。<br>2. 暴露 4 个首批 N-API 函数：`initContext()`、`createBox()`、`tessellate()`、`disposeHandle()`。<br>3. 全部 Buffer 走 V8 托管 `ArrayBuffer::New + memcpy`。 | Node.js v22 与 Electron 渲染进程均能无报错 `require('build/Release/smlib.node')`；调用 `createBox` + `tessellate` 返回 6 个 `FaceMeshChunk` 与 12 个 `EdgePolylineChunk`；连续循环创建/销毁 10,000 次无内存增长。 |

---

### Phase 1：应用层解耦与内核抽象层落地（第 3～5 周）

> **原则**：本阶段业务功能仍由 `C3dKernelAdapter` 驱动，**确保每次提交后应用都能正常编译启动、零功能回退**。

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M1.1 收口直连 `c3d.node` 与建立契约** | 1. 编写 `src/kernel/types.ts`、`src/kernel/interfaces.ts`、`src/kernel/queue.ts`、`src/kernel/index.ts`。<br>2. 消除 7 处绕过 `src/kernel/kernel.ts` 直连 `build/Release/c3d.node` 的导入：`Clipboard.ts`、`MeshCreator.ts`、`SolidCopier.ts`、`Conversion.ts`、`VisualModelBuilder.ts`、`renderer.ts`、`kernel.ts`。<br>3. 将 `lib/c3d/enums.ts` 映射收口至 `src/kernel/types.ts` 中立枚举。 | `grep -r "build/Release/c3d.node" src/` 仅命中 `src/kernel/adapters/c3d/`；`yarn exec tsc --noEmit` 与 `yarn lint` 全绿。 |
| **M1.2 编辑器核心与渲染拾取解耦** | 1. 重构 `MeshCreator.ts` 与 `VisualModelBuilder.ts` 消费中立 `KernelMeshData`。<br>2. 重构 `VisualModelRaycasting.ts` 与 `VisualModelBoxcasting.ts`，用 Three.js 网格求交替代 `c3d.MeshGrid.LineGridIntersect`。<br>3. 重构 `GeometryDatabase.ts`、`History.ts`、`SelectionDatabase.ts`、`VisualModel.ts`，将强依赖 C3D `MbSolid`/`SimpleName` 切换为 `KernelEntityHandle` + `topoId`。 | Electron 启动后可正常建模、选中面/边/实体、框选、撤销/重做；`VisualModelRaycasting.ts` 零 `c3d` 引用。 |
| **M1.3 测试基座与契约测试框架** | 1. 解除 `__tests__/console.ts` 对 `c3d.node` 与 `license-key.json` 的全局强制加载，支持纯逻辑单测离线运行。<br>2. 建立 `__tests__/kernel/contract/` 参数化测试框架（覆盖基元、曲线、拉伸、布尔、查询、三角化），先在 `C3dKernelAdapter` 上跑通作为基准真值。 | 无 `license-key.json` 时 `yarn test __tests__/kernel/` 可正常运行；CI 接入内核契约测试。 |

---

### Phase 2：SMLib 核心适配与 MVP 建模闭环（第 6～10 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M2.1 拓扑 ID、曲线与基元算子** | 1. 实现 `native/smlib/src/topology_id.h/.cc`（`SmAttribute` + `SmCopyBrepMap` + `SmTrackTopologyChanges`）。<br>2. 实现 `ops_primitives.cc`（Box/Sphere/Cylinder/Cone/Torus/Plane）与 `ops_curves.cc`（Line/Arc/Circle/Ellipse/Rect/Polygon/Spline/Offset/Project）。<br>3. 实现 `src/kernel/adapters/smlib/` 对应 TS 适配与 `KernelExecutionQueue`。 | `CRANE_KERNEL=smlib` 下，契约测试中全部基元与曲线用例通过；与 C3D 对比包围盒、体积/长度误差 $< 10^{-5}$。 |
| **M2.2 核心实体特征与布尔** | 1. 实现 `ops_solids.cc` 中的 `extrude`（`SmApiCreateLinearSweep`）、`revolve`（`RotationalSweep`）、`booleanUnion/Subtract/Intersect`、`cut`、`mirror`、`transform`。<br>2. 严格落实 `Consumes`/`Mutates` 前的 `SmApiBrepCopy` 写时拷贝保护。<br>3. 实现 `ops_queries.cc`（`getFaceInfo`、`getEdgeInfo`、`closestPoint*`、`intersectCurves`、`intersectCurveBrep`），打通 `SnapManager.ts` 基础吸附（端点、中点、圆心、面/边最近点）。 | 在 `CRANE_KERNEL=smlib` 下启动 Crane3D，可交互完成：画线/矩形/圆 → 建 Box/Sphere/Cylinder → 拉伸/旋转 → 布尔并/差/交 → 移动/旋转/缩放/镜像 → 吸附对齐 → 选面/选边 → Undo/Redo。 |
| **M2.3 文档持久化 v2 与 MVP 验收** | 1. 实现 `ops_io.cc`（`.smb` 读写）并在 `PlasticityDocument.ts` / `Chunkifier.ts` 落地 v2 存档格式与自动备份（`Backup.ts`）。<br>2. 迁移 MVP 对应命令（`box`/`sphere`/`cylinder`/`line`/`rect`/`circle`/`arc`/`curve`/`extrude`/`boolean`/`translate`/`mirror`/`duplicate`/`delete`）到 `IKernel` 接口并跑通对应 `__tests__/commands/`。 | 脱离 `c3d.node` 与 `license-key.json`，在纯 SMLib 模式下跑通 **创建 → 布尔编辑 → 撤销重做 → 保存 `.plasticity` → 重启打开** 完整用户闭环。 |

---

### Phase 3：进阶建模命令与缺口专项攻关（第 11～15 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M3.1 进阶特征算子（圆角/放样/扫掠/抽壳）** | 1. 在 `ops_solids.cc` 实现 `filletEdges`（`SmApiCircularFillet`）、`chamferEdges`（`SmApiChamferFillet`）、`variableFillet`、`loft`（`SmApiCreateSkin`）、`sweep`（`PipeSweep`/`CurveSweep`）、`shell`（`SmApiShellBrepFull`）、`offsetBrep`（`SmApiOffsetBrepFull`）。<br>2. 在 `tessellator.cc` 补齐 `KNOWN_ISSUES.md` 防护（法向校正、极点退化过滤、蒙皮弦高收紧）。<br>3. 组合实现 `hole`（草图扫掠 + 布尔差集）与 `array`（克隆 + 批量变换）。 | `fillet`、`loft`、`evolution`、`thin-solid`、`hole`、`array`、`spiral` 命令在 SMLib 下通过交互验证与单测；已知失败边界能返回结构化 `KernelError` 且不破坏原实体。 |
| **M3.2 2D 草图区域提取与轮廓编辑** | 1. 实现 `src/kernel/geometry2d/PlanarRegionExtractor.ts`（平面曲线求交打断 → DCEL 最小环提取 → 外环/内孔嵌套 → `SmApiTrimSurfaceWith3dCurves`）。<br>2. 接入 `PlanarCurveDatabase.ts`、`CrossPointDatabase.ts`、`RegionManager.ts`、`ContourManager.ts`。<br>3. 迁移 `region`、`modify_contour`、`multiline`、`character-curve`、`extend`、`rebuild` 命令。 | 任意交叉共面直线/圆弧/样条均可自动生成可点击高亮的封闭区域，支持含内孔区域的直接拉伸与轮廓倒角。 |
| **M3.3 直接建模（Tier 1/2）与 CAD 格式交换** | 1. `modifyface` 交付 Tier 1（删除圆角、面偏移、拔模）与 Tier 2（推拉平面 = 轮廓拉伸 + 布尔）。<br>2. 接入 `ImporterExporter.ts`：支持 `.smb` / `.obj` / `.stl` 原生导入导出；按需启用 `SM_API_USD` 支持 `.usd`。<br>3. 独立编译 `tools/cad-converter/`（封装 `OCCT_BREP_IMPORT`/`OCCT_BREP_EXPORT` CLI）恢复 `.step`/`.iges` 转换能力。 | 典型机械零件可完成 STEP 导入 → 布尔/圆角/推拉面编辑 → STEP/OBJ/USD 导出闭环；若出现交互卡顿则启用 Electron `utilityProcess` 后台进程池分担重型算子。 |

---

### Phase 4：全量清理 C3D 与 Electron 35+ 现代化收尾（第 16～18 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M4.1 全量回归、内存与性能验证** | 1. 将剩余 `__tests__/` 迁移至 `SmlibKernelAdapter`，补充内存泄漏测试（`MemoryManagement.test.ts`：1000 次复杂布尔+撤销周期 RSS 稳定）与性能基准（`Performance.test.ts`）。<br>2. 移除 `C3dKernelAdapter` 及双内核切换开关。 | 全套单元测试、内存测试与性能基准通过。 |
| **M4.2 彻底清理 C3D 资产并升级 Electron** | 1. 删除 `build/Release/c3d.*`、`build/Release/*.dll`（MSVC 运行库按需保留或由安装器提供）、`lib/c3d/`、`generate/`、`license-key.json` 相关代码。<br>2. 解除 `TODO.md` 阻塞：将 `electron` 从 `^19.1.9` 升级至 `^35.x` LTS，验证 `smlib.node` 在 V8 Memory Cage 下零崩溃。<br>3. 更新 `.github/workflows/ci.yml`：三平台（Windows / Linux / macOS）编译 `smlib.node`、运行全量 `lint` / `tsc` / `jest` 并执行 `yarn package`。 | 仓库零 C3D 闭源残留；Electron 35+ 在 Windows/Linux/macOS 上完整构建、打包、运行与建模全通过。 |

---

## 六、测试、验证与质量门禁策略

### 1. 四层验证金字塔
1. **L1 C++ 原生单元测试（`native/smlib/tests/`）**：
   - 使用 Catch2 / GoogleTest 直接测试 `HandleTable` 世代校验、Copy-on-Write 隔离性、`SmTrackTopologyChanges` ID 传播、法向翻转修复以及 ASan/Valgrind 内存泄漏检查。
2. **L2 双内核差分契约测试（`__tests__/kernel/contract/`）**：
   - Phase 1–3 期间，同一份契约测试用例同时在 `CRANE_KERNEL=c3d` 与 `CRANE_KERNEL=smlib` 上执行，自动比对：
     - 几何不变量：体积（误差 `< 1e-4`）、表面积（误差 `< 1e-4`）、包围盒（误差 `< 1e-5`）。
     - 拓扑不变量：面数、边数、闭实体欧拉示性数检查（$V - E + F = 2(S - G)$）。
     - 不可变性与 Undo 安全性：对实体 A 执行布尔/圆角产生 B 后，校验 A 的几何与拓扑 ID 未发生任何变化。
3. **L3 编辑器与渲染集成测试**：
   - 验证 `VisualModelBuilder` 生成的 `BufferGeometry` 顶点/法线有效性（无 `NaN`/零法线）、`VisualModelRaycasting` 射线命中精度、`SelectionDatabase` 拓扑 ID 映射以及 `History` 多步撤销重做。
4. **L4 跨平台 CI 门禁（`.github/workflows/ci.yml`）**：
   - Phase 0 完成后即在 CI 新增 `build-smlib` Job；Phase 4 切换为主干默认流程，实现三平台从源码编译 `smlib.node` 到 Electron 打包的端到端自动化验证。

---

## 七、关键风险登记册与缓解预案

| 风险项 | 概率 | 影响 | 缓解措施与降级预案 |
|---|---|---|---|
| **SMLib 纯 C++ CMake 剥离工作量超预期**（预编译头/平台宏/隐式依赖） | 中 | 高 | Phase 0.1 设 1 周时间盒（Timebox）；优先参照 `source/SMLib/premake5.lua` 与 `source/SM_API/premake5.lua` 精确还原编译宏和源文件列表；若遇到极少数跨平台编译问题先在 Windows 跑通再补 Linux/macOS。 |
| **复杂布尔/圆角/抽壳鲁棒性弱于 C3D** | 高 | 高 | 1. 严格保持写时拷贝，任何算子失败零副作用回滚；<br>2. 封装 `SmApiHealBrep` 自动修复预处理与后处理；<br>3. 返回包含 `failingTopologyIds` 的结构化错误，在视口高亮问题边/面辅助用户调小半径或排查。 |
| **`KNOWN_ISSUES.md` 网格缺陷导致渲染发黑或拾取错位** | 中 | 中 | 在 `tessellator.cc` 强制执行解析法向一致性校验与退化三角形过滤，建立专项圆角/球面/多截面蒙皮视觉回归测试集。 |
| **单线程串行执行导致复杂模型 Gizmo 拖拽卡顿** | 中 | 中 | 第一层：预览通道 Latest-Wins 丢帧合并 + 低精度 `preview` LOD；第二层（Phase 3 按需）：将重型布尔/网格化卸载到 Electron `utilityProcess` 独立进程池。 |
| **直接建模（`modifyface`）自研周期拉长阻塞主线** | 高 | 中 | 明确分层交付边界：Phase 3 仅要求交付 Tier 1（删圆角/偏移/拔模）+ Tier 2（推拉平面），将通用曲面拓扑重构（Tier 3）独立为 Phase 4 之后的专项里程碑，不阻塞 C3D 剥离与 Electron 35 升级。 |
| **`SmContext` 长期运行内存碎片或对象泄漏** | 中 | 高 | 严禁裸指针越界；每次 `History` 截断和文档 `clear()` 时触发句柄表泄漏审计（Debug 模式下打印未释放句柄计数）；建立 1000 次建模循环内存监控用例。 |
