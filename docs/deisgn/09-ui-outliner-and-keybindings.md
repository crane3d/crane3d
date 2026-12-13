# 09. 用户界面、大纲视图与快捷键配置 (UI, Outliner & Keybindings)

> 对齐 DeepWiki 章节：`User Interface`, `Toolbar and Command Palette`, `Outliner`, `Keybindings and Configuration`  
> 核心源码：`src/components/*`, `src/startup/*`, `dot-plasticity/*`

---

## 1. Web Components + Preact 界面架构

渲染进程（`src/renderer.ts`）通过向各个模块工厂函数传入 `editor` 实例，注册一系列原生自定义元素（`<plasticity-*>`），内部使用 Preact 渲染 JSX 并结合 Tailwind CSS（`tailwind.config.js` + CSS 变量主题）进行样式控制：

```text
body (src/index.html)
 ├── <plasticity-titlebar>           # 自定义无边框标题栏、文件/设置菜单、非 macOS 窗口控制按钮
 └── Resizable Pane System           # 可拖拽分割条 (plasticity-pane-resize-handle)
      ├── Left Pane:  <plasticity-outliner>       # 场景大纲树
      ├── Center Pane: <plasticity-viewport>      # 主 3D 视口
      │    ├── <plasticity-viewport-header>       # 选择模式切换 (1~4) 与视图/X-Ray/材质开关
      │    ├── <plasticity-palette>               # 右侧固定创建工具面板
      │    ├── <plasticity-toolbar>               # 底部上下文敏感命令栏
      │    ├── <plasticity-keybindings>           # 右下角当前可用快捷键提示
      │    ├── <plasticity-dialog>                # 命令运行时的浮动参数面板
      │    └── <plasticity-snap-overlay>          # 3D 捕捉图标覆盖层
      └── Right Pane: <plasticity-snaps> / <plasticity-planes> / <plasticity-stats>
```

---

## 2. 工具栏与命令面板 (`Toolbar.tsx` & `Palette.tsx`)

* **底部上下文工具栏 (`<plasticity-toolbar>`)**：
  * 由内部 `Model` 类实时分析 `SelectionDatabase` 当前选区（曲线、实体、面、边、控制点），动态生成分组按钮：
    1. 空间变换（Move / Rotate / Scale）
    2. 扫掠操作（Extrude / Revolution / Loft）
    3. 修改操作（Shell / Fillet / Mirror）
    4. 布尔运算（Union / Difference / Intersection）
    5. 复制阵列（Duplicate / Array）
    6. 独立的圆形删除按钮（`Delete`）
* **右侧创建命令面板 (`<plasticity-palette>`)**：
  * 固定展示**曲线创建组**与**实体创建组**。
  * 支持 **`ButtonGroup` 长按展开机制**：短按执行组内默认第一个命令，按住或拖拽指针超过阈值则弹出子菜单选择同类变体（如中心圆 / 两点圆 / 三点圆）。

---

## 3. 场景大纲视图 (`src/components/outliner/`)

* **数据扁平化 (`FlattenOutline.ts`)**：`flatten()` 函数遍历 `Scene` 层级树，仅展开 `expandedGroups` 集合中包含的组 ID，将树状结构转换为带缩进层级（`indent`）的扁平列表供虚拟列表渲染。
* **节点识别 (`Nodes.item2key`)**：为 `Item`、`Group`、`VirtualGroup` 与 `Empty` 生成唯一 `NodeKey`，绑定双击重命名（`SetNameCommand`）、可见性/隐藏/可选性切换（`ToggleVisibilityCommand` 等）以及批量打组（`GroupSelectedCommand`）。

---

## 4. 快捷键引擎与用户配置 (`src/startup/ConfigFiles.ts` & `default-keymap.ts`)

### 4.1 配置文件目录 (`~/.plasticity/`)
首次启动时，`ConfigFiles.create()` 自动将默认配置复制到用户主目录 `~/.plasticity/`（使用 JSON5 格式，支持注释）：
* **`keymap.json`**：自定义键盘与鼠标按键绑定（覆盖 `default-keymap.ts`）。
* **`theme.json`**：自定义界面色板（覆盖 `default-theme.js` 并注入 CSS 变量 `--viewport`、`--neutral-*`、`--accent-*`）。
* **`settings.json`**：应用偏好设置。

### 4.2 上下文敏感快捷键语法 (`atom-keymap-plasticity`)
快捷键通过 CSS 选择器匹配当前 DOM 与命令状态，支持修饰键（`shift-`、`ctrl-`、`alt-`、`cmd-`）、按键释放（`^tab`）、鼠标按键（`mouse0/1/2`）与滚轮（`wheel+up/down`）：

| 上下文选择器示例 | 按键示例 | 触发动作 |
| :--- | :--- | :--- |
| `body:not([gizmo])` | `g` / `r` / `s` / `e` / `b` / `q` | 移动 / 旋转 / 缩放 / 挤出 / 圆角 / 布尔 |
| `plasticity-viewport` | `1` / `2` / `3` / `4` / `Tab` | 切换控制点 / 边 / 面 / 实体 / 全选模式 |
| `[command='cylinder'] plasticity-viewport` | `q` / `w` / `e` / `d` / `f` | 命令激活期间切换布尔模式或聚焦高度/半径手柄 |

### 4.3 导航预设与紧急重置
* **导航预设 (`ConfigFiles.updateOrbitControls`)**：支持在菜单中一键切换 `Default`、`Blender`、`Maya`、`Moi3D`、`3ds Max` 与 `Touchpad` 鼠标导航习惯。
* **紧急重置**：在帮助菜单执行重置（`Ctrl+Shift+Alt+N`）可调用 `TempDir.clear()` 清理临时备份并重启应用。
