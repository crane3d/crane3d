# Crane3D 待办事项 (TODO)

## 待办事项

- [ ] **扩展 STEP/IGES 转换后端**：为 `tools/cad-converter/` 评估并接入 OpenCASCADE (OCCT)，支持完整的双向格式转换。

## 已完成里程碑

- [x] **历史测试全量迁移至 CI (`v0.7.3`)**：完成全部剩余历史测试套件的 SMLib 适配与清理（移除已废弃 C3D `MeshCreator.test.ts`），修复 `VisualModelBuilder` 控制点缓冲、`RegionManager` 重入队列死锁、`ContourManager` 事务更新与 `ViewportNavigator` 2D Canvas 空上下文保护等 4 处生产代码缺陷，将 `jest.ci.config.ts` 从手动白名单升级为全量 `<rootDir>/__tests__/**/*.test.ts` 自动发现（119 个测试套件 100% 纳入 CI）。
- [x] **Three.js `0.187.0` 升级与无头视觉回归体系 (`v0.7.3`)**：完成 Three.js r140 -> r187 全面升级（`three/addons/*.js`、`ColorManagement`、`OutputPass`、`OutlinePass.ts`、`THREE.Timer`、HiDPI `ViewportNavigatorPass` 与 Gizmo 兼容性适配），并建成 `tools/visual-regression/` 无头渲染截图与像素回归比对工具链。
- [x] **诊断与本地检查体系 (`v0.7.2`)**：实现按会话日志与崩溃报告、内存/句柄监控、`Help` 菜单诊断导出，以及 ASan / 泄漏 / 提交前体检脚本。
- [x] **内核稳定性与启动体验 (`v0.7.2`)**：修复网格化悬垂指针崩溃并重构网格化策略，加固 N-API 边界与建模拖拽容错，修复启动白屏、新建文档清理与崩溃备份恢复。
- [x] **工具链与依赖升级 (`v0.7.2`)**：升级至 Node.js `26.15` LTS、Yarn `4.19`、Electron `45`、Electron Forge `8`、TypeScript `6.0`、Jest `30` 与 ESLint `10`。
- [x] **文档、Wiki 同步与社区规范 (`v0.7.2`)**：补齐命令与功能文档、刷新架构设计文档并建立 `docs/AGENTS.md` 联动规范，配置 GitHub Wiki 自动同步与开源治理文件。
- [x] **SMLib 内核迁移与品牌重构 (`v0.7.1`)**：彻底移除旧版专有内核与许可证依赖，基于 SMLib 完成 73 个建模命令、文档持久化、性能压测、Crane3D 品牌与悬浮 HUD 界面改版，并打通三平台 CI 与打包。
