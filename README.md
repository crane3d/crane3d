# Crane3D

[English](./README.en.md)

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

![Crane3D 界面预览](./img/crane3d-2026-12-15.png)

**Crane3D** 是一款基于 [Plasticity](https://github.com/nkallen/plasticity) 持续演进的开源 3D NURBS/B-Rep CAD 建模软件，采用 **Electron 45 + TypeScript 6.0 + Preact 10 + Three.js 0.187.0 + 开源 SMLib C++ 几何内核 (`external/usd-brep`)**。

- 官网：[crane3d.com](https://crane3d.com/)
- 文档中心（Wiki）：[GitHub Wiki](https://github.com/crane3d/crane3d/wiki)（由 `docs/` 自动同步，含架构设计、功能指南、命令参考与技术方案）
- 架构与设计文档：[docs/deisgn/README.md](./docs/deisgn/README.md)
- <ins>**功能建议**</ins>与<ins>**问题反馈（Bug Reports）**</ins>请通过 [GitHub Issues](../../issues) 或 [GitHub Discussions](../../discussions) 提交。

## 开发环境要求

| 工具 / 组件 | 版本要求 | 说明 |
| :--- | :--- | :--- |
| **Git** | `2.30+` | 需支持 `--recursive` 拉取 `external/usd-brep` 子模块 |
| **Node.js** | `26.15` LTS | 与 CI 及 Electron 45 工具链保持一致 |
| **Yarn** | `4.19.0`（仓库内置） | 位于 `.yarn/releases/yarn-4.19.0.cjs`（`nodeLinker: node-modules`），请统一使用 `yarn`，勿混用 `npm` / `pnpm` |
| **CMake** | `3.20+` | 用于编译 `backends/smlib` 原生 N-API 模块与 C++ 单元测试 |
| **C++17 编译器** | 平台原生工具链 | 见下方分平台说明 |

### 分平台原生编译依赖
- **Windows**：安装 **Visual Studio 2022**（或 Build Tools for Visual Studio 2022），勾选 **"使用 C++ 的桌面开发"**（MSVC 工具集 + Windows SDK）与 CMake。
- **macOS**：安装 **Xcode Command Line Tools**（`xcode-select --install`）并通过 Homebrew 安装 CMake（`brew install cmake`）。
- **Linux (Ubuntu / Debian)**：安装基础编译链与 CMake：
  ```bash
  sudo apt-get update && sudo apt-get install -y build-essential cmake
  ```

## 编译与运行流程

```bash
# 1. 克隆仓库并递归拉取 SMLib 几何内核子模块（external/usd-brep）
git clone --recursive https://github.com/crane3d/plasticity.git
cd plasticity

# 如果此前未使用 --recursive 克隆，请先补拉子模块：
# git submodule update --init --recursive

# 2. 安装前端、Electron 与构建工具依赖（仅安装 JS 包，不会编译 C++ 内核）
yarn install --immutable

# 3. 编译 SMLib C++ 原生 N-API 插件（输出 build/Release/smlib.node）
yarn build:smlib

# 4. 启动 Electron 开发环境（自动校验 smlib.node 并启动 Webpack Dev Server）
yarn start
```

### 原生模块自动校验机制 (`tools/ensure-smlib.cjs`)

Crane3D 已完全移除旧版 `binding.gyp` 与 `@electron/rebuild` 流程，改用 CMake 编译 ABI 稳定的 N-API 插件 `build/Release/smlib.node`。为避免开发者只执行 `yarn install && yarn start` 时遗漏原生模块编译，同时兼顾 Windows / macOS / Linux 三平台脚本一致性，仓库在 `tools/ensure-smlib.cjs` 中封装了统一的校验与构建入口：

- **自动兜底与快速跳过**：`yarn start`、`yarn package`、`yarn make`、`yarn publish`、`yarn test`、`yarn ci` 均已串联 `yarn ensure:smlib`（调用 `node tools/ensure-smlib.cjs`）。
  - 若 `build/Release/smlib.node` **已存在**：直接打印就绪日志并跳过编译（耗时约 10ms），不拖慢日常启动。
  - 若 `build/Release/smlib.node` **不存在**：先检查 `external/usd-brep` 子模块是否已初始化（未初始化时给出明确提示并退出），随后自动执行 CMake Release 编译生成 `build/Release/smlib.node`。
- **修改 C++ 代码后请强制重编**：`ensure:smlib` 仅检查 `smlib.node` 文件是否存在；如果你修改了 `backends/smlib/` 下的 C++ 源码，请显式运行 **`yarn build:smlib`**（传递 `--force` 参数执行 CMake 增量编译），或运行 **`yarn clean:smlib && yarn build:smlib`** 进行全量清缓存重编。

## 常用开发、测试与打包脚本

| 命令 | 底层行为与用途 |
| :--- | :--- |
| `yarn install --immutable` | 按 `yarn.lock` 安装全部 JavaScript / Electron 依赖 |
| `yarn ensure:smlib` | 运行 `tools/ensure-smlib.cjs`：仅在缺少 `build/Release/smlib.node` 时自动编译 |
| `yarn build:smlib` | 运行 `tools/ensure-smlib.cjs --force`：强制执行 CMake 增量编译 `build/Release/smlib.node` |
| `yarn clean:smlib` | 删除 `backends/smlib/build` 与 `build/Release/smlib.node` |
| `yarn test:smlib:cpp` | 编译并运行纯 C++ 冒烟与单元测试（`smlib_smoke` + `smlib_unit_tests`，414 项断言） |
| `yarn start` | `ensure:smlib` + 启动 Electron Forge 开发模式（Webpack Main/Renderer 热构建） |
| `yarn typecheck` | 执行 TypeScript `6.0.3` 严格类型检查（`tsc --noEmit`） |
| `yarn lint` | 运行 ESLint v10 flat config 代码规范检查 |
| `yarn ci` | `ensure:smlib` + 运行全量 CI Jest 套件（119 个全量自动发现套件，含内核分析、命令、视口、诊断、内存压测与 UI 回归测试） |
| `yarn check:asan` | 本地跨平台 AddressSanitizer 检查：用 ASan 编译并运行全部 414 项 C++ 单元测试，抓取悬空指针与越界（支持 `--full` / `--leaks`） |
| `yarn check:leaks` | 运行 200 轮原生建模、网格化与 SMB 序列化压测，断言零句柄泄漏且 RSS / ArrayBuffers 内存平稳 |
| `yarn check:local` | 本地提交前一键快速体检（依次执行 `typecheck`、`ensure:smlib`、`check:leaks`、`check:asan` 与核心 Jest 套件） |
| `yarn diag:collect` | 命令行一键收集最近一次运行会话（加 `--crash` 收集最近一次崩溃会话）的 `diagnostic-report.txt` 并自动符号化原生堆栈 |
| `yarn bench` | 运行性能基准测试（`__tests__/Performance.test.ts`） |
| `yarn package` | `ensure:smlib` + 打包独立 Electron 45 桌面应用至 `out/`（自动内嵌 `smlib.node`） |
| `yarn make` | `ensure:smlib` + 生成平台安装包（Windows Squirrel、macOS ZIP、Linux DEB/RPM 等） |

## 常见问题排查

1. **提示 `Missing external/usd-brep submodule`**：请先运行 `git submodule update --init --recursive`。
2. **修改 `backends/smlib/` 后界面行为未变化**：`yarn start` 的 `ensure:smlib` 看到 `smlib.node` 已存在会直接跳过，请先运行 `yarn build:smlib`。
3. **跨平台 `yarn install --immutable` 报 lockfile 校验差异**：可在本地改用 `yarn install`。
4. **遇到原生崩溃或内存异常**：可通过菜单 `Help -> Export Diagnostic Report...` 或运行 `yarn diag:collect --crash` 导出诊断报告并附在 GitHub Issue 中；原理与会话目录结构详见 [docs/deisgn/09-diagnostics-logging-and-crash-reporting.md](./docs/deisgn/09-diagnostics-logging-and-crash-reporting.md)。

## 开源协议与致谢

Crane3D 是基于 [Plasticity](https://github.com/nkallen/plasticity) 的衍生项目，并继续遵循相同的开源许可证发布（LGPL-3.0）。详细信息请参阅仓库根目录下的 [LICENSE](./LICENSE) 与 [plasticity.LICENSE](./plasticity.LICENSE)。
