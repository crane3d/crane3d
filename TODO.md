# Crane3D 升级与演进待办事项 (TODO)

## 已完成里程碑

- [x] **几何内核全面迁移至开源 SMLib (`external/usd-brep`)**：
  - 实现纯 C++17 N-API 原生模块 `backends/smlib` (`build/Release/smlib.node`)，采用 V8 托管 `ArrayBuffer` 拷贝方案，完全兼容 Electron 21+ V8 Memory Cage / Sandbox。
  - 移除所有旧版专有内核代码生成器 (`generate/`)、类型定义 (`lib/c3d/`) 与预编译二进制 (`c3d.node`)。
  - 完成全量图元、曲线、扫掠/放样/布尔/圆角/倒角/抽壳、2D DCEL 区域提取、直接建模、`CSMB` v2 `.plasticity` 持久化、跨进程 STEP/IGES 转换桥以及 1,000 轮内存压力与性能基准测试。
- [x] **升级 `electron` 至 Electron 35 LTS (`^35.7.5`)**：
  - 已解除旧版 `electron@^19.1.9` 锁定，并完成三平台（Ubuntu / Windows / macOS）CI 构建与 `yarn package` 打包闭环。
- [x] **解除测试对根目录 `license-key.json` 的依赖**：
  - `yarn ci` 与 `yarn test:smlib:cpp` 均可在无专有许可证文件的开源环境中零依赖运行。

---

## 后续演进项

- **`three` (`^0.140.0`) 与 `@types/three` (`0.139.0`) 升级**：
  - 视口着色器与几何管线（`OutlinePass.js`、`Viewport.tsx`、`VisualModel.ts`、`ExportFactory.ts`）依赖 Three.js r140 内部 API，后续可独立规划升级至现代 Three.js 版本。
- **剩余历史 jsdom 视口测试适配**：
  - 部分旧版 UI 视口测试依赖原生 `canvas.node`，后续可按需迁移至无头 WebGL / 轻量 mock 环境并逐步并入 `jest.ci.config.ts`。
- **外部 STEP/IGES 转换器扩展**：
  - `tools/cad-converter/` 已提供标准 JSON 协议与 `.smb` 透传管线，后续可按需接入 OpenCASCADE (OCCT) 编译后端以支持完整的原生 STEP/IGES 双向转换。
