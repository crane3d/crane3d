# 06. 几何命令架构与创建命令 (Geometry Commands & Creation Commands)

> 对齐 DeepWiki 章节：`Geometry Commands`, `Creation Commands`  
> 核心源码：`src/command/GeometryFactory.ts`, `src/commands/GeometryCommands.ts`, `src/components/toolbar/icons.ts`

---

## 1. Command-Factory 分离模式 (`GeometryCommands`)

Plasticity 中所有建模命令（汇总于 `src/commands/GeometryCommands.ts`）均遵循 **交互控制（Command）与几何计算（GeometryFactory）严格分离** 的架构：

```mermaid
graph TD
    UI["UI (Toolbar / Palette / Shortcut)"] -->|"triggers"| CommandExecutor["CommandExecutor"]
    CommandExecutor -->|"executes"| GeometryCommand["GeometryCommand"]
    GeometryCommand -->|"configures"| GeometryFactory["GeometryFactory"]
    GeometryFactory -->|"creates/modifies"| GeometryDB["GeometryDatabase"]
    GeometryFactory -->|"calls"| C3D["C3D Kernel"]
```

* **注册机制 (`icons.ts`)**：启动时遍历 `GeometryCommands.ts` 导出的所有命令类，按 `command:${Command.identifier}` 格式注册到 `editor.registry` 的 `plasticity-viewport` 作用域下。
* **上下文敏感过滤 (`Toolbar.tsx`)**：工具栏读取 `SelectionDatabase` 当前选中的拓扑类型，动态筛选并展示当前可执行的相关命令。

---

## 2. `GeometryFactory` 状态机与生命周期 (`src/command/GeometryFactory.ts`)

`GeometryFactory` 继承自 `AbstractGeometryFactory` 与 `AbstractFactory`，内置状态机以安全处理高频参数拖拽与异步 C3D 内核计算：

```mermaid
stateDiagram-v2
    [*] --> none
    none --> updating: update()
    failed --> updating: update()
    updated --> updating: update()
    
    updating --> failed: error
    updating --> updated: success
    
    none --> committed: commit()
    updated --> committed: commit()
    failed --> committed: commit()
    updating --> committed: commit()
    
    none --> cancelled: cancel()
    updated --> cancelled: cancel()
    failed --> cancelled: cancel()
    updating --> cancelled: cancel()
    
    committed --> [*]
    cancelled --> [*]
```

* **`update()`**：在参数变化时调用 `calculate()`（异步调用 C3D 内核）与 `calculatePhantoms()`，将生成的临时预览对象写入 `GeometryDatabase` 的临时场景，并派发 `factoryUpdated` 信号。
* **`commit()`**：用户确认后，执行最终计算并将结果正式提交至 `GeometryDatabase`，同时清理临时与幻影对象。
* **`cancel()`**：用户按 `Esc` 或中断命令时，销毁所有临时几何体并调用 `restoreOriginalItems()` 恢复原始模型。

---

## 3. 创建命令体系 (Creation Commands)

创建命令负责在场景中从零生成新的曲线、基本体与 3D 实体，共包含 20 个内置命令：

| 类别 | 命令列表 | 说明 |
| :--- | :--- | :--- |
| **圆与圆弧** | `CenterCircleCommand`、`TwoPointCircleCommand`、`ThreePointCircleCommand`、`CenterPointArcCommand`、`ThreePointArcCommand` | 支持圆心半径、两点直径、三点定圆及圆弧创建 |
| **椭圆与多边形** | `CenterEllipseCommand`、`ThreePointEllipseCommand`、`PolygonCommand` | 支持中心/三点椭圆及指定边数的正多边形 |
| **矩形与长方体** | `CenterRectangleCommand`、`CornerRectangleCommand`、`ThreePointRectangleCommand`、`CenterBoxCommand`、`CornerBoxCommand`、`ThreePointBoxCommand` | 支持中心点、对角点与三点定向方式创建 2D 矩形与 3D 长方体 |
| **曲线与螺旋线** | `LineCommand`、`CurveCommand`、`SpiralCommand`、`CharacterCurveCommand` | 支持直线段、自由样条曲线、螺旋线及自定义数学函数曲线 |
| **基本实体** | `SphereCommand`、`CylinderCommand` | 创建球体与圆柱体 |

---

## 4. 平面曲线与自动面域提取 (`PlanarCurveDatabase` & `RegionManager`)

当用户使用创建命令生成 2D 平面曲线（如圆、矩形、相交多段线）时，系统会自动触发面域识别流水线：

```mermaid
graph TD
    CurveFactory["Curve Factory"] -->|"addItem()"| GeometryDB["GeometryDatabase"]
    GeometryDB --> PlanarCurveDB["PlanarCurveDatabase"]
    PlanarCurveDB -->|"检测共面曲线与交点"| RegionManager["RegionManager"]
    RegionManager -->|"自动生成闭合面域"| Region["PlaneInstance<Region>"]
    Region -->|"作为 automatics 存入"| GeometryDB
```

* `PlanarCurveDatabase` 自动检测共面曲线及其交点，切割出所有最小闭合环路。
* `RegionManager` 将闭合环路转化为 `PlaneInstance<Region>` 并标记为 `automatics` 存入 `GeometryDatabase`，用户可直接选中任意闭合子区域执行拉伸（Extrude）生成 3D 实体。
