目前项目的核心问题是 **C3D 二进制库已经移除，但上层业务代码的迁移尚未完成**。之前文档中标记的迁移完成率 100% 并不准确。

## 1. 旧内核引用有什么特点

项目中存在一个兼容层 [compat-types.ts](C:/dev/github/crane3d/Crane3d/src/kernel/compat-types.ts)，通过 JavaScript Proxy 模拟旧内核接口。

例如：

```typescript
import * as gk from '../../kernel/kernel';

new gk.CartPoint3D(0, 0, 0);
new gk.Line3D(start, end);
gk.ActionSolid.UnionResult_async(...);
```

这些代码能够通过 TypeScript 编译，但运行时会抛出 `KernelNotMigratedError`。

还有几种更隐蔽的情况：

| 引用方式 | 表现 |
|---|---|
| `new gk.XXX()` | 构造时抛异常 |
| `gk.ActionXXX.method()` | 调用时抛异常 |
| `instanceof gk.Solid` | 始终返回 false，导致逻辑分支失效 |
| `item.GetSpaceItem()` | SMLib HandleRef 缺少对应方法 |
| `item.Duplicate()` | 旧对象模型的方法调用失败 |
| `gk.OperationType.Union` | 兼容枚举，目前可以使用 |

这也是为什么编译通过、单元测试通过，实际操作仍然报错。

## 2. 如何找出全部引用

我已经编写了静态分析工具 [audit-kernel.cjs](C:/dev/github/crane3d/Crane3d/tools/audit-kernel.cjs)，使用 TypeScript 语法树和类型检查器扫描。

查看汇总：

```powershell
node tools/audit-kernel.cjs --summary
```

查看具体文件、行号和调用方式：

```powershell
node tools/audit-kernel.cjs
```

导出清单：

```powershell
node tools/audit-kernel.cjs > kernel-audit.txt
```

**本次扫描结果共涉及 53 个源码文件。**

| 类型 | 数量 |
|---|---:|
| 旧构造函数 | 260 |
| 旧接口直接调用 | 91 |
| instanceof 判断 | 61 |
| 其他直接引用 | 1 |
| 需要人工核实的实例方法 | 477 |
| **合计** | **890** |

其中 477 处属于候选项，需要结合上下文确认。动态属性访问等情况还需要运行时测试补充。

引用最集中的文件如下。

| 文件 | 数量 |
|---|---:|
| ModifyContourSegmentFactory.ts | 129 |
| Conversion.ts | 122 |
| OffsetContourFactory.ts | 52 |
| CutFactory.ts | 46 |
| MeshCreator.ts | 40 |
| SweepFactory.ts | 36 |
| PlanarCurveDatabase.ts | 35 |
| OffsetFaceFactory.ts | 30 |
| MirrorFactory.ts | 28 |
| ModifyContourPointFactory.ts | 27 |

## 3. 如何全部迁移到 SMLib

建议统一通过现有的 [IKernel 接口](C:/dev/github/crane3d/Crane3d/src/kernel/interfaces.ts) 迁移。

| 旧内核接口 | SMLib 替代方案 |
|---|---|
| `gk.CartPoint3D` | `Vec3` |
| `gk.Line3D` | `kernel.curves.createLine()` |
| `gk.Matrix3D` | `Mat4` |
| `Duplicate()` | `kernel.lifecycle.cloneHandle()` |
| `Transform()` | `kernel.lifecycle.transformHandle()` |
| `GetCube()` | `kernel.queries.getBoundingBox()` |
| `CurveCurveIntersection3D()` | `kernel.queries.intersectCurves()` |
| `NearPointProjection()` | `closestPointOnCurve()` / `closestPointOnFace()` |
| `gk.ActionSolid` | `kernel.solids.*` |
| `gk.Contour3D` | SMLib 曲线组合及轮廓编辑接口，需补充部分能力 |

对于尚未暴露的功能，直接扩展 SMLib C++ 绑定。

```text
建模命令 / Factory
        ↓
IKernel 接口
        ↓
SmlibKernel
        ↓
N-API addon.cc
        ↓
SMLib C++ 几何内核
```

**几何计算统一交给 SMLib，Three.js 负责显示和视口交互。**

## 4. 建议迁移顺序

| 优先级 | 模块 |
|---|---|
| P0 | PointPicker、SnapManager、Conversion、GeometryFactory |
| P1 | 直线、圆、矩形、曲线、轮廓编辑 |
| P2 | 拉伸、旋转、切割、布尔、倒角 |
| P3 | Sweep、Pipe、Offset、复杂曲面 |
| P4 | 删除兼容代理、清理旧类型、完整交互测试 |

最终验收应包括兼容代理调用清零、全部测试通过，以及 Electron 实际建模操作验证。

另外，PointPicker 测试中仍有 17 项涉及旧面、曲线接口的失败。SMLib 曲线目前也跳过了尚未迁移的自动轮廓编辑功能。

**建议接下来将消除旧内核兼容层作为一个独立的迁移阶段，以这份扫描清单为基准逐项完成。**