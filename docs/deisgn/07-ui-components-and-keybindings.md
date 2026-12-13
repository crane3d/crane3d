# 07. UI 组件体系、面板布局与快捷键引擎

## 1. Web Components + Preact 轻量架构 (`src/components/`)

Plasticity 没有采用重型单页应用框架，而是将 **Preact**（`^10.29.8`）与原生 **Custom Elements（Web Components）** 结合：每个 UI 区域都注册为独立的 `<plasticity-*>` 自定义标签，通过监听 `EditorSignals` 实现局部响应式重绘。

### 1.1 核心界面模块分布
| 目录 | 自定义元素 / 模块 | 职责说明 |
| :--- | :--- | :--- |
| **`viewport/`** | `<plasticity-viewport>` | 主 3D WebGL 画布、多视口分割管理、右上角导航指示器 |
| **`toolbar/`** | `<plasticity-toolbar>`, `Palette.tsx` | 底部/侧边建模工具栏、动态上下文命令面板与按钮组 |
| **`dialog/`** | `<plasticity-dialog>`, `Prompt.tsx`, `NumberScrubber.tsx` | 命令执行时的浮动参数面板、步骤提示条与可拖拽数值微调器 |
| **`outliner/`** | `<plasticity-outliner>`, `OutlinerItems.tsx` | 场景大纲树（实体、曲线、分组、空物体、图层管理与重命名） |
| **`planes/`** | `<plasticity-planes>` | 自定义构造平面（Construction Planes）列表与一键视图对齐 |
| **`snaps/`** | `<plasticity-snaps>` | 捕捉开关面板（端点、中点、圆心、切线、网格等） |
| **`pane/`** | `<plasticity-pane-axis>` | 可拖拽调整比例的弹性分屏布局容器 |
| **`undo-history/`** | `<plasticity-undo-history>` | 可视化历史操作记录面板 |
| **`title-bar/` & `menu/`** | `<plasticity-titlebar>`, `<plasticity-menu>` | 无边框窗口自定义标题栏与上下文菜单 |
| **`tooltip/` & `stats/`** | `<plasticity-tooltip>`, `<plasticity-stats>` | 自动关联当前快捷键提示的 Tooltip 与帧率性能监控 |

---

## 2. 上下文敏感快捷键引擎 (`atom-keymap-plasticity`)

Plasticity 移植并定制了 Atom 编辑器的 CSS 选择器级快捷键引擎（`atom-keymap-plasticity`）：

* **基于 DOM 状态的上下文匹配**：快捷键绑定不仅依赖按键组合，还通过 CSS 选择器匹配当前应用状态（定义于 `src/startup/default-keymap.ts`）。例如：
  * 无命令运行时（默认状态）：按 `E` 触发挤出，按 `B` 触发倒角。
  * 矩形命令激活时（`[command='edit-center-rectangle'] plasticity-viewport`）：按 `D` 切换宽高数值输入。
  * Gizmo 拖拽激活时：按 `X` / `Y` / `Z` 锁定单轴约束。
* **用户自定义覆盖 (`src/startup/ConfigFiles.ts` & `dot-plasticity/`)**：
  * 启动时从默认配置目录加载 `keymap.json`、主题配色与偏好设置，允许用户通过 JSON 自定义键位映射。
  * `<plasticity-tooltip>` 会实时查询 `KeymapManager`，在悬停提示中动态渲染当前生效的快捷键徽标。
