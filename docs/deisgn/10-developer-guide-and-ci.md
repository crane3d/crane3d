# 10. 开发者指南与 Crane3D 工程基线 (Developer Guide & CI)

> 对齐 DeepWiki 章节：`Developer Guide` + 当前 `crane3d/plasticity` 仓库工程配置  
> 核心源码：`package.json`, `forge.config.js`, `webpack.*.config.js`, `generate/src/generate.mjs`, `.github/workflows/ci.yml`

---

## 1. 开发环境与构建命令

当前 `crane3d/plasticity` 仓库已完成 Node.js `v22` 与现代工具链迁移，推荐使用 **Node.js `22.x`** 与仓库内置 **Yarn `3.1.1`**（`.yarn/releases/yarn-3.1.1.cjs`，`nodeLinker: node-modules`）：

| 命令 | 说明 |
| :--- | :--- |
| `yarn install --immutable` | 安装依赖（跨平台若 lockfile 校验和有差异可回退至 `yarn install`） |
| `yarn start` | 启动 Electron Forge + Webpack 5 开发服务器 |
| `yarn exec tsc --noEmit` | 执行 TypeScript `5.9.3` 严格类型检查（`isolatedModules: true`） |
| `yarn lint` | 运行 ESLint v9 flat config（`eslint.config.mjs`）检查代码规范 |
| `yarn package` | 打包独立桌面应用至 `out/`（自动保护预编译 `build/Release/c3d.node`） |
| `yarn make` | 生成平台安装包（Windows Squirrel、macOS ZIP、Linux DEB/RPM/Flatpak/Snap） |
| `yarn generate` | 仅在本地具备 `vendor/c3d/` SDK 时运行：解析 `generate/api.mjs` 生成 C++ N-API 绑定并调用 `clang-format` 格式化 |
| `yarn rebuild` | 仅在本地具备 `vendor/c3d/` SDK 时运行：调用 `node-gyp rebuild` 编译原生 `c3d.node` |
| `yarn test` | 运行 Jest v29 (`jsdom`) 单元测试（完整套件需在根目录提供 `license-key.json`） |

---

## 2. 双端 Webpack 5 与 Electron Forge 7 打包管线

```mermaid
flowchart LR
    A["generate/api.mjs<br>(仅含 vendor/c3d 时)"] -->|"yarn generate"| B["lib/c3d/<br>(C++ 绑定与 TS 枚举)"]
    B -->|"yarn rebuild"| C["build/Release/c3d.node"]
    D["src/index.ts"] -->|"webpack.main.config.js"| E["Main Bundle + dot-plasticity/"]
    F["src/renderer.ts"] -->|"webpack.renderer.config.js"| G["Renderer Bundle + CSS/HDRI/MatCap"]
    C & E & G -->|"electron-forge package/make"| H["跨平台桌面分发产物 (out/)"]
```

### 2.1 预编译 `c3d.node` 保护机制 (`forge.config.js`)
由于仓库默认不包含私有 `vendor/c3d/` 头文件与库文件，直接运行 `@electron/rebuild` 会触发 `node-gyp rebuild` 并清空 `build/Release/`。`forge.config.js` 在顶部内置了保护逻辑：
* 当检测到 `!fs.existsSync('vendor/c3d') && fs.existsSync('build/Release/c3d.node')` 时，自动计算当前 Electron ABI 并写入 `build/Release/.forge-meta`，使打包流程跳过原生重编译并直接保留现有二进制。

---

## 3. 扩展新建模命令的标准步骤

1. **定义工厂 (`src/commands/<tool>/<Tool>Factory.ts`)**：继承 `GeometryFactory`（或 `PossiblyBooleanFactory`），在 `calculate()` 中封装 C3D 内核异步调用（`*_async`）。
2. **创建交互 Gizmo 与对话框**：按需继承 `CompositeGizmo` / `AbstractAxisGizmo` 实现视口手柄，继承 `AbstractDialog` 编写 Preact 参数面板。
3. **编排命令协程 (`<Tool>Command.ts`)**：继承 `Command`，使用 `CancellablePromise` 串联对象拾取、Gizmo 交互与 `factory.commit()`。
4. **注册与快捷键绑定**：在 `src/commands/GeometryCommands.ts` 导出命令类，在 `src/components/toolbar/icons.ts` 配置图标与 Tooltip，并在 `src/startup/default-keymap.ts` 添加快捷键。

---

## 4. 关键演进边界与注意事项

1. **Electron 版本暂锁 `^19.1.9`**：Electron 21+ 启用 V8 Memory Cage 后会禁止 `MeshAddon.cc` / `SolidDuplicateAddon.cc` 中的外部指针 `ArrayBuffer`；在获取 `vendor/c3d/` 并改为 V8 托管内存拷贝前，请勿升级 `electron`（详见 `TODO.md` 与 `handoff.md`）。
2. **Three.js 暂锁 `^0.140.0`**：视口后处理与几何构建器深度绑定 r140 API，需配合完整 GUI 回归测试再单独升级。
3. **C++ 代码格式化**：已全面迁移至 `.clang-format`（Allman 风格、150 列宽），请勿重新引入已废弃的 `astyle`。
4. **GitHub Actions CI (`.github/workflows/ci.yml`)**：已在 `ubuntu-latest`、`windows-latest`、`macos-latest` 上适配 Node 22，默认跳过缺失 `vendor/c3d` 时的原生重编译步骤以确保 CI 稳定通过。
