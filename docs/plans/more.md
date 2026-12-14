**审核结论：目前仍有大量几何建模命令使用 Three.js 参与几何计算，尚未完全实现 SMLib 负责几何建模、Three.js 负责显示的架构。**

本次审核基于当前 `master` 分支，提交 `cded9b89`。

## 一、整体统计

通过 TypeScript 静态分析及转译后的运行时依赖检查，得到以下结果。

| 范围 | 文件总数 | 引用 Three.js | 运行时依赖 Three.js |
|---|---:|---:|---:|
| Factory 建模工厂 | 48 | 34 | 29 |
| Command 命令 | 38 | 19 | 16 |
| commands 全部文件 | 155 | 73 | 65 |

其中约 **60% 的建模工厂存在 Three.js 运行时直接依赖**。这些依赖包含几何计算、参数处理和显示辅助，不能全部视为几何内核问题。

## 二、明确存在的几何计算问题

以下是已经核实的典型案例。

| 优先级 | 建模功能 | Three.js 参与的计算 | 代码位置 |
|---|---|---|---|
| P0 | 捕捉交点 | 无限直线求交、平行判断、距离容差 | [CrossPointDatabase.ts](C:/dev/github/crane3d/Crane3d/src/editor/curves/CrossPointDatabase.ts:20) |
| P0 | 三点圆 | 外接圆圆心、法向、半径 | [CircleFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/circle/CircleFactory.ts:18) |
| P0 | 圆弧 | 方向、象限、夹角 | [ArcFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/arc/ArcFactory.ts:21) |
| P0 | 椭圆 | 长短轴、法向、短半径 | [EllipseFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/ellipse/EllipseFactory.ts:12) |
| P0 | 切割 | 切割平面、包围盒相交判断 | [CutFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/boolean/CutFactory.ts:68) |
| P1 | 矩形 | 正交基、角点、法向 | [RectangleFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/rect/RectangleFactory.ts:23) |
| P1 | 长方体 | 局部坐标系、方向、变换 | [BoxFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/box/BoxFactory.ts:80) |
| P1 | 轮廓编辑 | 偏移方向、顶点位置重算 | [ModifyContourSegmentFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/modify_contour/ModifyContourSegmentFactory.ts:116) |
| P1 | 轮廓圆角 | 顶点去重、夹角、旋转轴 | [ContourFilletFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/modify_contour/ContourFilletFactory.ts:208) |
| P2 | 阵列 | 平移、旋转矩阵生成 | [ArrayFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/array/ArrayFactory.ts:79) |
| P2 | 镜像 | 镜像平面、偏移方向 | [MirrorFactory.ts](C:/dev/github/crane3d/Crane3d/src/commands/mirror/MirrorFactory.ts:129) |

### 特别发现：选点求交出现了回退

之前实现的 SMLib 原生 `intersectAxes` 接口，在当前版本中已经找不到了。

目前 [CrossPointDatabase.ts](C:/dev/github/crane3d/Crane3d/src/editor/curves/CrossPointDatabase.ts:20) 又使用 Three.js 自行计算直线交点：

```typescript
const w = new THREE.Vector3().subVectors(a.origin, b.origin);
const bDot = d1.dot(d2);
const denom = 1 - bDot * bDot;
if (denom < 1e-10) return undefined;
```

Git 历史显示，`intersectAxes` 接口在 `4b4d12c0` 中被移除。

**建议优先恢复原生 SMLib 求交能力。**

## 三、目前哪些功能已经使用 SMLib

部分命令已经正确调用 SMLib 创建最终几何对象。

| 功能 | SMLib 接口 |
|---|---|
| 直线 | `curves.createLine()` |
| 三点圆弧 | `curves.createArc3Pt()` |
| 圆 | `curves.createCircle()` |
| 椭圆 | `curves.createEllipse()` |
| 平面投影 | `curves.projectCurveToPlane()` |
| 布尔运算 | `solids.booleanUnion/Subtract/Intersect()` |
| 镜像 | `solids.mirrorHandle()` |
| 切割 | `solids.cutBrep()` |
| 曲线求交 | `queries.intersectCurves()` |

问题在于部分命令的关键几何参数仍由 Three.js 预先计算。

例如三点圆目前的执行流程：

```text
用户选择三个点
    ↓
Three.js 计算圆心、半径、法向
    ↓
SMLib createCircle
    ↓
生成曲线 HandleRef
```

建议调整为：

```text
用户选择三个点
    ↓
SMLib createCircle3Pt
    ↓
SMLib 求解圆心、半径、法向及退化条件
    ↓
生成曲线 HandleRef
    ↓
Three.js 显示
```

## 四、建议明确架构边界

| 功能 | 应由谁负责 |
|---|---|
| NURBS 曲线、曲面 | SMLib |
| B-Rep 拓扑 | SMLib |
| 几何求交、投影、距离 | SMLib |
| 圆心、半径、法向求解 | SMLib |
| 精确捕捉、切点、交点 | SMLib |
| 几何容差、退化判断 | SMLib |
| 实体布尔、倒角、拉伸 | SMLib |
| 相机、视口 | Three.js |
| WebGL 渲染 | Three.js |
| Gizmo、辅助线显示 | Three.js |
| 鼠标交互、屏幕坐标转换 | Three.js |

## 五、现有审计工具的不足

之前的 `tools/audit-kernel.cjs` 主要检查旧 C3D 兼容接口。即使旧接口引用全部清零，仍可能存在大量 Three.js 自行实现的几何算法。

建议增加专项审计工具 `tools/audit-three-geometry.cjs`，重点检查：

- `crossVectors`、`dot`、`angleTo`
- `distanceTo`、`projectOnPlane`
- `THREE.Plane`、`THREE.Box3`
- `THREE.Ray`、`THREE.Line3`
- `Math.acos`、`Math.atan2` 等几何公式
- 自行实现的求交、投影、拟合和容差判断
- 采样后重新构造精确曲线的操作

**我的建议是将“消除 Three.js 对精确几何计算的参与”独立列为下一阶段迁移任务。** 优先处理公共求交与捕捉模块，再处理基础图元和轮廓编辑。

本次仅进行了源码及依赖审核，未修改代码。以上清单是已核实的典型问题，尚未逐个验证全部建模命令的运行路径。