# 全量几何命令、选项组合与 SMLib C++ 测试补全计划

> 扫描时间：2026-12-14  
> 目标仓库：`crane3d/plasticity`（基线提交：`ab688c554144e78bf0f3465fbcb953a1368da9e3`）  
> 适用规范：遵循 `AGENTS.md` 中的测试与变更记录约定（代码改动后同步更新 `docs/changes.log`）。

---

## 1. 现状盘点（基于仓库实时扫描）

| 维度 | 统计数量 | 现状说明 |
| :--- | :--- | :--- |
| 命令文件 (`src/commands/**/*Command.ts`) | **38** | 涵盖图元、曲线、特征、布尔、直接建模、变换、阵列及辅助命令 |
| 工厂文件 (`src/commands/**/*Factory.ts`) | **48** | 几何核心逻辑入口，部分已直接调用 `kernel.*`，部分待进一步核验/迁移 |
| 命令测试文件 (`__tests__/commands/*.test.ts`) | **45** | 其中 **16** 个已纳入 `jest.ci.config.ts`，**29** 个未纳入 CI |
| 现有 `.skip` 测试项 | **6** | `Snap.test.ts`（2 处）、`ModifyContourPoint.test.ts`（1 个 `describe.skip`）、`TranslateEmpty.test.ts`（3 处） |
| SMLib 原生导出接口 (`backends/smlib/src/addon.cc`) | **55** | TS 内核测试中仅缺 `initContext`、`cutBrep`、`createPlanarRegion` 直接覆盖 |
| SMLib C++ 单元测试 (`backends/smlib/tests/`) | **2** 个入口 | `unit_tests.cpp` 仅含 `TestHandleTableAndBox`；`smoke_main.cpp` 仅测 `SmApiCreateBox`；其余 50+ C++ 接口均无独立 C++ 断言 |

### 当前 CI 门禁基线
- `yarn ci`（`jest.ci.config.ts`）：**45/45 suites passed，283 passed，2 skipped，0 failed**。
- C++ 独立测试构建入口：`backends/smlib/CMakeLists.txt` 中的 `smlib_smoke` 与 `smlib_unit_tests`（需 `-DBUILD_CPP_TESTS=ON`）。

---

## 2. 三层测试架构与断言规范

为避免“只测正常路径不测选项”“只测 JS 包装不测 C++ 内核”的盲区，所有命令补测均按以下三层对齐：

1. **几何命令测试（TS / Jest）**
   - 文件位置：`__tests__/commands/<CommandOrDomain>.test.ts`
   - 覆盖重点：工厂完整生命周期（`calculate()` 预览 / `update()` / `commit()` / `cancel()`）、返回值类型与数量、拓扑有效性、句柄无泄漏（`getHandleStats()` 前后一致）、异常/边界输入（零长度、空选集、退化法向、非法半径/角度）。
2. **几何命令选项组合测试（TS / Jest 参数矩阵）**
   - 文件位置：在对应命令测试文件或 `__tests__/commands/CommandParameterMatrix.test.ts` / 专项矩阵文件中以 `describe.each` / `test.each` 实现。
   - 覆盖重点：命令的所有布尔开关、枚举模式、双向参数、角度/距离/份数边界组合，以及交互状态联动（如 `targets` 为空 vs 非空、`keepTools`、`capEnds`、`closed`、`isSurface`、`mode`、`operationType` 等）。
3. **命令对应 SMLib C++ 测试（Native C++）**
   - 文件位置：`backends/smlib/tests/unit_tests.cpp`（建议后续按域拆分为 `tests_primitives.cpp`、`tests_curves.cpp`、`tests_solids.cpp`、`tests_queries_io.cpp`，统一由 `smlib_unit_tests` 驱动）。
   - 覆盖重点：
     - 解析几何真值（体积、表面积、曲线长度、包围盒、质心、点到面/边距离误差 `< 1e-4` ~ `1e-6`）；
     - 拓扑计数与有效性（`faceCount` / `edgeCount` / `vertexCount` / `isClosed` / `isManifold`）；
     - Copy-on-Write 不可变性（输入 `SmBrep*` 未被原地破坏）；
     - `CraneTopologyIdAttr` 追踪与保真（克隆、变换、序列化往返、拓扑变更记录）；
     - `HandleTable` 代际安全与内存清零（`activeBrepCount == 0`、`activeCurveCount == 0`）；
     - 错误映射（非法参数返回正确 `MappedError` 错误码而非崩溃）。

---

## 3. 全量命令测试补全矩阵

> 图例：✅ 已有较完整测试 | 🟡 仅基础/部分测试，需补齐选项或边界 | ❌ 缺失或未纳入 CI / 待补 C++ 测试

### 3.1 基础图元命令

| 命令 / 工厂 | 关键选项 / 模式 | 几何命令测试 (TS) | 选项组合矩阵 (TS) | 对应 SMLib C++ 接口与测试 |
| :--- | :--- | :--- | :--- | :--- |
| `BoxCommand` / `CornerBoxFactory` / `CenterBoxFactory` / `ThreePointBoxFactory` / `PossiblyBoolean*BoxFactory` | `corner1/p1..p4`, `width/length/height`, `basis/orientation`, `targets`（空/重叠/不相交）, `operationType` (Union/Subtract/Intersect), `newBody` | ✅ `Box.test.ts`、`MissingCoreFactories.test.ts` | 🟡 `CommandParameterMatrix.test.ts` 已测尺寸，需补 `PossiblyBoolean*` 全 `operationType` × `newBody` × `targets` 重叠/分离组合 | `CreateBoxBrep`：✅ 已有基础盒；补充零/负尺寸错误码、旋转/平移 CoW |
| `CylinderCommand` / `EditableCylinderFactory` / `PossiblyBooleanCylinderFactory` | `p0/p1/p2`, `radius`, `height`, `axis`, `targets`, `operationType`, `newBody` | ✅ `Cylinder.test.ts`、`MissingCoreFactories.test.ts` | 🟡 需补斜轴向、`PossiblyBooleanCylinderFactory` Subtract/Intersect 与不相交 target 组合 | `CreateCylinderBrep`：❌ 补体积 $\pi r^2 h$、面积、3 面拓扑、非 Z 轴、非法半径 |
| `SphereCommand` / `PossiblyBooleanSphereFactory` | `center`, `radius`, `targets`, `operationType`, `newBody` | ✅ `Sphere.test.ts`、`MissingCoreFactories.test.ts` | 🟡 需补 `targets` 非空时的 Union/Subtract/Intersect 与 `newBody` 组合 | `CreateSphereBrep`：❌ 补体积 $\frac{4}{3}\pi r^3$、面积 $4\pi r^2$、非原点中心 |
| （内核图元）Cone / Torus | `bottomRadius/topRadius/height`, `majorRadius/minorRadius`, `axis` | 🟡 内核层已测（`primitives.test.ts`） | ❌ 补 `topRadius=0`（圆锥）vs `topRadius>0`（圆台）、不同 `axis`、异常 `minorRadius>=majorRadius` | `CreateConeBrep` / `CreateTorusBrep`：❌ 全量解析真值与错误边界 |

### 3.2 曲线与轮廓命令

| 命令 / 工厂 | 关键选项 / 模式 | 几何命令测试 (TS) | 选项组合矩阵 (TS) | 对应 SMLib C++ 接口与测试 |
| :--- | :--- | :--- | :--- | :--- |
| `LineFactory` / `PhantomLineFactory` | `p1`, `p2`, 零长度退化 | ✅ `Line.test.ts`、`MissingCoreFactories.test.ts` | 🟡 补 3D 斜线、极短/退化线处理 | `CreateLineCurve`：❌ 补长度、端点、退化错误码 |
| `ThreePointArcCommand` / `CenterPointArcFactory` / `ThreePointArcFactory` | `center/normal/start/angleRad`, `p1/p2/p3`, 顺/逆时针、大/小弧、整圆边界 | ✅ `Arc.test.ts` | 🟡 `CommandParameterMatrix.test.ts` 已测基础弧，需补负角度、`angle > π`、共线三点报错 | `CreateArcCurve` / `CreateArc3PtCurve`：❌ 补弧长、求值点、共线错误 |
| `CircleCommand` / `CenterCircleFactory` / `TwoPointCircleFactory` / `ThreePointCircleFactory` / `EditCircleFactory` | `center/normal/radius`, `p2`, 编辑旧圆重设半径 | ✅ `Circle.test.ts`、`MissingCoreFactories.test.ts` | 🟡 补非 XY 平面法向、`radius` 极小/负值、三点共线边界 | `CreateCircleCurve`：❌ 补周长 $2\pi r$、闭合性、非 Z 法向 |
| `EllipseCommand` / `CenterEllipseFactory` / `ThreePointEllipseFactory` | `center/normal/majorAxis`, `majorRadius/minorRadius`, `p2` | 🟡 `MissingCoreFactories.test.ts` | ❌ 补长短轴互换、偏心率边界、非 XY 平面 | `CreateEllipseCurve`：❌ 补采样点椭圆方程验证、闭合性 |
| `RectangleCommand` / `Corner/Center/Diagonal/ThreePoint/Edit*RectangleFactory` | `width/length`, `basis`, 四种创建模式 + 三种编辑模式 | ✅ `Rectangle.test.ts`、`MissingCoreFactories.test.ts` | 🟡 `CommandParameterMatrix.test.ts` 缺 `DiagonalRectangleFactory`、`EditCornerRectangleFactory`、`EditCenterRectangleFactory` | `CreateRectangleCurve`：❌ 补闭合性、周长 $2(w+h)$、旋转坐标系 |
| `PolygonCommand` / `PolygonFactory` | `vertexCount` (3, 4, 5, 6, 8, 12...), `radius`, `normal` | 🟡 `CommandParameterMatrix.test.ts` | 🟡 补 `vertexCount < 3` 异常、非 Z 平面多边形 | `CreatePolygonCurve`：❌ 补闭合性、边数/顶点分布、非法边数 |
| `CurveCommand` / `CurveWithPreviewFactory` | `closed`, `type` (直线/样条), `canBeClosed`, `hasEnoughPoints` | ✅ `Curve.test.ts` | 🟡 补 `closed=true/false` × 3/4/6 控制点 × 空间 3D 点矩阵 | `CreateInterpolatedSplineCurve`：❌ 补插值点穿过误差、闭合性 |
| `SpiralCommand` / `SpiralFactory` | `radius`, `angle/degrees`, `step`, `p1/p2/p3`, 渐缩圆锥螺旋 (`hasRadiusEnd`) | 🟡 `MissingCoreFactories.test.ts` | ❌ 补 `turns` (0.5/1/3)、负高度/反旋、`radiusEnd != radius` 矩阵 | `CreateSpiralCurve`：❌ 补螺旋弧长近似、端点半径与高度 |
| `MultilineCommand` / `MultilineFactory` | `radius`, 折线/多段输入、开/闭环偏移 | ✅ `Multiline.test.ts` | 🟡 补不同 `radius`、锐角拐点与闭合路径组合 | `OffsetCurveOp` / `SampleCurveOp` / `EvaluateCurveOp`：❌ 补偏移距离、切线与弧长 |
| `CharacterCurveCommand` / `CharacterCurveFactory` | `xFunction`, `yFunction`, `zFunction`, `argument`, `tMin`, `tMax` | ❌ 未纳入 CI（`CharacterCurve.test.ts`） | ❌ 补参数方程合法/非法表达式、`tMin>=tMax` 边界 | （复用 `CreateInterpolatedSplineCurve`） |
| `BridgeCurvesCommand` / `BridgeCurvesFactory` / `ConnectingSplineFactory` | `t1/t2`, `mating1/mating2` (G0/G1/G2), `sense1/sense2`, `tension1/tension2` | ❌ 缺独立测试 | ❌ 补 `mating` × `sense` × `tension` 组合 | 对应曲线连接/样条接口验证 |
| `JoinCurvesCommand` / `JoinCurvesFactory` | 多条首尾相连/有间隙/不相交曲线 | 🟡 内核层已测 | ❌ 补命令层测试与容差边界 | `JoinCurvesOp`：❌ 补相连合并、间隙超出 `tolerance` 错误 |
| `TrimCommand` / `TrimFactory` | `fragment/fragments`, 单交点/多交点/无交点 | ✅ `Trim.test.ts` | 🟡 补多段连续裁剪与自交曲线裁剪 | `IntersectCurvesOp`：❌ 补交点数量与参数 `paramA/paramB` |
| `OffsetCurveCommand` / `OffsetContourFactory` (`OffsetFaceFactory`, `OffsetSpaceCurveFactory`) | `distance`（正/负/过大）, `constructionPlane`, `normal` | ❌ 未纳入 CI（`OffsetContour.test.ts`） | ❌ 补正/负偏移、内外偏移、超过曲率半径边界 | `OffsetCurveOp`：❌ 补平面圆/矩形偏移半径与面积 |
| `ContourFactory` / `ModifyContourCommand` (`ModifyContourFactory`, `ContourFilletFactory`, `ModifyContourPointFactory`, `ModifyContourSegmentFactory`) | `distance`, `radius/radiuses`, `move`, `pivot`, `angle/degrees`, `ref` | 🟡 `Contour.test.ts` 已在 CI；`ModifyContour*` 未纳入 CI 且有 `describe.skip('Arc3D')` | ❌ 补解除 `skip` 后的点/段/倒角组合矩阵 | 对应曲线创建/偏移/求值接口 |

### 3.3 特征建模与曲面命令

| 命令 / 工厂 | 关键选项 / 模式 | 几何命令测试 (TS) | 选项组合矩阵 (TS) | 对应 SMLib C++ 接口与测试 |
| :--- | :--- | :--- | :--- | :--- |
| `ExtrudeCommand` / `CurveExtrudeFactory` / `FaceExtrudeFactory` / `RegionExtrudeFactory` / `PossiblyBoolean*ExtrudeFactory` / `Multi*ExtrudeFactory` | `distance1`, `distance2`, `direction`, `thickness`, `draftAngle`, `capEnds`, `operationType`, `isSurface`, `race1/race2` | ❌ 未纳入 CI（`Extrude.test.ts`） | ❌ 补单向/双向拉伸 (`distance1/distance2`)、`capEnds` 开/关、拔模角、布尔模式（Union/Subtract/Intersect/NewBody）矩阵 | `ExtrudeOp`：❌ 补曲线/BRep 面拉伸、双向距离、`draftAngleRad`、`capEnds=true/false` 体积与面数 |
| `RevolutionCommand` / `RevolutionFactory` | `axis`, `origin`, `side1`, `side2`, `capEnds` | ❌ 未纳入 CI（`Revolution.test.ts`） | ❌ 补全周 ($2\pi$)、半周 ($\pi$)、双向角度 (`side1/side2`)、开/闭截面矩阵 | `RevolveOp`：❌ 补旋转体解析体积（如圆环/圆柱）与闭合性 |
| `EvolutionCommand` / `SweepFactory` / `PipeCommand` / `PipeFactory` / `PossiblyBooleanPipeFactory` | `spine`, `placement`, `thickness/thickness1/thickness2`, `sectionSize`, `vertexCount`, `angle/degrees`, `capEnds` | ❌ 未纳入 CI（`Sweep.test.ts`）；`PipeFactory` 无独立测试文件 | ❌ 补 `capEnds=true/false`、直/弯路径、圆管与多边形截面、`PossiblyBooleanPipeFactory` 布尔组合 | `CurveSweepOp` / `PipeSweepOp`：❌ 补直/弯路径、`capEnds` 开/关（验证已修复的 `bCapEndsArg`：开盖面数 1/体积 0 vs 封盖面数 3/体积 $6\pi$） |
| `LoftCommand` / `LoftFactory` | `closed`, `spine`, `thickness/thickness1/thickness2`, `degree`, `capEnds` | ❌ 未纳入 CI（`Loft.test.ts`） | ❌ 补双截面/多截面、不同形状（圆到方）、`degree` (1/2/3)、`capEnds=true/false` | `LoftCurvesOp`：❌ 补放样体体积（圆台解析解）、闭合性、不同阶数 |
| `SlotCommand` / `SlotFactory` | `width`, `depth`, `bottomWidth`, `bottomDepth`, `floorRadius`, `azimuthAngle`, `placeAngle`, `tailAngle` | ❌ 未纳入 CI（`Slot.test.ts`） | ❌ 补不同槽深/槽宽/角度组合与目标体布尔减法 | （组合调用 `CreateRectangleCurve` + `ExtrudeOp` + `BooleanOp`） |
| `RegionFactory` | 外环 + 零/单/多内孔环 | ❌ 未纳入 CI（`Region.test.ts`） | ❌ 补单外环、带孔环、非共面环报错 | `CreatePlanarRegionOp`：❌ TS 与 C++ 均缺失，优先补齐带孔面积 $= A_{\text{outer}} - A_{\text{hole}}$ 与面数校验 |
| `ExtensionCommand` / `ExtensionShellFactory` | `distance` | ❌ 缺测试 | ❌ 补不同延伸距离与异常值 | （视 SMLib 迁移进度补齐） |
| `ExtrudeSurfaceFactory` | 开放/闭合曲线拉伸曲面 | ❌ 缺测试 | ❌ 补开放曲线成片体 (`isClosed=false`) | `ExtrudeOp` (`capEnds=false`) |

### 3.4 编辑、布尔与直接建模命令

| 命令 / 工厂 | 关键选项 / 模式 | 几何命令测试 (TS) | 选项组合矩阵 (TS) | 对应 SMLib C++ 接口与测试 |
| :--- | :--- | :--- | :--- | :--- |
| `BooleanCommand` / `BooleanFactory` / `MovingBooleanFactory` / `MultiBooleanFactory` | `operationType` (Union/Subtract/Intersect), `keepTools`, `mergingEdges`, `mergingFaces`, `isSurface`, `isOverlapping` | ❌ 未纳入 CI（`Boolean.test.ts`） | ❌ 补 3 种 `operationType` × `keepTools` × 多工具体 (`MultiBooleanFactory`) × 不相交/完全包含边界 | `BooleanOp`：❌ 补 Union/Subtract/Intersect 精确体积（容斥公式）、多工具体、CoW |
| `CutCommand` / `CutFactory` / `SplitFactory` / `CutAndSplitFactory` / `MultiCutFactory` | `plane`/`axis`/`constructionPlane`, `cutter`/`surface`/`surfaces`, `mergingEdges`, `mergingFaces` | ❌ 未纳入 CI（`Cut.test.ts`） | ❌ 补平面切割、曲面切割、未相交面切割 | `CutBrepByPlaneOp` / `CutBrepByBrepOp`：❌ TS 与 C++ 均缺失 `cutBrep` 测试，优先补齐 |
| `FilletCommand` / `FilletFactory` / `MaxFilletFactory` / `MultiFilletFactory` | `mode` (fillet/chamfer), `distance/distance1/distance2`, `begLength/endLength`, `conic`, `equable`, `prolong`, `strict` | ✅ `Fillet.test.ts` | 🟡 `CommandParameterMatrix.test.ts` 已测基础半径与倒角，需补 `crossSectionType`、`continuity`、`thumbweight`、多边并发、超限半径错误 | `FilletEdgesOp` / `ChamferEdgesOp`：❌ 补体积减少量、面数变化、拓扑 ID 追踪、超限半径错误 |
| `ShellCommand` / `ThinSolidFactory` / `ThickFaceFactory` | `thickness1`, `thickness2`, `openFaceIds`（空=封闭空心 / 单面 / 多面） | ❌ 缺独立命令测试 | ❌ 补单开口/多开口、正/负厚度、厚度大于半边长报错 | `ShellSolidOp`：❌ 补薄壁壳体积差、面数翻倍+保留/开口计数、壁厚超限错误 |
| `DraftSolidFactory` | `degrees`, `height`, `capEnds` | ❌ 未纳入 CI（`DraftSolid.test.ts`） | ❌ 补正/负拔模角、零角度与极限角度 | `DraftExtrudeOp`：❌ 补棱台/圆台解析体积、侧面斜率与封盖选项 |
| `ModifyFaceCommand` / `ModifyFaceFactory` (`RemoveFace`, `FilletFace`, `UnitedFace` 等) | `distance`, `move`, `keys` | ❌ 缺独立命令测试 | ❌ 补推拉平面正/负距离、移除圆角、偏置实体 | `PushPullPlanarFaceOp` / `RemoveFilletOp` / `OffsetBrepOp`：❌ 补推拉前后精确体积差、移除圆角还原盒体 |
| `OffsetFaceFactory` / `OffsetOrThickFaceFactory` / `MultiOffsetFactory` | `distance`, `angle/degrees`, `slopes`, `smoothlyJoinedFaces` | ❌ 未纳入 CI（`OffsetFace.test.ts`） | ❌ 补单面/多面正负偏置与斜面参数 | `OffsetBrepOp` / `PushPullPlanarFaceOp` |
| `MirrorCommand` / `MirrorFactory` / `SymmetryFactory` / `MultiSymmetryFactory` | `plane/origin/normal`, `quaternion`, `move`, `shouldUnion`, `shouldCut` | ❌ 未纳入 CI（`Mirror.test.ts`） | ❌ 补保留原体 vs `move`、`shouldUnion`、`shouldCut`、非坐标轴斜平面镜像 | `MirrorBrepOp`：❌ 补质心对称性、体积相等、行列式手性与 CoW |
| `RebuildCommand` / `RebuildFactory` | `index` | ❌ 未纳入 CI（`Rebuild.test.ts`） | ❌ 补多节点曲线重建 | — |
| `PlaceCommand` / `PlaceFactory` | `origin/destination`, `originOrientation/destinationOrientation`, `angle/degrees`, `scale`, `offset`, `flip` | ❌ 缺独立命令测试 | ❌ 补 `flip` × `scale` × `angle` × `offset` | `TransformBrep`（已有平移 CoW，需补旋转+缩放复合矩阵） |

### 3.5 阵列与变换命令

| 命令 / 工厂 | 关键选项 / 模式 | 几何命令测试 (TS) | 选项组合矩阵 (TS) | 对应 SMLib C++ 接口与测试 |
| :--- | :--- | :--- | :--- | :--- |
| `RectangularArrayCommand` / `RectangularArrayFactory` | `mode`, `dir1/dir2`, `step1/step2`, `distance1/distance2`, `num1/num2`, `isAlongAxis` | ❌ 未纳入 CI（`Array.test.ts`） | ❌ 补 1D/2D 阵列、步长模式 vs 总距模式、`num=1` 边界 | `TransformBrep` / `CloneBrep` |
| `RadialArrayCommand` / `RadialArrayFactory` | `center`, `degrees`, `num1`, `isAlongAxis` | ❌ 未纳入 CI（`Array.test.ts`） | ❌ 补整圆 360° 均分 vs 扇形角度阵列、`num1=2/4/6` | `TransformBrep` / `CloneBrep` |
| `TranslateCommand` / `FreestyleTranslateCommand` / `MoveItemFactory` / `RotateItemFactory` / `BasicScaleFactory` / `FreestyleScaleFactory` / `ProjectCurveFactory` | `move`, `axis`, `angle/degrees`, `pivot`, `ref`, `scale`, `deunitMatrix` | 🟡 `Rotate.test.ts` 在 CI；`Move.test.ts` / `Scale.test.ts` 未纳入 CI | ❌ 补均匀/非均匀缩放、自定义 `pivot` 旋转、负数缩放/镜像拦截 | `TransformBrep`：补平移、旋转、非均匀缩放矩阵与 CoW |
| `TranslateEmptyFactory` (`MoveEmpty`, `RotateEmpty`, `ScaleEmpty`) | `matrix`, `angle/degrees`, `deunitMatrix` | ❌ 未纳入 CI 且含 3 个 `test.skip` | ❌ 解除 `skip` 并验证空体变换 | — |

### 3.6 辅助、IO 与场景命令

| 命令 / 工厂 | 关键选项 / 模式 | 几何命令测试 (TS) | 选项组合矩阵 (TS) | 对应 SMLib C++ 接口与测试 |
| :--- | :--- | :--- | :--- | :--- |
| `ExportFactory` | `sag`, `angle`, `length`, `maxCount` | ❌ 未纳入 CI（`ExportFactory.test.ts`） | ❌ 补不同离散精度参数组合导出三角面数量单调性 | `TessellateBrep` / `SerializeBrepToSmb` / `DeserializeBrepFromSmb` |
| `DeleteCommand` / `DuplicateCommand` / `SetMaterialCommand` | 删除/复制节点与材质绑定 | ❌ 无专项命令测试 | — | `CloneBrep` / `HandleTable` 释放校验 |

---

## 4. SMLib C++ 测试补全清单（`backends/smlib/tests/`）

建议将 `backends/smlib/tests/unit_tests.cpp` 重构为按域组织、共享 `Check()` 断言宏的模块化套件（保持单可执行目标 `smlib_unit_tests`，无需引入第三方测试框架依赖）：

1. **图元与生命周期（`TestPrimitivesAndLifecycle`）**
   - 已有：`CreateBoxBrep`、`CloneBrep`、`TransformBrep`（平移 CoW + ID 追踪）、`TessellateBrep`、`GetFaceInfo`、`GetEdgeInfo`、代际句柄安全。
   - 待补：`CreateSphereBrep`、`CreateCylinderBrep`、`CreateConeBrep`（圆锥 + 圆台）、`CreateTorusBrep`；`TransformBrep`（旋转 + 非均匀缩放）；`HandleTable` 批量创建/释放与 Curve/BRep 泄漏归零断言。
2. **曲线创建与运算（`TestCurves`）**
   - 待补：`CreateLineCurve`、`CreateArcCurve`、`CreateArc3PtCurve`、`CreateCircleCurve`、`CreateEllipseCurve`、`CreateRectangleCurve`、`CreatePolygonCurve`、`CreateInterpolatedSplineCurve`（开/闭）、`CreateSpiralCurve`（等半径/渐缩）、`OffsetCurveOp`、`ProjectCurveOntoBrepOp`、`JoinCurvesOp`（成功 + 间隙超限错误）、`SampleCurveOp`、`EvaluateCurveOp`。
3. **实体、布尔与高级特征（`TestSolids`）**
   - 待补：`ExtrudeOp`（曲线/面、`distanceBack`、`draftAngleRad`、`capEnds`）、`RevolveOp`（全周/半周、`capEnds`）、`BooleanOp`（Union/Subtract/Intersect + 多工具体）、`CutBrepByPlaneOp`、`CutBrepByBrepOp`、`MirrorBrepOp`、`FilletEdgesOp`（半径/截面类型/连续性）、`ChamferEdgesOp`、`LoftCurvesOp`（degree/capEnds）、`PipeSweepOp`、`CurveSweepOp`（`capEnds=true/false` 回归）、`ShellSolidOp`、`OffsetBrepOp`、`CreatePlanarRegionOp`（含内孔）、`RemoveFilletOp`、`DraftExtrudeOp`、`PushPullPlanarFaceOp`。
4. **空间查询与序列化往返（`TestQueriesAndIO`）**
   - 待补：`GetBoundingBox`、`ClosestPointOnCurveOp`、`ClosestPointOnEdgeOp`、`ClosestPointOnFaceOp`、`IntersectCurvesOp`、`IntersectCurveBrepOp`、`ClassifyPointInSolidOp`（内部/外部/边界）、`SerializeBrepToSmb` + `DeserializeBrepFromSmb`（验证 `CSMB` v1 拓扑 ID 无损往返及损坏数据错误映射）。

---

## 5. 分阶段执行优先级与验收标准

### P0 — 补齐高危盲区与 CI 基线（优先执行）
### P0 执行进展（2026-12-14 已完成可立即落地的部分）
- ✅ 已补齐 `kernel.solids.cutBrep`（平面开放壳切割 + BRep 切割体）与 `kernel.solids.createPlanarRegion`（无孔矩形 + 带圆孔扣减面积）到 `__tests__/kernel/analytical/untested-methods.test.ts`。
- ✅ 已迁移 `TranslateEmptyFactory.ts` 至纯 `THREE.Matrix4` 并解除 `__tests__/commands/TranslateEmpty.test.ts` 全部 3 处 `.skip`。
- ✅ 已修复 `TranslateItemFactory.deunitMatrix`（移除遗留 `deunit(1)` 缩放），修复 `RadialArrayFactory`（`start = 0`）与 `ArrayFactory` `lookupHandle` 回退，并在 SMLib C++（`ops_curves.h` / `ops_curves.cc` / `addon.cc`）新增 `TransformCurve`，使 `TransformHandleFn` 同时支持 `SmBrep*` 与 `SmCurve*` 句柄；补齐曲线变换分析测试（`__tests__/kernel/analytical/untested-methods.test.ts`）。
- ✅ 已将 `LoftFactory.ts`、`DraftSolidFactory.ts`、`SlotFactory.ts` 的 `SNameMaker` 改为延迟初始化（lazy getter），解除构造函数阶段抛出的 `KernelNotMigratedError`；完善 `Loft.test.ts`（兼容二次 B 样条放样微过冲并新增双圆线性放样精确包围盒测试）。
- ✅ 已在 SMLib C++（`ops_curves.h` / `ops_curves.cc` / `addon.cc`）新增 `MirrorCurve`，使 `MirrorHandleFn` 同时支持 `SmBrep*` 与 `SmCurve*` 句柄（返回 `kind: "curve"`）；迁移 `SymmetryFactory`（半空间布尔裁剪 + 镜像 + 并集 + 预览）与 `ProjectCurveFactory`（平面投影采样重建）至 SMLib `HandleRef`；将 `ModifyFaceFactory`/`ModifyEdgeFactory` 的 `SNameMaker` 改为惰性初始化；补齐曲线镜像分析测试（`__tests__/kernel/analytical/untested-methods.test.ts`）。
- ✅ 已在 SMLib C++（`ops_solids.h/.cc`、`ops_curves.cc`、`addon.cc`）扩展 `ExtrudeOp`/`RevolveOp` 支持 `faceId` 与 `SmBrep*` 轮廓、修复 3 点插值样条对称抛物线采样（`SM_CP_UNIFORM`）与 `JoinCurvesOp` 双向拼接；补齐 `PlaneInstanceBuilder.fromKernelMesh` 与 `GeometryDatabase` `'region'` 渲染管线；迁移 `RegionFactory`、`SweepFactory`、`ExtrudeFactory`（含 `RegionExtrudeFactory`/`FaceExtrudeFactory`/`PossiblyBooleanExtrudeFactory`）、`ExtrudeSurfaceFactory`、`JoinCurvesFactory`、`RevolutionFactory`，并修复 `SlotFactory` 面法向切槽方向与槽底内棱倒角。
- ✅ 已在 SMLib C++（`ops_solids.h/.cc`、`addon.cc`）新增 `ImprintBrepOp`（`SmApiBooleanWithOptions` 压印分割），实现 `DraftSolidFactory` 平面拔模（`pushPullPlanarFace` + 倾斜半空间 `booleanIntersect`），并全量迁移 `CutFactory` / `SplitFactory` / `CutAndSplitFactory` / `MultiCutFactory` / `bestPlacementForCut` 至 SMLib `HandleRef`；补齐 `kernel.solids.imprintBrep` 分析测试。
- ✅ P0 目标清单中的 **全部 14 个核心命令测试套件**（`Boolean`、`Move`、`Array`、`Loft`、`Mirror`、`OffsetFace`、`Scale`、`Region`、`Sweep`、`Extrude`、`Revolution`、`Slot`、`DraftSolid`、`Cut`）及 `TranslateEmpty.test.ts` 均已纳入 `jest.ci.config.ts`；`yarn ci` 当前为 **60/60 suites passed（398 passed，2 skipped，0 failed）**。
- ⛔ 仅剩 1 个涉及复合轮廓段控制点数据模型的测试套件待专项架构迁移后再纳入 CI：
  - 复合 `Contour3D` 段级控制点模型未迁移：`ModifyContourPoint`（29 条用例，含 `describe.skip('Arc3D')`，依赖 `inst2curve` / `GetSpaceItem` / `PolyCurve3D.ChangePoint`）

1. 在 `__tests__/kernel/analytical/untested-methods.test.ts` 补齐 `kernel.solids.cutBrep` 与 `kernel.solids.createPlanarRegion`（带孔/无孔）。
2. 逐个核验并将未纳入 CI 的核心命令测试接入 `jest.ci.config.ts`：`Extrude.test.ts`、`Boolean.test.ts`、`Cut.test.ts`、`Loft.test.ts`、`Sweep.test.ts`、`Revolution.test.ts`、`Mirror.test.ts`、`OffsetFace.test.ts`、`DraftSolid.test.ts`、`Region.test.ts`、`Slot.test.ts`、`Move.test.ts`、`Scale.test.ts`、`Array.test.ts`。
3. 清理 `ModifyContourPoint.test.ts`（`Arc3D`）与 `TranslateEmpty.test.ts` 中的 4 处 `.skip`。

### P1 — 补齐高频命令选项组合矩阵
1. 补齐 `PossiblyBoolean*BoxFactory` / `PossiblyBooleanCylinderFactory` / `PossiblyBooleanSphereFactory` / `PossiblyBooleanPipeFactory` / `PossiblyBooleanExtrudeFactory` 的 `targets`（空/重叠/分离）× `operationType` × `newBody` 矩阵。
2. 补齐 `Extrude`、`Revolution`、`Sweep`、`Pipe`、`Loft`、`Fillet`、`Shell`、`Boolean`、`Cut`、`Mirror` 的选项组合矩阵。
3. 补齐 `Rectangle`（补 `Diagonal`、`EditCorner`、`EditCenter`）、`Ellipse`、`Spiral`、`Polygon`、`BridgeCurves`、`OffsetCurve` 的参数边界测试。

### P2 — 补全 SMLib C++ 单元测试套件
1. 按第 4 节扩展 `backends/smlib/tests/unit_tests.cpp`（或拆分模块化测试源码并更新 `backends/smlib/CMakeLists.txt`）。
2. 通过 CMake 构建并运行全量 C++ 测试：
   ```
   cmake -S backends/smlib -B backends/smlib/build -DBUILD_NAPI_ADDON=ON -DBUILD_CPP_TESTS=ON
   cmake --build backends/smlib/build --config Release --parallel
   ./backends/smlib/build/Release/smlib_smoke
   ./backends/smlib/build/Release/smlib_unit_tests
   ```

### P3 — 其余命令测试收尾与文档同步
1. 补齐 `CharacterCurve.test.ts`、`ExportFactory.test.ts`、`ModifyContour*.test.ts`、`ExtensionShell`、`Place`、`Delete/Duplicate/SetMaterial` 测试并评估是否纳入 CI。
2. 每阶段完成后执行 `yarn ci` 与 C++ 测试验证，并将改进与测试指标记录至 `docs/changes.log`。

### 验收标准
- `src/commands/` 下所有活跃几何命令均有对应的 TS 命令测试与选项组合测试。
- `jest.ci.config.ts` 覆盖所有已迁移到 SMLib 的稳定测试文件，且命令测试中 **0** 个 `.skip`。
- `backends/smlib/tests/unit_tests.cpp` 覆盖 `addon.cc` 中全部核心几何、查询与 IO 操作，运行 `smlib_unit_tests` 返回 `0` 且无句柄泄漏。
- 每次阶段提交均满足 `yarn ci` 全绿并同步更新 `docs/changes.log`。

---

## 6. 附录

### A. 当前未纳入 `jest.ci.config.ts` 的 29 个 `__tests__/commands/*.test.ts` 文件
- `Array.test.ts`
- `Boolean.test.ts`
- `CharacterCurve.test.ts`
- `CommandExecutor.test.ts`
- `CompositeGizmo.test.ts`
- `Cut.test.ts`
- `DraftSolid.test.ts`
- `ExportFactory.test.ts`
- `Extrude.test.ts`
- `FilletGizmo.test.ts`
- `GeometryFactory.test.ts`
- `Loft.test.ts`
- `MiniGizmo.test.ts`
- `Mirror.test.ts`
- `ModifyContourGizmo.test.ts`
- `ModifyContourPoint.test.ts`
- `ModifyContourSegment.test.ts`
- `Move.test.ts`
- `OffsetContour.test.ts`
- `OffsetFace.test.ts`
- `PointPicker.test.ts`
- `PointPickerInteraction.test.ts`
- `Rebuild.test.ts`
- `Region.test.ts`
- `Revolution.test.ts`
- `Scale.test.ts`
- `Slot.test.ts`
- `Sweep.test.ts`
- `TranslateEmpty.test.ts`

### B. 当前全仓 `.skip` 位置（共 6 处）
- `__tests__/Snap.test.ts:255` — `test.skip('additionalSnapsForLast', ...)`
- `__tests__/Snap.test.ts:266` — `test.skip('additionalSnapsForLast when given a coplanar curve snap', ...)`
- `__tests__/commands/ModifyContourPoint.test.ts:40` — `describe.skip('Arc3D', ...)`
- `__tests__/commands/TranslateEmpty.test.ts:55` — `test.skip('commit', ...)`
- `__tests__/commands/TranslateEmpty.test.ts:83` — `test.skip('update & commit resets position of original visual item', ...)`
- `__tests__/commands/TranslateEmpty.test.ts:100` — `test.skip('update', ...)`
