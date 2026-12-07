# Crane3D 升级待办事项 (TODO)

## 待升级组件：`electron`（当前暂锁版本：`^19.1.9`）与原生模块 `c3d.node`

### 1. 暂缓升级的原因
- 目前项目使用的是预编译的 `build/Release/c3d.node`，且工作区缺少 `vendor/c3d` 头文件与库文件，暂时无法重新编译 C++ 原生模块。
- **Electron 21+（例如 `electron@^35.7.5`）默认强制启用了 V8 Memory Cage / Sandbox**，禁止通过 `napi_create_external_arraybuffer` 将 V8 堆外的 C++ 裸指针直接包装为外部 `ArrayBuffer`（渲染进程会抛出 `Error: External buffers are not allowed`）。
- 现成 `c3d.node` 中存在外部 `ArrayBuffer` 包装逻辑，在开启 `NAPI_DISABLE_CPP_EXCEPTIONS` 的情况下会触发：
  - `FATAL ERROR: Error::New napi_get_last_error_info`（调用链：`MeshCreator.ts` -> `Mesh::GetBuffers` / `Grid::GetBuffers`）。
- **Electron `19.1.9`** 是强制限制之前的稳定版本，因此先将 `electron` 回退到 `^19.1.9` 保证现有预编译 `c3d.node` 正常启动与建模渲染。

### 2. 后续升级 `electron` 到 `35.x+` 的步骤
在具备 `vendor/c3d` 编译环境后，按以下步骤完成升级：

1. **准备 C3D 内核依赖**
   - 将对应平台的 C3D 头文件与库文件放入 `vendor/c3d/`（参考 `.github/workflows/ci.yml` 与 `generate/templates/binding.gyp`）。
2. **改造 C++ 绑定中的 External ArrayBuffer**
   - 修改 `generate/manual/src/MeshAddon.cc`：
     - `Grid::GetBuffers`（第 18–23 行）与 `getBuffer`（第 36–41 行）中的 `Napi::ArrayBuffer::New(env, (void *)ptr, byteLength)`，改为先分配 V8 托管内存 `Napi::ArrayBuffer::New(env, byteLength)` 再使用 `memcpy(buf.Data(), ptr, byteLength)`（或 `Napi::ArrayBuffer::Copy`）。
   - 修改 `generate/manual/src/SolidDuplicateAddon.cc`：
     - `_SolidDuplicate::GetBuffers`（第 16–26 行）中的 `originalFaceIds`、`copyFaceIds`、`originalEdgeIds`、`copyEdgeIds` 同理改为 V8 托管 `ArrayBuffer` + 拷贝（并注意修正原代码第 22 行 `oeBuf` 误用了 `copyEdgeIds` 的问题）。
3. **重新生成并编译 `c3d.node`**
   - 运行 `yarn generate` 更新 `lib/c3d/` 与 `binding.gyp`。
   - 运行 `yarn rebuild`（或 `@electron/rebuild`）重新生成 `build/Release/c3d.node`。
4. **升级 `electron`**
   - 执行 `yarn add -D electron@^35.7.5`（或目标 LTS 版本）。
   - 验证 `yarn start`、`yarn package` 以及实际建模（生成网格 / 复制实体）操作无崩溃。

---

## 其他后续升级项
- **`three` (`^0.140.0`) 与 `@types/three` (`0.139.0`)**：API 跨版本变更较大，后续单独升级并适配渲染与几何模块。
- **Jest 单元测试运行时依赖**：目前运行 `yarn test` 仍需在根目录提供 `license-key.json`（见 `__tests__/console.ts`）。
