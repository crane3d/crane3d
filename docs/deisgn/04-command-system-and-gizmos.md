# 04. 命令系统、异步取消流与 3D Gizmo 交互

## 1. 基于 `CancellablePromise` 的命令协程模型

CAD 建模命令通常包含多阶段交互（例如：`Loft` 需要依次选择多个截面轮廓 -> 可选引导线 -> 调整连续性参数 -> 确认或按 Esc 取消）。Plasticity 没有使用繁琐的显式状态机枚举，而是利用 **`CancellablePromise`**（`src/util/CancellablePromise.ts`）将多步交互写为线性的 `async/await` 协程：

* **资源自动注册与清理 (`CancellableRegistor.ts`)**：命令执行期间创建的临时预览几何体、3D Gizmo、事件监听器与键盘拦截器均注册到当前 `Command` 上下文中。
* **中断与回滚语义**：当用户按下 `Esc`、右键取消或启动新命令时，`CommandExecutor` 调用当前命令的 `cancel()`，沿调用链向上传播中断信号，自动销毁临时预览与 Gizmo 并恢复 `GeometryDatabase` 原状。
* **Quasimode（准模式， `Quasimode.ts`）**：支持在主命令运行期间临时切入子交互模式（如调整辅助参考点或临时切换视图），完成后无缝返回主命令协程。

---

## 2. `Command` 与 `GeometryFactory` 分离架构

所有建模工具（位于 `src/commands/<tool>/`）均遵循 **交互控制（Command）与几何计算（GeometryFactory）分离** 的设计：

```text
src/commands/fillet/
├── FilletCommand.ts      # 交互编排：拾取目标边、绑定 FilletGizmo 与 FilletDialog、响应确认/取消
├── FilletFactory.ts      # 纯几何逻辑：持有 radius/chamfer 等参数，调用 C3D 生成倒角实体
├── FilletGizmo.ts        # 3D 视口直接操纵手柄（拖拽箭头实时修改 radius）
└── FilletDialog.tsx      # 右上角浮动参数面板（输入精确数值、切换模式）
```

### 2.1 `GeometryFactory` 与 `FactoryBuilder.ts`
* **基类 (`GeometryFactory.ts`)**：封装参数管理、临时实体替换（`update()`）、异步任务串行化（`SequentialExecutor`）与最终提交（`commit()`）。
* **组合工厂 (`MultiFactory.ts` & `FactoryBuilder.ts`)**：支持将多个独立子工厂组合为批量操作（例如同时对多个不相连实体执行拉伸或布尔运算），并通过 `@delegate` 装饰器自动代理属性读写。

---

## 3. 3D Gizmo 操纵器体系

Plasticity 强调在 3D 视口内直接拖拽完成参数调整，减少对传统对话框的依赖：

| 核心类 | 职责 |
| :--- | :--- |
| **`AbstractGizmo.ts`** | 所有 3D 操纵器的基类：管理 Three.js 辅助网格、鼠标悬停高亮、拖拽射线投影平面与数值增量映射 |
| **`CompositeGizmo.ts`** | 组合多个基础 Gizmo（如移动/旋转/缩放三轴组合手柄），统一协调互斥激活与事件分发 |
| **`MiniGizmos.ts`** | 内置常用轻量级手柄库：直线距离箭头（`DistanceGizmo`）、角度圆弧手柄（`AngleGizmo`）、半径手柄等 |
| **`GizmoMaterials.ts`** | 统一管理 X/Y/Z 轴颜色编码、悬停高亮色与屏幕空间恒定大小缩放 |
| **`AdvancedGizmoTriggerStrategy.ts`** | 处理点击触发与拖拽触发的阈值区分（避免轻微手抖误触发拖拽） |

---

## 4. 命令注册与动态发现 (`src/commands/GeometryCommands.ts`)

* `GeometryCommands.ts` 汇总导出所有内置几何命令类。
* `CommandRegistrar.ts` 在启动时遍历命令元数据，向快捷键系统注册命令标识符（如 `command:fillet`、`command:extrude`），并支持根据当前选区类型（点/线/面/体）动态筛选可执行的上下文推荐命令。
