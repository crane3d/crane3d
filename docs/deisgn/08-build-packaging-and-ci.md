# 08. 构建、打包与 CI 工程规范

## 1. 双端 Webpack 5 构建管线

项目使用 Electron Forge v7 驱动两套独立的 Webpack 5 配置：

| 配置文件 | Target | 核心职责 |
| :--- | :--- | :--- |
| **`webpack.main.config.js`** | `electron-main` | 编译 `src/index.ts`，开启 `source-map`，通过 `CopyPlugin` 将 `dot-plasticity/` 复制到构建产物 |
| **`webpack.renderer.config.js`** | `electron-renderer` | 编译 `src/renderer.ts`、Preact JSX、Tailwind CSS/Less 样式、HDRI/MatCap 静态资源 |
| **`webpack.rules.js`** | 共用 Loader 规则 | 配置 `ts-loader`、`fork-ts-checker-webpack-plugin`、`node-loader`（加载 `.node` 原生模块）与 `svg-inline-loader` |

---

## 2. Electron Forge v7 打包与原生模块保护 (`forge.config.js`)

### 2.1 预编译 `c3d.node` 保护机制
由于当前仓库不包含私有 `vendor/c3d/` C++ SDK 源码，而依赖本地预编译好的 `build/Release/c3d.node`，直接运行 `@electron/rebuild` 会触发 `node-gyp rebuild` 并清空 `build/Release/` 目录。

为此，`forge.config.js` 顶部内置了自动保护逻辑：
* 检测当 `!fs.existsSync('vendor/c3d') && fs.existsSync('build/Release/c3d.node')` 时，自动计算当前 Electron 版本的 ABI 并写入 `build/Release/.forge-meta`。
* `@electron/rebuild` 读取到匹配的 `.forge-meta` 后会跳过重新编译，直接将现有 `c3d.node` 与动态库打包进产物。

### 2.2 Maker 分发格式
`forge.config.js` 配置了跨平台安装包生成器：
* **Windows**：`@electron-forge/maker-squirrel`
* **macOS**：`@electron-forge/maker-zip`
* **Linux**：`@electron-forge/maker-deb`、`@electron-forge/maker-rpm`、`@electron-forge/maker-flatpak`、`@electron-forge/maker-snap`

---

## 3. 版本锁定与升级路线约束

1. **Node.js `22.x` + Yarn `3.1.1`**：
   * 仓库内嵌 `.yarn/releases/yarn-3.1.1.cjs`，`.yarnrc.yml` 配置 `nodeLinker: node-modules` 以确保 Electron 原生插件与 Webpack 解析兼容。
2. **Electron 暂锁 `^19.1.9`**：
   * 在获取 `vendor/c3d/` 并完成 `MeshAddon.cc` / `SolidDuplicateAddon.cc` 的 V8 托管 `ArrayBuffer` 改造前，严禁将 Electron 升级至 21+（详见根目录 `TODO.md` 与 `handoff.md`）。
3. **GitHub Actions CI (`.github/workflows/ci.yml`)**：
   * 在 `ubuntu-latest`、`windows-latest`、`macos-latest` 矩阵上运行 Node 22。
   * 自动执行 `yarn lint`（ESLint v9 flat config）与 `yarn exec tsc --noEmit`（TypeScript 5.9 类型检查）；仅当仓库存在 `vendor/c3d` 或 `build/Release/c3d.node` 时按需执行代码生成与打包步骤。
