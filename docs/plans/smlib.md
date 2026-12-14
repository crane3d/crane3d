# C3D 替换为 SMLib（usd-brep）几何引擎详细设计与开发计划（无 C3D 授权版）

> **目标**：将 Crane3D 当前依赖且**因缺少授权码而无法运行**的闭源 C3D 内核（`c3d.node`），替换为 `external/usd-brep` 中的开源几何内核 **SMLib**（Apache-2.0），并解耦应用层与底层几何引擎的强绑定。
>
> **关键前提修正**：当前工作区没有 C3D 授权码（`license-key.json`），`build/Release/c3d.node` 在运行时无法执行几何算子，**不存在双内核 A/B 运行对比条件**。因此本计划采用 **SMLib-First 垂直切片（Vertical Slice）策略**：
> - **不实现 `C3dKernelAdapter`**，不投入任何精力维持 C3D 运行时兼容；现有 C3D 调用代码与原 `__tests__/` 仅作为**静态规格参考**；
> - **尽快切断 `c3d.node` 运行时加载**，以 `SmlibKernel` 直接点亮 Electron 渲染与基础建模闭环，顺带**提前解除 `electron@^19.1.9` 的版本锁定**；
> - **以独立客观真值体系替代双内核对比**（解析几何公式真值 + 拓扑水密/欧拉不变量 + 原始 `__tests__/` 业务断言迁移 + `external/usd-brep` 基准模型）。
>
> **目录职责约定**：
> - **`external/`**：存放第三方外部库源码（例如 `external/usd-brep`，在 M0.1 将现有子模块 `vendor/usd-brep` 迁移至此）；
> - **`backends/`**（与 `src/` 平级）：**仅存放纯 C++ 代码**，作为 `smlib.node` 的原生 C++ N-API 封装源码与 CMake 构建目录（`backends/smlib/`）；
> - **`src/kernel/`**：统一承载**全部内核相关的 TypeScript 代码**（引擎无关契约、调度队列、2D 区域算法、SMLib TS 适配层与 MockKernel）。

---

## 一、思路可行性评估

**总体结论：思路可行，且放弃 C3D 双引擎兼容包袱后，整体工程路径更短、风险更可控。**

- **可行性基础**：
  - `external/usd-brep` 内的 `SMLib` + `SM_API` 是完整的 NURBS + 解析曲面 BRep 实体造型内核，支持基础体素、曲线/曲面、拉伸/旋转/扫掠/放样、布尔、圆角/倒角、抽壳/偏移、修剪/缝合、求交/最近点查询以及三角化（`SmApiTessellate`）。
  - `SmPolyBrep` 的网格元素保留了指向原始 BRep 的反查指针（`SmPolyFace::GetOriginalFace()`、`SmPolyEdge::GetOriginalEdgeuse()`、`SmPolyVertex::GetOriginalVertex()`），能够支撑 Crane3D 按面/按边分组渲染与拓扑选中的核心交互模型。
  - 自研 `smlib.node`（位于 `backends/smlib/` 的纯 C++ N-API 封装）采用 V8 托管 `ArrayBuffer` + `memcpy`，彻底解决 `External buffers are not allowed` 问题（见 `TODO.md`），切断 `c3d.node` 后可**在 Phase 1 即升级至 Electron 35+ LTS**，不再被迫停留在 Electron 19。
- **必须坚持的架构原则**：
  - 当前 `src/` 中 296 个 TS/TSX 文件有 **97 个文件**直接引用了 **136 个 `c3d.*` 符号**（其中 7 个文件直接 `import` 了 `build/Release/c3d.node`）。**禁止**按 C3D 的 136 个类 1:1 仿写 SMLib 包装；应保持 `external/`（外部库）→ `backends/`（纯 C++ N-API 封装）→ `src/kernel/`（TS 抽象门面与适配层）的清晰边界，采用**编译隔离桩（Unmigrated Stub）+ 垂直切片逐命令替换**的方式推进，保证每个里程碑都能真正启动 Electron 并交互验收。

---

## 二、核心遗漏与风险分析（按 数据 → 接口 → 功能）

### 1. 数据分析：数据结构、生命周期与持久化差异
| 维度 | C3D 现状（仅静态参考） | SMLib (`usd-brep`) 特性 | 遗漏点与风险 |
|---|---|---|---|
| **核心实体层次** | 统一继承 `MbItem`（`Solid` / `SpaceInstance` / `PlaneInstance`）+ `Placement3D` 局部坐标系 | `SmBrep`、`SmCurve`、`SmSurface`、`SmPolyBrep` 分离，无 `PlaneInstance` / `Region` 包装 | 需要在适配层定义统一的 `KernelEntityHandle`（`solid` / `sheet` / `curve` / `region`），统一管理局部坐标系与二维草图平面 |
| **所有权与变异语义** | 引用计数（`AddRef`/`DeleteItem`）+ `CopyMode`，多数操作返回新对象 | `SM_API` 严格区分 **Pure**（新建）、**Consumes**（布尔等操作会消耗输入句柄）、**Mutates**（倒角/切割/变换原地修改输入） | **高风险**：Undo/Redo（`History.ts` / `GeometryMemento`）会长期持有旧状态引用；调用 `Consumes`/`Mutates` 前若不显式 `SmApiBrepCopy`，会导致悬垂指针或历史快照被原地污染 |
| **拓扑命名与稳定 ID** | 深度依赖 `SNameMaker`、`SimpleName`（`GetNameHash()`）、`SolidCopier`（`SolidDuplicate` 面 ID 映射） | 无 C3D 式的拓扑哈希命名器；仅提供拓扑指针/索引及 `SmTrackTopologyChanges` | **高风险**：影响 `SelectionDatabase`、增量面缓存（`FaceCacheMeshCreator`）和 Undo 选中恢复；需在 `backends/smlib/` 建立稳定 ID 分配机制，直接移除依赖 C3D 内部机制的 `FaceCacheMeshCreator` |
| **三角化与射线拾取** | `Grid` 自带三角网，[VisualModelRaycasting.ts](../../src/visual_model/VisualModelRaycasting.ts) 直接调用 `c3d.MeshGrid.LineGridIntersect` | `SmApiTessellate` 输出 `SmPolyBrep`，可按 `GetOriginalFace` / `GetOriginalEdgeuse` 组装 `MeshBuffer`/`EdgeBuffer` | 射线拾取需迁移到 Three.js 网格拾取（中大模型可加 BVH）；另需规避 `KNOWN_ISSUES.md` 中的网格缺陷（圆角邻面法向翻转、球极细长三角、多截面蒙皮弦高偏差） |
| **序列化格式** | `.plasticity` 使用 `Chunkifier` 打包 JSON + `c3d.Writer` 二进制块 | 支持原生 `.smb`（`SmApiRead/WriteBrepFromFile`）与 OpenUSD `BrepArray`（`SM_API_USD`） | 无法读取历史 v1 `.c3d` 二进制块；直接落地 `.plasticity` 文档 v2（嵌入 `.smb` 数据块 + 拓扑 ID 映射表） |
| **内存与 Electron V8 笼** | 旧 `c3d.node` 用外部 `ArrayBuffer`，导致 Electron 21+ 崩溃 | 新建 N-API 模块完全可控 | **必须硬性约定**：所有 N-API 返回的 TypedArray/ArrayBuffer 一律在 V8 堆内分配并拷贝，禁止使用 `napi_create_external_arraybuffer` |

### 2. 接口分析：耦合面、并发模型与构建链差异
- **并发与线程安全（最关键的架构约束）**：
  - C3D 大量使用 `*_async`、`Mutex.EnterParallelRegion()`、`ParallelMeshCreator`（多线程按面并发三角化）和 `SolidPool`（后台线程预拷贝）。
  - SMLib 源码注释（`source/SM_API/inc/SmApiGeneral.h`）明确指出：**`SM_API` 默认共享无锁的进程全局 `SmContext`（`SmApiGetOrCreateContext()`），其遍历标记计数器未加锁，单进程内多线程并发调用不安全；并发粒度必须是独立进程（Worker Process）而非线程。**
  - **应对**：禁止在 N-API 中直接用 `Napi::AsyncWorker` 并发调用多个 `SmApi*`；采用“单线程串行执行队列 + 预览通道 Latest-Wins 合并”封装所有内核调用，后续若交互预览或网格化卡顿，再通过独立子进程（Electron `utilityProcess`）扩展并行度。
- **无授权环境下的平滑迁移机制（编译不断、运行可见）**：
  - 因 `c3d.node` 不可用，不能采用“先全部抽象完再切实现”的大爆炸重构（期间数周无法启动软件验收）。
  - **应对**：在 Phase 1 立即引入 `src/kernel/smlib/` 接管主干底座，同时对尚未迁移的旧命令模块保留 `src/kernel/legacy-c3d-stub.ts`（仅维持类型编译通过，运行时若用户点击未迁移命令则给出清晰 Toast 提示“该命令正在迁移至 SMLib”而不崩溃），使应用从 **第 4 周起即可脱离 C3D 正常启动并逐命令验收**。
- **构建链集成风险**：
  - `external/usd-brep` 默认采用 `premake5` + `repo.bat`/Packman（拉取 OpenUSD/Python 且默认绑定旧工具集）。
  - **应对**：在 `backends/smlib/CMakeLists.txt` 中直接编译 `external/usd-brep` 内的纯 C++ `SMLib` + `SM_API` 静态库并链接至单一 `build/Release/smlib.node`，完全不依赖 Packman / OpenUSD / Python。

### 3. 功能分析：命令覆盖度与能力缺口
对照 `src/commands/`（30+ 命令目录）与 `SM_API` 导出接口，功能分为三个梯队：

1. **高匹配（可直接映射）**：
   - 基础体素：`box`、`sphere`、`cylinder` → `SmApiPrimitives.h`（`SmApiCreateBox` / `Sphere` / `Cylinder`）
   - 曲线与草图：`line`、`arc`、`circle`、`ellipse`、`rect`、`polygon`、`spiral`、`curve`（插值/逼近/偏移/投影）→ `SmApiCurves.h`
   - 特征建模：`extrude`（`SmApiCreateLinearSweep` / `TaperExtrude`）、`evolution`（`RotationalSweep` / `PipeSweep` / `CurveSweep`）、`loft`（`SmApiCreateSkin`）、`boolean`（`SmApiBooleanUnion/Subtract/Intersect` / `SmApiCut`）、`fillet`（`SmApiCircularFillet` / `SmApiChamferFillet` / `VariableRadiusFillet`）、`thin-solid`（`SmApiShellBrepFull` / `SmApiOffsetBrepFull`）、`translate` / `mirror` / `array` / `duplicate`
   - 辅助查询：吸附（`snaps`）与相交查询 → `SmApiQueries.h`、`SmApiIntersectors.h`
2. **中/高风险缺口（SMLib 缺少直接对应 API，需组合或自研）**：
   - **直接建模（`modifyface`：`FaceModifiedSolid`、`EdgeModifiedSolid`、`DraftSolid`）**：SMLib 仅有 `SmApiRemoveFillet`、`SmApiOffsetBrepFull` 和 `SmApiCreateDraftSweep`，缺乏通用 Direct Modeling 引擎，按 Tier 1/2/3 分层交付。
   - **2D 区域自动提取（`region`：`ActionRegion.GetCorrectRegions`）与轮廓编辑（`modify_contour`、`multiline`、`character-curve`）**：需在 `src/kernel/geometry2d/` 实现平面曲线求交建图（DCEL 最小环提取）+ 平面裁剪曲面构造。
   - **组合替代项**：`hole` 改用草图扫掠 + 布尔差集；`extend` 与 `BridgeCurve` 用 SMLib 底层曲线/曲面构造补齐。
3. **CAD 文件导入导出缺口（`ImporterExporter.ts`）**：
   - SMLib 原生支持 `.smb` 与 USD（`.usd/.usda/.usdc`），外加网格导出 `.obj`/`.stl`；
   - 如需保留 `STEP / IGES` 导入导出，通过独立进程 CLI 封装 `external/usd-brep/source/OCCT_BREP_IMPORT` 与 `OCCT_BREP_EXPORT`。

---

## 三、总体目标架构设计（SMLib-First 单内核架构）

### 1. 五层架构与语言边界

```text
+-------------------------------------------------------------------------------+
| 1. 交互与命令层 (src/commands/*, src/command/*, src/components/*)       [TS]   |
|    - 已迁移命令: 直接调用 IKernel（可运行、可交互、有单测）                       |
|    - 未迁移命令(Phase 1~3 过渡): 暂指向 legacy-c3d-stub（保持 tsc 通过，逐步清零）|
+---------------------------------------+---------------------------------------+
                                        | 仅依赖引擎无关契约
+---------------------------------------v---------------------------------------+
| 2. 编辑器领域层 (src/editor/*, src/selection/*, src/visual_model/*)     [TS]   |
|    GeometryDatabase / History / SelectionDatabase / SnapManager / VisualModel |
+---------------------------------------+---------------------------------------+
                                        | 调用统一抽象门面 IKernel
+---------------------------------------v---------------------------------------+
| 3. 内核抽象与 TS 适配层 (src/kernel/)                                   [TS]   |
|    - 契约与调度: types.ts / interfaces.ts / queue.ts / geometry2d/             |
|    - SMLib 适配: src/kernel/smlib/ (HandleRef / 类型转换 / 加载 smlib.node)    |
|    - 测试桩:     src/kernel/mock/ (MockKernel) & legacy-c3d-stub.ts            |
+---------------------------------------+---------------------------------------+
                                        | N-API (V8 托管内存)
+---------------------------------------v---------------------------------------+
| 4. 纯 C++ 后端封装层 (backends/smlib/ -> build/Release/smlib.node)     [C++]  |
|    HandleTable + Copy-on-Write + TopologyId + Tessellator + CMakeLists.txt    |
+---------------------------------------+---------------------------------------+
                                        | 静态链接
+---------------------------------------v---------------------------------------+
| 5. 外部库层 (external/usd-brep/)                                   [外部 C++] |
|    第三方几何内核源码：SMLib + SM_API（零修改或最小补丁）                         |
+-------------------------------------------------------------------------------+
```

### 2. 目标目录结构规划

```text
plasticity/
├── external/                           # 外部库目录：存放第三方原生外部库源码
│   └── usd-brep/                       # SMLib + SM_API 外部几何内核（M0.1 由 vendor/usd-brep 迁移至此）
├── backends/                           # 与 src/ 平级：纯 C++ 后端封装源码目录（仅包含 C++ 代码）
│   └── smlib/                          # smlib.node 的 C++ N-API 封装工程
│       ├── CMakeLists.txt              # 纯 C++ 构建 external/usd-brep 中的 SMLib + SM_API + smlib.node（剥离 OpenUSD/Python）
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
│       └── tests/                      # 纯 C++ 单元测试（解析真值 + 拓扑水密 + 内存泄漏检测）
├── src/
│   └── kernel/                         # 全部内核相关的 TypeScript 代码统一保留在 src/kernel/ 下
│       ├── index.ts                    # 统一内核入口（导出 getKernel() 与所有抽象类型）
│       ├── types.ts                    # 引擎无关数据结构（Handle / TopologyId / MeshData / Error / Enums）
│       ├── interfaces.ts               # IKernel 拆分门面（7 个正交子接口）
│       ├── queue.ts                    # 单线程串行执行队列 + 预览防抖/取消令牌（Latest-Wins）
│       ├── geometry2d/                 # 2D 平面曲线求交建图与封闭区域提取（DCEL）
│       ├── legacy-c3d-stub.ts          # 过渡期编译隔离桩（Phase 4 彻底删除）
│       ├── smlib/                      # SMLib 的 TypeScript 适配实现（调用 build/Release/smlib.node）
│       │   ├── index.ts                # SmlibKernel 组装入口与工厂函数
│       │   ├── binding.ts              # build/Release/smlib.node 原生加载与底层 N-API 类型声明
│       │   ├── handle-ref.ts           # HandleRef 引用计数与 FinalizationRegistry 兜底释放
│       │   ├── primitives.ts           # IKernelPrimitives 适配实现
│       │   ├── curves.ts               # IKernelCurves 适配实现
│       │   ├── solids.ts               # IKernelSolids 适配实现
│       │   ├── queries.ts              # IKernelQueries 适配实现
│       │   ├── tessellation.ts         # IKernelTessellation 适配实现
│       │   └── io.ts                   # IKernelIO 适配实现（.smb / USD）
│       └── mock/                       # 纯内存 MockKernel：支撑无原生依赖的 UI/状态机单测
├── tools/
│   └── cad-converter/                  # Phase 3 可选：独立进程 OCCT 转换 CLI（STEP/IGES <-> SMB/USD）
└── __tests__/
    └── kernel/
        ├── analytical/                 # 解析几何真值测试（体积/表面积/包围盒/欧拉公式）
        ├── invariants/                 # 拓扑水密性、法向一致性、Copy-on-Write、ID 稳定性测试
        └── fixtures/                   # 基于 external/usd-brep/TestFilesSmb 的回归用例
```

**目录边界与工具链隔离约定**：
- **`external/` 只放外部库**：第三方源码（`external/usd-brep`）与自研代码完全物理隔离，便于跟踪上游同步和许可证合规审计。
- **`backends/` 纯 C++ 零 TS 混杂**：`backends/smlib/` 仅包含 C++ 源码、CMake 脚本与 C++ 单测，不参与 `tsconfig.json` / Webpack / ESLint 编译，构建产物统一输出至 `build/Release/smlib.node`。
- **`src/kernel/` 收口全部 TS 代码**：所有 TypeScript 契约、调度、2D 算法与 SMLib TS 适配层（`src/kernel/smlib/`）均留在 `src/` 内，天然复用现有 `tsconfig.json`、Webpack、Jest 与 ESLint 配置，无需额外跨目录路径映射；同时约束 `src/kernel/smlib/` 不得反向引用 `src/editor/`、`src/commands/`、`src/components/`。

---

## 四、核心子系统详细设计

### 1. C++ 纯内核构建链与 N-API 模块设计（`backends/smlib/`）

#### 1.1 剥离 OpenUSD/Python 的轻量 CMake 构建
仅编译 `external/usd-brep` 中的两个纯 C++ 核心库，彻底跳过 Packman、OpenUSD 和 Python：
1. **`SMLib`**（静态库）：`external/usd-brep/source/SMLib/src` + `inc`。
2. **`SM_API`**（静态库）：`external/usd-brep/source/SM_API/src` + `inc`（14 个高层 API 头文件）。
3. **`smlib.node`**（N-API 动态库）：由 `backends/smlib/CMakeLists.txt` 通过 `cmake-js` 或独立 CMake + `node-addon-api` 编译，静态链接 `SM_API` 与 `SMLib`，输出 `build/Release/smlib.node`。

**编译约定**：
- Windows：VS 2022 + `/MD` 运行时（与 Node 22 / Electron 一致），`NAPI_VERSION=8`，捕获全部 C++ 异常转为结构化 JS 错误，严禁未捕获异常导致渲染进程崩溃。
- 符号导出：静态链接时覆写 `SMAPI_EXPORT` 为空，产出单一 `smlib.node`（无需再管理一堆 `.dll`/`.dylib`/`.so` 分发与 `CopyPlugin` 路径问题）。
- 跨平台：同一份 `backends/smlib/CMakeLists.txt` 覆盖 Windows / Linux（`-fPIC`） / macOS（arm64 & x64）。

#### 1.2 句柄表与内存安全模型（HandleTable & Copy-on-Write）
```cpp
// backends/smlib/src/handle_table.h
enum class HandleKind : uint8_t { Brep = 1, Curve = 2, Surface = 3, PolyBrep = 4 };

struct KernelHandle {
    uint32_t index;       // 槽位索引
    uint32_t generation;  // 世代号，每次释放递增，杜绝悬垂句柄误用
    HandleKind kind;
};
```
- **强制写时拷贝（Copy-on-Write）**：所有对外暴露的建模接口语义均为**不可变（Immutable）**。C++ 内部在调用任何 `Consumes`/`Mutates` 类 `SM_API`（如 `SmApiBoolean*`、`SmApiCircularFillet`、`SmApiChamferFillet`、`SmApiHealBrep`）前，强制先通过 `SmApiBrepCopy` 克隆工作副本；操作失败时立即析构副本，确保原实体与 `History.ts` 快照绝对完好。
- **确定性释放 + GC 兜底**：`src/kernel/smlib/handle-ref.ts` 通过 `HandleRef`（`retain()` / `release()`）联动 `GeometryDatabase` 与 `History` 栈，超出生命周期立即调用 `disposeHandle()`，同时用 `FinalizationRegistry` 兜底。

#### 1.3 V8 托管内存硬性规范（支持 Electron 35+ LTS）
```cpp
Napi::ArrayBuffer CreateManagedBuffer(Napi::Env env, const void* src, size_t byteLength) {
    auto buf = Napi::ArrayBuffer::New(env, byteLength);
    if (byteLength > 0 && src != nullptr) {
        std::memcpy(buf.Data(), src, byteLength);
    }
    return buf;
}
```
所有顶点坐标、法线、索引、边折线与 `.smb` 字节流一律经 `CreateManagedBuffer` 返回，彻底杜绝 `napi_create_external_arraybuffer`。

#### 1.4 结构化错误契约（`SmApiStatus` → `KernelError`）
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
  | 'NOT_YET_MIGRATED'
  | 'CANCELLED'
  | 'INTERNAL_ERROR';

export interface KernelError {
  code: KernelErrorCode;
  smStatus?: number;
  operation: string;
  message: string;
  failingTopologyIds?: number[];
}
```

---

### 2. 并发与交互调度设计（单线程队列 + 最新优先防抖）

严格遵守 `SmApiGetOrCreateContext()` 的单进程非线程安全约束：
1. **Phase 0–2（单线程串行队列 `KernelExecutionQueue`）**：
   - 所有 `smlib.node` 调用统一经 `src/kernel/smlib/` 排入 `KernelExecutionQueue` 串行调度，移除 C3D 的 `Mutex.EnterParallelRegion()`、`*_async` 多线程 worker 和 `SolidPool`。
   - **Latest-Wins 预览合并**：`GeometryFactory.update()` 拖动 Gizmo 时按 `channelId` 合并任务，丢弃未执行的过期参数帧。
   - **分级 LOD**：拖拽预览使用 `'preview'` 容差，松手提交切换至 `'standard'` 精细容差。
2. **Phase 3 按需扩展（独立进程池，严禁多线程）**：
   - 若复杂模型布尔/三角化阻塞主线程 > 80ms，通过 Electron `utilityProcess` 启动独立 OS 进程（各自持有独立 `SmContext`），以 `.smb` 二进制流通信。

---

### 3. 统一数据模型与稳定拓扑命名（Topology Naming）

#### 3.1 三层稳定拓扑 ID 机制（`backends/smlib/src/topology_id.cc`）
1. **属性持久化（`SmAttribute`）**：定义 `CraneTopologyIdAttr : public SmAttribute`（携带 `uint32_t topoId`），附加在每个 `SmFace` / `SmEdge` / `SmVertex` 上；新建基元按确定性顺序分配初始 ID。
2. **拷贝与建模传播（`SmCopyBrepMap` & `SmTrackTopologyChanges`）**：
   - `SmApiBrepCopy` 时通过 `SmCopyBrepMap` 1:1 透传 `topoId`；
   - 布尔/切割/圆角/抽壳启用 `SmTrackTopologyChanges`，未改实体保留原 ID，分裂实体记录 `parentId -> childIds[]` 映射，新生面（如圆角过渡面）分配新唯一 ID。
3. **几何指纹兜底**：对个别未触发追踪记录的算子，基于 `surfaceType + quantizedCentroid(1e-3) + quantizedArea(1e-3)` 计算稳定指纹匹配前序拓扑。

#### 3.2 统一实体与网格数据契约（`src/kernel/types.ts`）
```ts
export type KernelEntityKind = 'solid' | 'sheet' | 'curve' | 'region';

export interface KernelEntityHandle {
  readonly id: number;
  readonly generation: number;
  readonly kind: KernelEntityKind;
}

export interface FaceMeshChunk {
  readonly faceId: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly boundingBox: [number, number, number, number, number, number];
}

export interface EdgePolylineChunk {
  readonly edgeId: number;
  readonly positions: Float32Array;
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

#### 4.1 `SmApiTessellate` 提取与 `KNOWN_ISSUES.md` 防护（`backends/smlib/src/tessellator.cc`）
- 调用 `SmApiTessellate` 生成临时 `SmPolyBrep`，按 `GetOriginalFace()` / `GetOriginalEdgeuse()` 聚合出 `FaceMeshChunk[]` 与 `EdgePolylineChunk[]`，提取后立即销毁 `SmPolyBrep`。
- **内置缺陷防护**（对应 `external/usd-brep/KNOWN_ISSUES.md`）：
  - **圆角邻面法向翻转校正**：逐三角校验叉乘法向与 `SmFace` 解析法向点积，反向时自动翻转绕序与法线；
  - **球/锥极点退化过滤**：剔除面积 $< 10^{-12}$ 的退化三角形；
  - **蒙皮（Skin/Loft）弦高收紧**：NURBS 自由曲面默认启用更紧的 `chordHeightTolerance` 与 `normalAngleTolerance`（Preview `20°`，Standard `8°`）。

#### 4.2 `MeshCreator.ts` 与 `VisualModelRaycasting.ts` 改造
- `MeshCreator.ts`：停用 `FaceCacheMeshCreator` / `ParallelMeshCreator`，改用基于 `(handle.id, handle.generation, quality)` 的 `CachedSerialMeshCreator`。
- `VisualModelRaycasting.ts` & `VisualModelBoxcasting.ts`：移除 `c3d.MeshGrid.LineGridIntersect`，统一改用 Three.js `Raycaster` 对 `VisualModel` 网格求交（中大模型可加 `three-mesh-bvh`），需要精确吸附时再通过 `faceId`/`edgeId` 回查 `kernel.queries.closestPointOnFace/Edge()`。

---

### 5. 内核抽象门面接口设计（`src/kernel/interfaces.ts`）

| 子接口 | 核心方法 | SMLib 对应底层头文件/API |
|---|---|---|
| **`IKernelLifecycle`** | `init()`, `dispose()`, `clone(h)`, `transform(h, mat4)`, `getBoundingBox(h)`, `getTopology(h)`, `validate(h)` | `SmApiGeneral.h`, `SmApiBrep.h` (`SmApiBrepCopy`, `SmApiTransformBrep`, `SmApiHealBrep`) |
| **`IKernelPrimitives`** | `createBox()`, `createSphere()`, `createCylinder()`, `createCone()`, `createTorus()`, `createPlaneSheet()` | `SmApiPrimitives.h` |
| **`IKernelCurves`** | `createLine()`, `createArc()`, `createCircle()`, `createEllipse()`, `createRectangle()`, `createPolygon()`, `createSpline()`, `createSpiral()`, `offsetCurve()`, `projectCurve()`, `joinCurves()`, `evaluateCurve()` | `SmApiCurves.h`, `NL_Spiral.h`, `SmOffsetCurve.h`, `SmProjectedCurve.h` |
| **`IKernelSolids`** | `extrude()`, `revolve()`, `sweep()`, `loft()`, `booleanUnion()`, `booleanSubtract()`, `booleanIntersect()`, `cut()`, `filletEdges()`, `chamferEdges()`, `variableFillet()`, `shell()`, `offsetBrep()`, `mirror()`, `stitch()` | `SmApiBrep.h`, `SmApiFillets.h`, `SmApiTrimmedSurfaces.h`, `SmStitch.h` |
| **`IKernelQueries`** | `getFaceInfo()`, `getEdgeInfo()`, `closestPointOnCurve()`, `closestPointOnFace()`, `intersectCurves()`, `intersectCurveBrep()`, `evaluateSurface()`, `classifyPoint()`, `computeMassProperties()` | `SmApiQueries.h`, `SmApiIntersectors.h`, `SmApiSurfaces.h` |
| **`IKernelTessellation`** | `tessellate(handle, quality)`, `sampleCurve(handle, tol)` | `SmApiBrep.h` (`SmApiTessellate`), `SmApiTessellationParams.h`, `SmPoly.h` |
| **`IKernelIO`** | `serializeToSmb(handles)`, `deserializeFromSmb(buffer)`, `exportUsd()`, `importUsd()` | `SmApiImportExport.h`, `SM_API_USD` |

---

### 6. 核心缺口专项技术方案

1. **2D 草图区域提取（`src/kernel/geometry2d/PlanarRegionExtractor.ts`）**：
   - 共面曲线分桶 → 包围盒粗筛 + `SmApiIntersectCurves` 打断为原子弧段 → 顶点量化合并与悬挂边剪枝 → DCEL 极角排序追踪最小封闭环 → 有向面积区分外环/内孔并建嵌套树 → 调用 `SmApiTrimSurfaceWith3dCurves` 生成可拉伸的 `region` Sheet BRep。
2. **直接建模（`modifyface`）分梯队交付**：
   - **Tier 1（原生直通）**：删除圆角（`SmApiRemoveFillet`）、偏移面（`SmApiOffsetBrepFull`）、抽壳（`SmApiShellBrepFull`）、拔模拉伸（`SmApiCreateDraftSweep`）；
   - **Tier 2（构造替代）**：推拉平面 = 提取面边界环 → 沿法向 `SmApiCreateLinearSweep` → 与原实体 `SmApiBooleanUnion` / `Subtract`；
   - **Tier 3（后续专项）**：任意曲面移动/旋转/删面并重修剪邻面（基于 `SmSurfaceIntersector` + `SmTrimmingTools` + `SmStitch`），独立演进，不阻塞 C3D 剥离。
3. **文档持久化 v2（`PlasticityDocument.ts` & `Chunkifier.ts`）**：
   - 写入 `schemaVersion: 2`、`kernel: 'smlib'`，每个实体保存 `.smb` 二进制 Chunk 与 `topologyIdTable` JSON 映射，复用现有 `Nodes`/`Groups`/`LayerManager`/`MaterialDatabase` 序列化逻辑。
4. **STEP / IGES 格式交换**：
   - 进程内原生支持 `.smb` / `.obj` / `.stl`（按需启用 `.usd`）；
   - 通过独立进程 CLI `tools/cad-converter/` 封装 `external/usd-brep/source/OCCT_BREP_IMPORT` 与 `OCCT_BREP_EXPORT`，避免 OCCT 污染主进程体积与依赖。

---

## 五、无 C3D 对比条件下的独立验证体系（Independent Ground Truth）

由于 `c3d.node` 无授权码不可运行，建立**四类完全脱离 C3D 的客观正确性真值体系**替代双内核对比：

### 1. 解析几何真值测试（Analytical Oracles，`__tests__/kernel/analytical/`）
使用初等几何与微积分解析公式作为精确真值（无需任何第三方参考内核）：
- **基元解析真值**：
  - Box $(a,b,c)$：$V = abc$，$A = 2(ab+bc+ca)$，6 平面、12 直线边、8 顶点；
  - Cylinder $(r,h)$：$V = \pi r^2 h$，$A = 2\pi r(r+h)$，3 面（2 平面 + 1 圆柱面）；
  - Sphere $(r)$：$V = \frac{4}{3}\pi r^3$，$A = 4\pi r^2$；
  - Torus $(R,r)$：$V = 2\pi^2 R r^2$，$A = 4\pi^2 R r$。
- **特征与布尔解析组合**：
  - 拉伸正多边形 / 含圆孔截面：体积 $= (A_{\text{outer}} - A_{\text{hole}}) \cdot h$；
  - 旋转体（帕普斯-古尔丁定理）：体积 $= 2\pi \bar{r} A_{\text{profile}}$；
  - 布尔解析样例：
    - $10^3$ 正方体减去中心 $4\times 4\times 10$ 方柱通孔：$V = 840$，亏格 $G=1$，欧拉-庞加莱数 $V - E + F = 2(1 - 1) = 0$；
    - 两重叠 $10^3$ 正方体（沿 X 偏移 5）并集 $V = 1500$、交集 $V = 500$、差集 $V = 500$；
  - 抽壳与倒角解析样例：
    - 正方体抽壳（壁厚 $t$，去除顶面）：$V = a^3 - (a-2t)^2(a-t)$；
    - 正方体 12 条边等距倒角 $c$ 或圆角 $r$：按精确体积扣减公式校验（误差 $< 10^{-3}$）。
- **曲线/曲面求值与查询真值**：
  - 圆弧长度 $r\theta$、点到直线/圆/平面/圆柱面解析最近距离、直线-球/平面解析交点坐标与参数精度（误差 $< 10^{-6}$）。

### 2. 拓扑、网格与内存不变量测试（Invariants，`__tests__/kernel/invariants/`）
- **水密性与流形检查**：闭实体所有边恰好被 2 个面使用、无自由边界边、三角化后网格闭合有向体积（Signed Mesh Volume）$> 0$ 且与解析 BRep 体积偏差 $< 1\%$。
- **网格-BRep 贴合度与法向一致性**：抽样三角网格顶点回查 `closestPointOnFace`，最大距离 $\le \text{chordHeightTolerance}$；所有三角形几何法向与解析面法向点积 $> 0$（直接捕获 `KNOWN_ISSUES.md` 法向翻转回归）。
- **不可变性与 Undo 安全性**：对实体 A 执行布尔/圆角/切割得到 B 后，断言 A 的体积、包围盒、面数与全部 `topoId` 零变化。
- **持久化往返不变量（Round-Trip）**：实体 → 序列化 `.smb` → 反序列化恢复后，体积、面数、包围盒、`topoId` 与原实体一致。
- **压力与零泄漏测试**：C++ 侧（ASan/Valgrind）与 Node 侧循环执行 10,000 次 `create → boolean → tessellate → dispose`，确认句柄表活跃计数归零且 RSS 内存平稳。

### 3. 复用两类现成外部资产
- **现有 `__tests__/commands/*.test.ts` 业务真值迁移**：原 Plasticity 测试套件已包含数十个命令的场景前置条件与结果断言（面数、包围盒、选中集、历史回退），直接将它们从 `c3d` 切换至 `IKernel` + `src/kernel/smlib/` 跑通，就是最贴合产品交互的端到端回归集。
- **`external/usd-brep/TestFilesSmb` 基准集**：直接使用上游 SMLib 的 `.smb` 测试模型验证读入、复杂 NURBS 三角化、拾取与查询边界。

### 4. 纯逻辑 `MockKernel`（`src/kernel/mock/`）
为 `CommandExecutor`、`SelectionDatabase`、`History`、`Gizmo`、键位系统等非几何测试提供位于 `src/kernel/mock/` 的纯 TS `MockKernel`，做到无需编译原生模块即可秒级运行逻辑单元测试。

---

## 六、详细开发计划与里程碑排期（SMLib-First 垂直切片，12～16 周）

去掉无意义的 `C3dKernelAdapter` 开发和双引擎维护后，整体周期缩短约 2 周，且**从第 4 周即可在无 C3D 授权的环境下真实运行 Electron 35+ 并交互建模**。

### Phase 0：外部库归口、纯 C++ 构建与 `smlib.node` 原型（第 1～2 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M0.1 外部库归口与纯 C++ 静态库构建** | 1. 将子模块 `vendor/usd-brep` 迁移至外部库目录 `external/usd-brep`（`git mv vendor/usd-brep external/usd-brep` 并同步 `.gitmodules`）。<br>2. 编写 `backends/smlib/CMakeLists.txt`，直接编译 `external/usd-brep/source/SMLib/src` + `SM_API/src` 为静态库（零 Packman/OpenUSD/Python）。<br>3. 在 `package.json` 增加 `build:smlib` 脚本，解决 Windows MSVC 2022（`/MD`）及后续 Linux/macOS 编译宏与警告。 | 本地成功编出 `SMLib.lib` + `SM_API.lib`；C++ 冒烟程序跑通 `SmApiCreateBox → SmApiTessellate` 且体积 $= abc$。 |
| **M0.2 `smlib.node` 核心底座与 C++ 单测** | 1. 在 `backends/smlib/src/` 实现纯 C++ 模块：`addon.cc`、`handle_table.h/.cc`、`ownership_guard.h`、`error_mapper.h/.cc`、`topology_id.h/.cc`（基础 `SmAttribute`）、`tessellator.h/.cc`（含 V8 托管 Buffer 与法向校验）。<br>2. 暴露首批 N-API：`initContext`、`createBox`、`createSphere`、`createCylinder`、`tessellate`、`computeMassProperties`、`disposeHandle`。<br>3. 建立 `backends/smlib/tests/` 纯 C++ 测试与 `src/kernel/smlib/binding.ts` 首批 TS 封装，跑通 `__tests__/kernel/analytical/` 首批解析真值用例。 | Node 22 跑通首批解析几何真值测试（Box/Sphere/Cylinder 体积、表面积、面边数、水密法向）；10,000 次创建销毁压测零内存泄漏。 |

---

### Phase 1：切断 `c3d.node`、底座直连 SMLib 与提前升级 Electron 35+（第 3～5 周）

> **核心目标**：不等所有命令迁移完，先打通 **Electron 35+ → `src/kernel/smlib/` → `backends/smlib` (`smlib.node`) → `GeometryDatabase` → `VisualModel` → 拾取/选中/撤销** 这条主干闭环，实现软件真正“活起来”。

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M1.1 内核 TS 契约、适配层骨架与编译隔离桩** | 1. 在 `src/kernel/` 建立引擎无关契约（`types.ts`、`interfaces.ts`、`queue.ts`）、SMLib TS 适配层（`src/kernel/smlib/`）与纯逻辑桩（`src/kernel/mock/`）。<br>2. 建立过渡期 `src/kernel/legacy-c3d-stub.ts` 承接尚未迁移的旧命令文件，彻底切断 `src/renderer.ts`、`Clipboard.ts`、`MeshCreator.ts`、`SolidCopier.ts`、`Conversion.ts`、`VisualModelBuilder.ts` 对 `build/Release/c3d.node` 的运行时加载。<br>3. 解除 `__tests__/console.ts` 对 `c3d.node` 与 `license-key.json` 的强绑定。 | `tsc --noEmit` 与 `yarn lint` 全绿；运行时零 `c3d.node` 加载；仓库可移除无授权的 `build/Release/c3d.node` 与 `c3d.dll`（或归档移出热路径）。 |
| **M1.2 渲染、拾取、数据库直连 SMLib** | 1. 重构 `MeshCreator.ts`（`CachedSerialMeshCreator`）与 `VisualModelBuilder.ts` 消费 `KernelMeshData`。<br>2. 重构 `VisualModelRaycasting.ts` / `VisualModelBoxcasting.ts` 改为 Three.js 网格拾取（移除 `c3d.MeshGrid.LineGridIntersect`）。<br>3. 重构 `GeometryDatabase.ts`、`History.ts`、`SelectionDatabase.ts`、`VisualModel.ts` 使用 `KernelEntityHandle` + `topoId`。 | 启动软件后，调用已迁移的 `box` / `sphere` / `cylinder` 命令可在 3D 视口真实创建实体、高亮选面/选边/框选并正常 Undo/Redo。 |
| **M1.3 提前升级 Electron 至 35+ LTS** | 1. 因已切断旧 `c3d.node`（`External buffers` 阻塞源已消除），直接将 `electron` 从 `^19.1.9` 升级至 `^35.x` LTS（参考 `handoff.md` 与 `TODO.md`）。<br>2. 验证 `smlib.node` 在 Electron 35 V8 Memory Cage 下零崩溃，更新 CI 跑通 `build:smlib` + `lint` + `tsc` + `jest`。 | Electron 35+ 正常启动渲染 SMLib 实体，`yarn package` 打包成功。 |

---

### Phase 2：MVP 建模闭环垂直切片迁移（第 6～9 周）

> **节奏**：每完成一个命令切片，立刻删除该命令对 `legacy-c3d-stub.ts` 的引用，并同步跑通对应的解析真值单测 + 迁移后的原 `__tests__/commands/*.test.ts`。

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M2.1 曲线基元与拓扑 ID 传播** | 1. 完善 `backends/smlib/src/topology_id.cc`（`SmCopyBrepMap` + `SmTrackTopologyChanges` + 几何指纹兜底）。<br>2. 实现 `backends/smlib/src/ops_curves.cc` 与 `src/kernel/smlib/curves.ts`（Line/Arc/Circle/Ellipse/Rect/Polygon/Spline/Offset/Project/Evaluate）。<br>3. 迁移曲线与草图命令：`line`、`rect`、`circle`、`arc`、`ellipse`、`polygon`、`curve`。 | 所有基础曲线命令交互可用；曲线长度、采样点与解析公式误差 $< 10^{-6}$；对应 `__tests__/commands/Curve.test.ts` 等迁移通过。 |
| **M2.2 拉伸、旋转、布尔与基础吸附** | 1. 实现 `backends/smlib/src/ops_solids.cc` 与 `src/kernel/smlib/solids.ts`：`extrude`（`SmApiCreateLinearSweep`）、`revolve`（`RotationalSweep`）、`booleanUnion/Subtract/Intersect`、`cut`、`mirror`、`transform`（强制写时拷贝）。<br>2. 实现 `backends/smlib/src/ops_queries.cc` 与 `src/kernel/smlib/queries.ts`：`getFaceInfo`、`getEdgeInfo`、`closestPointOnCurve/Face`、`intersectCurves`、`intersectCurveBrep`。<br>3. 迁移 `SnapManager.ts` 基础吸附及 `extrude`、`boolean`、`translate`、`mirror`、`duplicate`、`delete` 命令。 | 布尔解析组合用例（通孔方柱 $V=840$、欧拉数 $=0$ 等）与 Copy-on-Write 不可变性测试全通过；交互建模流畅无悬垂指针。 |
| **M2.3 文档持久化 v2 与 MVP 验收** | 1. 实现 `backends/smlib/src/ops_io.cc` 与 `src/kernel/smlib/io.ts`（`.smb` 读写），在 `PlasticityDocument.ts` / `Chunkifier.ts` / `Backup.ts` 落地文档 v2。<br>2. 迁移 `Clipboard.ts`（基于句柄克隆 / `.smb` 序列化）与 MVP 全部对应单测。 | 完整跑通 **绘制曲线 → 拉伸/布尔 → 选面选边 → 复制粘贴 → 撤销重做 → 保存 `.plasticity` → 重启打开** 闭环，Round-Trip 不变量全通过。 |

---

### Phase 3：进阶特征、2D 区域引擎与格式交换（第 10～14 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M3.1 进阶特征命令（圆角/放样/扫掠/抽壳）** | 1. 在 `backends/smlib/src/ops_solids.cc` 与 `src/kernel/smlib/solids.ts` 实现 `filletEdges`（`SmApiCircularFillet`）、`chamferEdges`（`SmApiChamferFillet`）、`variableFillet`、`loft`（`SmApiCreateSkin`）、`sweep`（`PipeSweep`/`CurveSweep`）、`shell`（`SmApiShellBrepFull`）、`offsetBrep`、`spiral`。<br>2. 组合实现 `hole`（草图扫掠 + 布尔差集）与 `array`（克隆 + 批量变换）。<br>3. 强化 `backends/smlib/src/tessellator.cc` 针对圆角法向与蒙皮弦高的防护并通过 `external/usd-brep/TestFilesSmb` 回归集。 | `fillet`、`loft`、`evolution`、`thin-solid`、`hole`、`array`、`spiral` 通过解析/拓扑水密测试与迁移单测；算子失败时返回含 `failingTopologyIds` 的 `KernelError` 且零副作用。 |
| **M3.2 2D 草图区域提取与轮廓编辑** | 1. 实现 `src/kernel/geometry2d/PlanarRegionExtractor.ts`（共面分组 → `SmApiIntersectCurves` 打断 → DCEL 最小环与内孔嵌套 → `SmApiTrimSurfaceWith3dCurves`）。<br>2. 接入 `PlanarCurveDatabase.ts`、`CrossPointDatabase.ts`、`RegionManager.ts`、`ContourManager.ts`。<br>3. 迁移 `region`、`modify_contour`、`multiline`、`character-curve`、`extend`、`rebuild`。 | 交叉共面曲线自动识别含孔封闭区域并高亮拉伸；`Contour.test.ts` 与 `Trim.test.ts` 迁移通过。 |
| **M3.3 直接建模（Tier 1/2）与 STEP/IGES 转换** | 1. `modifyface` 交付 Tier 1（删圆角/偏移/拔模）与 Tier 2（推拉平面 = 面环拉伸 + 布尔）。<br>2. `ImporterExporter.ts` 原生支持 `.smb`/`.obj`/`.stl`（按需 `.usd`）；独立编译 `tools/cad-converter/`（OCCT CLI）恢复 `.step`/`.iges` 导入导出。<br>3. 按实测性能瓶颈决定是否启用 Electron `utilityProcess` 后台进程池。 | 机械零件完成 STEP 导入 → 布尔/圆角/推拉面编辑 → STEP/OBJ/STL 导出闭环；剩余所有命令迁移完毕，`legacy-c3d-stub.ts` 引用归零。 |

---

### Phase 4：全量清理与跨平台发布收尾（第 15～16 周）

| 里程碑 | 核心任务与涉及文件 | 交付物与验收标准 |
|---|---|---|
| **M4.1 彻底清除 C3D 历史资产** | 1. 删除 `src/kernel/legacy-c3d-stub.ts`、`lib/c3d/`、`generate/`、`build/Release/c3d.*` 及全部 `license-key.json` 残留引用。<br>2. 更新 `AGENTS.md`、`TODO.md`、`docs/deisgn/` 中涉及内核的文档。 | `grep -ri "c3d" src/ backends/ __tests__/` 零残留；仓库体积大幅精简。 |
| **M4.2 内存/性能验收与三平台 CI 闭环** | 1. 跑通全量 `MemoryManagement.test.ts`（1000 次复杂建模+撤销周期 RSS 稳定）与 `Performance.test.ts`。<br>2. `.github/workflows/ci.yml` 全面启用 Windows / Linux / macOS 三平台源码编译 `smlib.node` → 全量 `lint`/`tsc`/`jest` → `yarn package` 打包。 | 三平台 CI 全绿，完成从 C3D 到开源 SMLib 的完整切换。 |

---

## 七、关键风险登记册与缓解预案

| 风险项 | 概率 | 影响 | 缓解措施与降级预案 |
|---|---|---|---|
| **SMLib 纯 C++ CMake 剥离工作量超预期**（预编译头/平台宏/隐式依赖） | 中 | 高 | Phase 0.1 设 1 周时间盒（Timebox）；严格对照 `external/usd-brep/source/SMLib/premake5.lua` 与 `SM_API/premake5.lua` 提取编译宏与源文件清单；先在 Windows 跑通再补 Linux/macOS。 |
| **无 C3D 对照导致隐蔽几何语义偏差** | 中 | 高 | 1. 强依赖“解析几何公式真值 + 水密/欧拉不变量 + 原始 `__tests__/` 业务断言”三重校验；<br>2. 对复杂布尔/圆角/抽壳用例建立可视化截图/网格统计快照基线，防止后续回归。 |
| **复杂布尔/圆角/抽壳鲁棒性弱于商业内核** | 高 | 高 | 1. 严格写时拷贝，失败零副作用；<br>2. 封装 `SmApiHealBrep` 自动修复预处理/后处理；<br>3. 结构化 `KernelError` 回传 `failingTopologyIds` 辅助视口高亮问题边/面。 |
| **`KNOWN_ISSUES.md` 网格缺陷导致渲染发黑或拾取错位** | 中 | 中 | 在 `backends/smlib/src/tessellator.cc` 强制执行解析法向一致性校验与退化三角形过滤，建立圆角/球面/蒙皮专项测试。 |
| **单线程串行执行导致复杂模型 Gizmo 拖拽卡顿** | 中 | 中 | 第一层：预览通道 Latest-Wins 丢帧合并 + 低精度 `preview` LOD；第二层（Phase 3 按需）：重型算子卸载至 Electron `utilityProcess` 独立进程池。 |
| **直接建模（`modifyface`）自研周期拉长阻塞主线** | 高 | 中 | 明确分层边界：Phase 3 交付 Tier 1（删圆角/偏移/拔模）+ Tier 2（推拉平面），将任意曲面局部拓扑重构（Tier 3）独立为 Phase 4 之后的专项里程碑。 |
| **`SmContext` 长期运行内存泄漏** | 中 | 高 | 句柄表世代校验 + `HandleRef` 引用计数 + Debug 模式句柄泄漏统计 + 10,000 次循环压测门禁。 |
