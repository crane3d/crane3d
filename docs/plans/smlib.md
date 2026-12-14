# C3D 替换为 SMLib（usd-brep）几何引擎迁移路线图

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
  - SMLib 官方文档（`vendor/usd-brep/.agents/operations/concurrency.md`）明确指出：**`SM_API` 默认共享无锁的进程全局 `SmContext`，单进程内多线程并发调用不安全，且算子本身为单线程实现；并发粒度必须是独立进程（Worker Process）而非线程。**
  - **应对**：禁止在 N-API 中直接用 `Napi::AsyncWorker` 并发调用多个 `SmApi*`；初期采用“单线程串行执行队列”封装所有内核调用，后续若交互预览或网格化卡顿，再通过独立子进程（Node `child_process` / Electron `utilityProcess`）扩展并行度。
- **代码耦合收口**：
  - 必须先消除 7 个文件绕过 `src/kernel/kernel.ts` 直连 `c3d.node` 的问题（`Clipboard.ts`、`MeshCreator.ts`、`SolidCopier.ts`、`Conversion.ts`、`VisualModelBuilder.ts`、`renderer.ts`、`kernel.ts`），以及 `lib/c3d/enums.ts` 裸枚举值的全局扩散。
- **构建链集成风险**：
  - `vendor/usd-brep` 采用 `premake5` + `repo.bat`/Packman（Windows 默认要求 VS MSVC v142 工具集，且全量构建包含 OpenUSD/Python）。
  - **应对**：将 SMLib 构建与 Electron 打包解耦——先独立编出纯 C++ 的 `SMLib` + `SM_API` 库产物（先不强绑 OpenUSD/Python），再通过轻量 `binding.gyp` / CMake 编出 `smlib.node` 供 Crane3D 加载。

### 3. 功能分析：命令覆盖度与能力缺口
对照 `src/commands/`（30+ 命令目录）与 `SM_API` 导出接口，功能分为三个梯队：

1. **高匹配（可直接映射）**：
   - 基础体素：`box`、`sphere`、`cylinder` → `SmApiCreateBox/Sphere/Cylinder`
   - 曲线与草图：`line`、`arc`、`circle`、`ellipse`、`rect`、`polygon`、`spiral`、`curve`（插值/逼近/偏移/投影）→ `SmApiCurves.h`
   - 特征建模：`extrude`（`SmApiCreateLinearSweep` / `TaperExtrude`）、`evolution`（`RotationalSweep` / `PipeSweep` / `CurveSweep`）、`loft`（`SmApiCreateSkin`）、`boolean`（`SmApiBoolean*` / `SmApiCut`）、`fillet`（`FilletEdges` / `ChamferFillet` / `VariableRadiusFillet` / `FilletPreview`）、`thin-solid`（`SmApiShellBrepFull` / `OffsetBrepFull`，需处理 `KNOWN_ISSUES.md` 中部分失败边界）、`translate` / `mirror` / `array` / `duplicate`
   - 辅助查询：吸附（`snaps`）与相交查询 → `SmApiQueries.h`、`SmApiIntersectors.h`
2. **中/高风险缺口（SMLib 缺少直接对应 API，需组合或自研）**：
   - **直接建模（`modifyface`：`FaceModifiedSolid`、`EdgeModifiedSolid`、`DraftSolid`）**：Plasticity 的核心特色（推拉/移动/旋转/删除面并自动重构相邻面）。SMLib 仅有 `SmApiRemoveFillet`、`SmApiOffsetBrepFull` 和 `SmApiCreateDraftSweep`，**缺乏通用的 Direct Modeling 引擎**，需明确产品取舍（先实现删除圆角/偏移/简单面操作，还是投入自研局部拓扑重构）。
   - **2D 区域自动提取（`region`：`ActionRegion.GetCorrectRegions`）与轮廓编辑（`modify_contour`、`multiline`、`character-curve`）**：需在封装层或 TS 层补齐平面曲线求交建图（Planar Graph Face Extraction）、2D 轮廓倒角及参数方程曲线采样。
   - **组合替代项**：`hole`（`HoleSolid` / 槽口）改用草图扫掠 + 布尔差集；`extend`（`ExtensionShell`）与 `BridgeCurve`（G1/G2 连续桥接）需用 SMLib 底层曲线/曲面构造补齐。
3. **CAD 文件导入导出缺口（`ImporterExporter.ts`）**：
   - 现支持 `STEP / IGES / SAT / X_T / X_B`；**SMLib 原生仅支持 `.smb` 与 USD（`.usd/.usda/.usdc`）**。
   - 如需保留 `STEP / IGES` 导入导出，后续需单独引入转换器（例如借助 `usd-brep` 生态已有的 OCCT 转换工具 `occt_to_usd` / `usd_to_occt` 或独立 CLI 进程）。

---

## 三、分阶段开发路线图

### Phase 0：SMLib 构建链打通与 N-API 原型验证
- **目标**：验证 SMLib 在当前 Windows/Node 22 环境下可独立编译并被 Electron 加载。
- **核心工作**：
  1. 编译 `vendor/usd-brep` 的纯 C++ 核心库（`SMLib` + `SM_API`），确定静态/动态库产物路径与构建脚本。
  2. 新建独立 N-API 模块骨架（如 `native/smlib/` → `build/Release/smlib.node`），统一遵循 `SmApiCreateContext()` 单次初始化 + **V8 托管 `ArrayBuffer` 拷贝**。
  3. 跑通最小闭环原型：`createBox` → `tessellate`（按 `SmFace` / `SmEdge` 分组）→ 返回 Three.js 可渲染的 `MeshBuffer` / `EdgeBuffer`。
- **退出标准**：Node 22 与 Electron 渲染进程均可无报错加载 `smlib.node` 并渲染出可按面/边区分的 Box 网格。

### Phase 1：数据分析与代码形态整理（先解耦，暂不替换）
- **目标**：在不破坏现有代码编译与结构的前提下，收敛 C3D 耦合面，为双引擎切换/替换铺平道路。
- **核心工作**：
  1. **收口入口**：消除 7 处直连 `c3d.node` 的导入，所有内核访问统一收敛至 `src/kernel/`。
  2. **数据结构整理**：在 `src/kernel/types.ts` 定义引擎中立的数据结构（`KernelItem`、`Solid`、`Curve`、`Region`、`MeshData`、`TopologyId`、几何数学与枚举类型），将 `GeometryDatabase`、`SelectionDatabase`、`VisualModel` 的强类型绑定逐步切换至抽象类型。
  3. **接口抽象设计**：按业务领域拆分内核门面接口（`IKernelPrimitives`、`IKernelCurves`、`IKernelSolids`、`IKernelQueries`、`IKernelTessellation`、`IKernelIO`），同时将 `VisualModelRaycasting` 从 `c3d.MeshGrid.LineGridIntersect` 解耦为通用网格射线拾取。
  4. **测试基座整理**：解除 `__tests__/console.ts` 对 `c3d.node` 和 `license-key.json` 的全局硬绑定，让纯逻辑单测脱离内核独立运行；建立针对 `IKernel` 的契约测试集（Contract Tests）。
- **退出标准**：`tsc --noEmit`、`yarn lint`、`yarn package` 全部通过；核心编辑器层（Database / Selection / VisualModel / History）不再直接依赖 C3D 专属底层类。

### Phase 2：SMLib 封装实现与 MVP 建模闭环
- **目标**：用 SMLib 跑通 Crane3D 核心建模与编辑主链路（可正常启动、创建、编辑、撤销、保存）。
- **核心工作**：
  1. **封装层架构**：实现 `smlib.node` 绑定与 TS 侧 `SmlibKernel` 适配层；严格按 **单线程串行队列** 调度 `SmApi*`，对 `Consumes`/`Mutates` 操作强制做 `SmApiBrepCopy` 写时复制保护，确保 `History` Undo/Redo 快照安全。
  2. **拓扑 ID 与网格管线**：实现 `SmPolyBrep` → `MeshBuffer`/`EdgeBuffer` 转换与稳定 `FaceId`/`EdgeId` 映射；初期采用单线程 `MeshCreator` 替代 `ParallelMeshCreator` / `SolidCopier`。
  3. **MVP 命令集落地**：优先打通基础体素（Box/Sphere/Cylinder）、基础曲线（Line/Rect/Circle/Arc/Spline）、拉伸/旋转、布尔运算、平移/旋转/缩放/镜像、基础吸附（端点/中点/面/边最近点）。
  4. **文档持久化 v2**：扩展 `Chunkifier` / `PlasticityDocument` 支持基于 `.smb`（或 USD）的几何序列化与反序列化，打通保存/打开/自动备份。
  5. **测试同步改造**：将 MVP 对应命令和数据库的 `__tests__/` 切换到 `SmlibKernel` 下并全部跑通。
- **退出标准**：无需 `c3d.node` 与 `license-key.json`，执行 `npm run start` 即可完成 Corner Box 创建、拉伸、布尔、选面/选边、撤销重做、保存重载全流程。

### Phase 3：进阶建模功能迁移与缺口专项
- **目标**：分批补齐剩余建模命令、处理 SMLib 能力缺口与已知边界问题。
- **核心工作**：
  1. **进阶实体命令**：迁移圆角/倒角（`fillet`）、放样（`loft`）、扫掠（`evolution`）、抽壳/偏移（`thin-solid`）、投影/修剪/缝合、孔/槽（组合实现）。
  2. **缺口专项攻关**：
     - 2D 封闭区域提取（`region`）与轮廓倒角/编辑（`modify_contour`、`multiline`）；
     - 直接建模（`modifyface`）分层实现：先交付删除圆角/偏移/拔模等已支持能力，再按优先级评估通用推拉面重构方案；
     - 针对 `vendor/usd-brep/KNOWN_ISSUES.md` 中的三角化参数陷阱（圆角法向、球极、蒙皮弦高）在 `MeshCreator` 中做默认参数防护。
  3. **外部 CAD 格式支持**：先接入原生 USD / `.smb` 导入导出；按产品需要通过独立进程集成 OCCT 转换器恢复 STEP/IGES 支持。
  4. **交互性能优化**（按实测瓶颈按需引入）：若单线程网格化或布尔预览卡顿，采用独立 Worker 进程池（Process-per-Worker）而非多线程分担计算。
- **退出标准**：核心建模命令与导入导出达到预期覆盖度，对应功能测试与异常边界测试通过。

### Phase 4：全量清理 C3D 与运行时升级收尾
- **目标**：彻底移除 C3D 历史包袱，完成技术栈现代化收口。
- **核心工作**：
  1. 全量迁移并跑通 `__tests__/` 单元测试、内存泄漏检查（`MemoryManagement`）与性能基准（`Performance`）。
  2. 删除 `build/Release/c3d.*`、`lib/c3d/`、`generate/`（C3D 代码生成器）以及 `license-key.json` 相关残留代码。
  3. 解除 `TODO.md` 阻塞：将 `electron` 从 `^19.1.9` 升级至 `^35.x` LTS（新 `smlib.node` 完全兼容 V8 Memory Cage），重新验证打包与全功能运行。
- **退出标准**：项目零 C3D 依赖、全量构建/测试/打包通过、运行在现代 Electron + Node 22 运行时上。
