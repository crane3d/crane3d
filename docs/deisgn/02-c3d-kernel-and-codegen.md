# 02. C3D 几何内核与 N-API 代码生成流水线

## 1. 架构定位

Plasticity 的所有精确 NURBS 曲线、曲面与 B-Rep 实体运算均由底层 C++ 几何内核 **C3D** 完成，并通过 Node-API（N-API）编译为原生模块 `build/Release/c3d.node` 供渲染进程直接调用。

* **纯 N-API ABI 隔离**：`c3d.node` 仅导出 `napi_module_register`（不直接耦合特定 V8 版本符号），使预编译二进制可在兼容的 Electron 运行时中直接加载。
* **类型声明入口**：`src/types/` 与 `lib/c3d/enums.ts` 为 TypeScript 提供强类型接口。

---

## 2. 代码生成流水线 (`generate/`)

C3D SDK 包含数百个 C++ 类与全局几何函数。项目通过自研代码生成器自动维护 C++ N-API 包装层与 TypeScript 类型定义：

```text
generate/
├── api.mjs                   # 声明式 API 清单：定义需导出的 C3D 类、方法签名、参数所有权与返回类型
├── src/
│   └── generate.mjs          # 核心生成器脚本：解析 api.mjs -> 渲染 EJS 模板 -> 调用 clang-format 格式化 -> 同步至 lib/c3d/
├── templates/                # EJS 代码模板（C++ 类包装、异步 Worker、TypeScript .d.ts 与 binding.gyp）
└── manual/                   # 无法通过声明自动生成的高性能手写 C++ N-API 扩展
    └── src/
        ├── MeshAddon.cc            # 批量提取三角网格顶点/法线/索引缓冲区 (Grid::GetBuffers)
        └── SolidDuplicateAddon.cc  # 实体复制与面/边拓扑 ID 映射提取
```

### 2.1 生成与编译步骤
当本地具备 `vendor/c3d/` SDK 头文件与库文件时：
1. `yarn generate`：读取 `generate/api.mjs`，在临时目录渲染 `.h` / `.cc` / `.d.ts`，使用仓库根目录 `.clang-format` 格式化后同步覆盖 `lib/c3d/`。
2. `yarn run node-gyp configure` & `yarn rebuild`：基于生成的 `binding.gyp` 编译产出 `build/Release/c3d.node`。

---

## 3. 同步与异步内核调用机制

C3D 内核操作分为**轻量级查询/构造**与**耗时拓扑运算**两类：

1. **同步调用**：点线求交、矩阵变换、拓扑遍历等毫秒级操作直接通过 N-API 同步方法在渲染线程执行。
2. **异步 Worker 调用 (`_async` 后缀方法)**：布尔运算（Union/Difference/Intersection）、复杂倒角（Fillet/Chamfer）、放样（Loft）与网格细分通过 `Napi::AsyncWorker` 在 libuv 线程池中执行，避免阻塞 60fps 渲染主循环。
3. **串行执行队列 (`src/util/SequentialExecutor.ts`)**：
   * 在用户快速拖动 Gizmo 滑块时，会高频触发异步几何重建。
   * `SequentialExecutor` 确保同一时间只有一个内核任务在执行，并自动丢弃中间过期的参数请求（只保留最新一帧参数），防止异步竞态与内存暴涨。

---

## 4. 内存与二进制缓冲区约束

* **零拷贝 / 外部缓冲区风险**：`generate/manual/src/MeshAddon.cc` 与 `SolidDuplicateAddon.cc` 中使用了 `Napi::ArrayBuffer::New(env, ptr, byteLength)` 包装 C++ 堆内存指针。
* **Electron 升级前提**：在 Electron 21+（V8 Sandbox / Memory Cage）下，外部指针 `ArrayBuffer` 会触发崩溃；未来升级 Electron 35+ 时必须将此处改为 V8 托管 `ArrayBuffer` + `memcpy`（详见仓库根目录 `TODO.md`）。
