# 08. 曲线轮廓编辑、面修改、变换 Gizmo 与镜像对称

> 对齐 DeepWiki 章节：`Curve and Contour Editing`, `Face Modification`, `Transformation Gizmos`, `Mirror and Symmetry`  
> 核心源码：`src/commands/modify_contour/*`, `src/commands/modifyface/*`, `src/commands/fillet/FilletGizmo.ts`, `src/commands/translate/*`, `src/commands/mirror/*`

---

## 1. 曲线与轮廓编辑 (`src/commands/modify_contour/`)

`ModifyContourFactory` 为多段线、圆弧与复合轮廓（`Contour3D`）提供统一编辑入口，根据 `mode` 委托给三个专用子工厂：

* **控制点编辑 (`ModifyContourPointFactory`)**：
  * 通过 `computeControlPointInfo()` 识别控制点在段内的位置类型（首点 `first`、末点 `last`、中间点 `other` 及段间连接点 `junction`）。
  * 派生出 `MoveContourPointFactory`（平移）、`ScaleContourPointFactory` / `FreestyleScaleContourPointFactory`（缩放）、`RotateContourPointFactory`（旋转）与 `RemoveContourPointFactory`（删除控制点），在修改点位的同时保持相邻段连接性。
* **轮廓段偏移 (`ModifyContourSegmentFactory`)**：
  * 计算目标段法向与相邻段夹角，针对直线段创建平行线、针对圆弧段调整半径，并自动求解新偏移段与邻接段的交点以重建完整轮廓（同时保留已有圆角）。
* **轮廓圆角 (`ContourFilletFactory`)**：
  * 通过 `cornerInfo()` 分析拐角角度，在指定角点插入相切圆弧并裁剪原线段。

---

## 2. 面修改操作 (`src/commands/modifyface/` & `src/commands/fillet/`)

* **`ModifyFaceFactory` 基类**：封装 C3D 内核的 `FaceModifiedSolid` 操作，派生出：
  * **`OffsetFaceFactory` / `MultiOffsetFactory` / `OffsetOrThickFaceFactory`**：沿面法向推拉偏移面（支持拔模角 `angle`），并支持一键切换为生成独立加厚新实体（`newBody`）；内置 `FaceCollector` 自动收集平滑相切面。
  * **`FilletFaceFactory` & `FilletSolidGizmo`**：支持在 **Fillet（圆角）** 与 **Chamfer（倒角）** 模式间切换，支持主半径手柄、倒角角度手柄以及沿边添加多个变半径控制点（`addVariable`）。
  * **其他专用面操作**：`RemoveFaceFactory`（删面补洞）、`CreateFaceFactory`、`ActionFaceFactory`（移动面）、`SuppleFaceFactory`、`PurifyFaceFactory`、`MergerFaceFactory`、`UnitedFaceFactory`。
* **`DraftSolidFactory`**：基于枢轴点（`pivot`）、轴向（`axis`）与拔模角度（`angle`）调用 `c3d.ActionSolid.DraftSolid_async` 为模具设计面添加拔模斜度，交互期间显示原实体幻影参考。

---

## 3. 3D 变换 Gizmo 体系 (`src/commands/translate/`)

所有复合 Gizmo 均继承自 `CompositeGizmo`，由基础原子 Gizmo 组合而成，并采用统一的颜色编码（**X=红、Y=绿、Z=蓝、XY=黄、YZ=青、XZ=品红、屏幕/统一缩放=白**）：

| 复合 Gizmo | 子组件构成 | 状态机与辅助器 |
| :--- | :--- | :--- |
| **`MoveGizmo`** | 3 个 `MoveAxisGizmo`（单轴箭头） + 3 个 `PlanarMoveGizmo`（平面手柄） + 1 个 `CircleMoveGizmo`（屏幕空间移动） | `VectorStateMachine`、`AxisHelper` |
| **`RotateGizmo`** | 3 个 `AxisAngleGizmo`（三轴旋转环） + 1 个 `AngleGizmo`（屏幕平面旋转） + 背面遮挡器（Occluder） | `QuaternionStateMachine`、`NumberHelper`（实时显示旋转度数） |
| **`ScaleGizmo`** | 3 个 `ScaleAxisGizmo`（单轴方块手柄） + 3 个 `PlanarScaleGizmo`（双轴缩放） + 1 个 `CircleScaleGizmo`（等比缩放） | `MagnitudeStateMachine`、`DashedLineMagnitudeHelper` |

---

## 4. 镜像与对称系统 (`src/commands/mirror/`)

镜像与对称操作由 `MirrorCommand`（六向轴对称平面 Gizmo）和 `FreestyleMirrorCommand`（自由三点定平面）驱动，底层包含三层工厂：

1. **`MirrorFactory`**：适用于通用对象（含曲线），通过 `c3d.Matrix3D.Symmetry(offset, normal)` 创建对称变换副本。
2. **`SymmetryFactory`**：专用于实体（`Solid`），结合 `shouldCut`（沿对称面切割）与 `shouldUnion`（合并原体与镜像体）组合产生四种建模结果：

| `shouldCut` | `shouldUnion` | 最终几何结果 |
| :---: | :---: | :--- |
| `true` | `true` | 调用 `SymmetrySolid_async` 沿对称面切开并镜像合并为单个对称实体 |
| `true` | `false` | 沿对称面切开并保留原半体与镜像半体两个独立实体 |
| `false` | `true` | 保留完整原实体并与镜像副本执行 `UnionResult_async` 合并 |
| `false` | `false` | 保留完整原实体与镜像副本两个独立实体 |

3. **`MultiSymmetryFactory`**：为多选实体批量创建 `SymmetryFactory` 实例并同步代理参数。
