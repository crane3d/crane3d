# Crane3D 依赖与 Node.js v22 渐进升级交接文档（Handoff）

> 更新时间：2026-12-06  
> 目标：围绕本机 **Node.js `v22.19.0`**，分四阶段渐进升级 `package.json` 及代码，保持 `three` 暂不动以便后续配合交互式渲染与几何测试单独升级。

---

## 1. 当前环境与工作区状态

### 运行与构建环境
- **Node.js**：`v22.19.0`
- **Yarn**：`3.1.1`（`.yarn/releases/yarn-3.1.1.cjs`，`.yarnrc.yml` 配置 `nodeLinker: node-modules`）
- **Python**：`3.12.7`（`C:\bin\Python312\python.exe`）
- **Visual Studio**：VS 2017 / VS 2019 / VS 2022（含 `clang-format` `19.1.5`）
- **Electron**：`35.7.5`（内嵌 Node `22.16.0`，ABI `133`）

### 原生模块与测试前置文件状态
- `build/Release/c3d.node` 与 `c3d.dll`（及 VC++ 运行库 DLL）已就位。
  - 已验证 `c3d.node` 基于纯 N-API（导出 `napi_module_register`，无 `v8::Isolate` / `node_module_register` 依赖），在 Node `v22.19.0` 及 Electron `35.7.5` 下均可正常加载（导出 `196` 个符号）。
- `vendor/c3d/`：不存在。`forge.config.js` 已增加保护逻辑：当 `vendor/c3d` 缺失且预编译 `build/Release/c3d.node` 存在时，自动写入 `build/Release/.forge-meta`，避免 `@electron/rebuild` 触发 `node-gyp rebuild` 清空 `build/Release/`。
- `license-key.json`：不存在。运行完整 `yarn test` 时，`__tests__/console.ts` 会在导入 `../license-key.json` 时失败。

---

## 2. 已完成的四阶段升级与代码适配

### Stage 1：Node.js v22 基线安装与原生兼容
- `node-gyp`：`^8.4.1` → `^11.5.0`
- `canvas`：`^2.9.3` → `^3.2.3`（N-API 7 预编译支持 Node 22）
- 此前已完成 `generate/src/generate.mjs`（`astyle` → `clang-format`）、`.github/workflows/ci.yml` 与 `src/selection/SelectionProxy.ts` 同步。

### Stage 2：打包与构建工具链
- `@electron-forge/*`：`^6.0.0-beta.61/63` → `^7.11.2`（移除未使用的 `@davidwinter/electron-forge-maker-snap`）
- `electron-rebuild`（`^3.2.7`）→ `@electron/rebuild`（`^3.7.2`）
- Webpack 5 生态：`webpack` `^5.113.0`、`webpack-cli` `^5.1.4`、`webpack-dev-server` `^4.15.2`、`ts-loader` `^9.6.2`、`fork-ts-checker-webpack-plugin` `^9.2.4`、`copy-webpack-plugin` `^14.0.0`、`css-loader` `^7.1.5`、`style-loader` `^4.0.0`、`postcss-loader` `^8.2.2`、`terser-webpack-plugin` `^5.6.1`、`less-loader` `^13.1.1`、`babel-loader` `^10.1.1`
- **`forge.config.js`**：迁移为 Forge 7 插件对象写法 `{ name, config }`，并增加无 `vendor/c3d` 时的 `.forge-meta` 保护。

### Stage 3：Electron 运行时与原生层
- `electron`：`^17.0.0` → `^35.7.5`
- `@electron/remote`：`^1.2.1` → `^2.1.4`
- `node-addon-api`：`^4.0.0` → `^8.9.2`
- **`src/Menu.ts`**：`updateOrbitControls` 返回类型适配为 `Electron.MenuItemConstructorOptions['click']`（Electron 35 将参数 `browserWindow` 改为 `BaseWindow | undefined`）。
- **`src/editor/Clipboard.ts`**：移除未使用的 `import { Item } from 'electron/main'`。

### Stage 4：TypeScript / Jest / ESLint 与核心业务依赖（`three` 暂保留）
- **TypeScript**：`typescript` `^4.4.2` → `^5.9.3`、`@types/node` `^22.7.7`
  - `tsconfig.json`：开启 `"isolatedModules": true`
  - `src/commands/boolean/PossiblyBooleanFactory.ts`：显式标注 `get defaultOperationType(): c3d.OperationType`
  - `src/selection/TypedSelection.ts`：`ControlPointSelection.lookupById` 补齐非空断言
  - `src/editor/Images.ts`：`new Blob([new Uint8Array(data)])` 适配 TS 5.9 `BlobPart` 类型
- **Jest**：`jest` `^29.7.0`、`ts-jest` `^29.4.15`、`@types/jest` `^29.5.14`、`jest-environment-jsdom` `^29.7.0`、`ts-node` `^10.9.2`
  - `jest.config.ts`：添加 `modulePathIgnorePatterns: ["<rootDir>/out/", "<rootDir>/.webpack/"]` 避免 Haste 命名冲突；将 `ts-jest` 配置移至 `transform`（消除 v30 弃用警告）。
- **ESLint**：`eslint` `^9.39.5`、`@typescript-eslint/eslint-plugin` `^8.74.0`、`@typescript-eslint/parser` `^8.74.0`、`eslint-plugin-import` `^2.32.0`
  - 新增 `eslint.config.mjs`（flat config），忽略 `generate/templates/**`、`lib/c3d/**`（保留 `lib/c3d/enums.ts`）、`dist/**`、`out/**`、`.webpack/**`、`.yarn/**`、`node_modules/**`；移除 `.eslintrc.json`，并将 `package.json` 的 `lint` 脚本改为 `eslint .`。
- **核心 UI/样式/文件库**：`preact` `^10.29.8`、`tailwindcss` `^3.4.19`、`autoprefixer` `^10.7.1`、`postcss` `^8.5.34`、`fs-extra` `^11.4.1`
  - `src/components/dialog/NumberScrubber.tsx`：`div` 上的 `disabled` 属性改为 `aria-disabled`
  - `src/components/outliner/OutlinerItems.tsx`：`spellCheck` 改为 `spellcheck`

---

## 3. 暂留与后续待办

1. **`three`（`^0.140.0`）与 `@types/three`（`0.139.0`）**：
   - 本次按计划暂保留在 `0.140.0` / `0.139.0`；`src/components/viewport/OutlinePass.js`、`Viewport.tsx`、`VisualModel.ts`、`ExportFactory.ts`、`Images.ts` 等大量使用 `sRGBEncoding`、`PlaneBufferGeometry`、`mergeBufferGeometries`、`GammaCorrectionShader` 与底层 `ShaderChunk`。
   - 后续在具备交互式 Electron GUI 渲染验证和 `license-key.json` 测试条件后，再单独升级 `three` 并全量测试渲染与几何交互。
2. **完整 Jest 测试套件**：
   - 补充 `license-key.json` 后运行 `yarn test` 完成全量几何与 jsdom 测试验证。
3. **运行时 GUI 验证**：
   - 在本机桌面环境中运行 `yarn start` 或启动打包产物 `out/plasticity-win32-x64/plasticity.exe`，确认 Electron 35 窗口、WebGL 视口与 `c3d.node` 交互正常。
