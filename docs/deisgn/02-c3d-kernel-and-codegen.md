# 02. SMLib 几何内核与 N-API 绑定架构

> 注：本仓库已于 Phase 4 完成从旧版闭源内核到开源 **SMLib (`external/usd-brep`)** 的全量迁移，本文档已同步更新为当前 SMLib N-API 架构说明。

## 1. 架构定位

Crane3D 的所有精确 NURBS 曲线、曲面与 B-Rep 实体运算均由开源 C++ 几何内核 **SMLib (`external/usd-brep`)** 完成，并通过 CMake + Node-API（N-API）编译为原生模块 `build/Release/smlib.node` 供渲染进程通过 `IKernel` 抽象层调用。

* **纯 N-API ABI 隔离**：`backends/smlib` 仅依赖稳定 N-API C 接口（`node-addon-api`），与 Electron 35 LTS 的 V8 运行时完全解耦。
* **TypeScript 抽象层 (`src/kernel/`)**：
  * `interfaces.ts` / `types.ts`：定义平台无关的 `IKernel` 契约、拓扑 ID 与错误码。
  * `smlib/`：封装 `binding.ts`、`handle-ref.ts`（引用计数 + `FinalizationRegistry` 兜底）、`primitives.ts`、`curves.ts`、`solids.ts`、`queries.ts`、`tessellation.ts`、`io.ts`。
  * `geometry2d/PlanarRegionExtractor.ts`：6 阶段 2D DCEL 平面草图区域提取引擎。

---

## 2. C++ 原生模块结构 (`backends/smlib/`)

```text
backends/smlib/
├── CMakeLists.txt            # 编译 build/Release/smlib.node 以及 smlib_smoke / smlib_unit_tests
└── src/
    ├── addon.cc              # N-API 模块导出入口（零外部指针 ArrayBuffer）
    ├── handle_table.h/.cc    # 世代句柄表（Generational HandleTable），防 UAF 与悬垂句柄
    ├── topology_id.h/.cc     # CraneTopologyIdAttr 稳定拓扑面/边 ID 分配与变更追踪
    ├── error_mapper.h        # SMLib 状态码 -> 结构化 KernelError（含 failingTopologyIds）
    ├── ops_primitives.h/.cc  # Box / Sphere / Cylinder / Cone / Torus
    ├── ops_curves.h/.cc      # 直线、圆、圆弧、椭圆、NURBS、螺旋线、轮廓与修剪
    ├── ops_solids.h/.cc      # 拉伸、旋转、布尔、圆角、倒角、放样、扫掠、抽壳、偏移、直接建模
    ├── ops_queries.h/.cc     # 质量属性、包围盒、面/边查询、最近点、求交与点包容测试
    ├── ops_tessellation.h/.cc# 面片网格细分与边离散折线提取（1:1 世界单位）
    └── ops_io.h/.cc          # .smb 二进制序列化与 CSMB v1 拓扑 ID 封装信封
```

### 2.1 编译与测试步骤
1. 初始化子模块：`git submodule update --init --recursive`
2. 编译 N-API 插件：`yarn build:smlib`（输出 `build/Release/smlib.node`）
3. 运行 C++ 单元测试：`yarn test:smlib:cpp`（执行 `smlib_smoke` 与 `smlib_unit_tests`）

---

## 3. 内存安全与 V8 Sandbox 兼容约束

* **V8 托管缓冲区拷贝**：所有跨边界返回的顶点、法线、索引与 `.smb` 二进制数据均分配 V8 托管的 `Napi::Float32Array` / `Napi::Uint32Array` / `Napi::Uint8Array` 并通过 `memcpy` 填充，彻底杜绝 `napi_create_external_arraybuffer` 在 Electron 21+（V8 Memory Cage）下的崩溃风险。
* **Copy-on-Write (CoW) 保护**：所有修改型实体算子（布尔、圆角、倒角、抽壳、直接建模等）在进入 SMLib API 前均先克隆源 BRep，确保 Undo/Redo 历史快照句柄内容不可变。
* **零泄漏验证**：`__tests__/MemoryManagement.test.ts` 通过 1,000 轮 `create -> boolean -> fillet -> tessellate -> dispose` 压力测试持续验证活跃句柄数归零与 RSS 内存稳定。
