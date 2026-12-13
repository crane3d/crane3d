# 03. 编辑器状态、几何数据库与持久化 (`src/editor/`)

## 1. 中央协调器 (`Editor.ts` & `EditorSignals.ts`)

`Editor` 是整个应用的依赖注入容器与生命周期管理者，各子系统之间通过 `EditorSignals`（基于强类型 `Signal`）解耦通信，避免循环引用：

* **几何变更信号**：`objectAdded`、`objectRemoved`、`objectReplaced`、`sceneGraphChanged`
* **选择与交互信号**：`selectionChanged`、`commandStarted`、`commandFinished`、`snapsChanged`
* **历史与持久化信号**：`historyChanged`、`backupLoaded`

---

## 2. 几何数据库 (`GeometryDatabase.ts` & `DatabaseProxy.ts`)

`GeometryDatabase` 维护内存中的全量 CAD 模型状态，核心抽象围绕 `DatabaseLike` 接口构建：

### 2.1 核心几何对象分类
| 类别 | Wrapper 类型 | 底层 C3D 对象 | 说明 |
| :--- | :--- | :--- | :--- |
| **实体 / 片体** | `visual.Solid` | `c3d.Solid` | 包含完整的 B-Rep 拓扑（Faces、Edges、Vertices） |
| **空间曲线** | `visual.SpaceInstance<Curve3D>` | `c3d.SpaceInstance` | 3D 样条曲线、直线、圆弧、多段线等 |
| **平面区域** | `visual.PlaneInstance<Region>` | `c3d.PlaneInstance` | 由闭合轮廓生成的 2D 面域，可直接拉伸成体 |

### 2.2 版本化替换与事务预览 (`DatabaseProxy.ts`)
* **非破坏性实时预览**：在命令执行过程中（如拖拽拉伸高度），`GeometryDatabase` 支持临时替换目标实体的渲染版本（`temporarilyReplace`），无需在每一帧都破坏历史快照；命令取消时一键回滚到原始版本，命令确认时正式提交新版本并清理旧的 C3D 指针引用。
* **拓扑稳定性映射**：`GeometryDatabase` 维护 `Solid` 内部每个 `Face` 和 `CurveEdge` 的持久化索引与 ID 映射，确保在历史回退或布尔运算后仍能准确定位子元素。

---

## 3. 组织结构与辅助对象

* **图层管理 (`LayerManager.ts`)**：支持多图层分组、可见性切换与对象归属管理。
* **分组 (`Groups.ts`)**：支持树状层级分组（在 Outliner 中展示），可整体移动、隐藏或选择组成员。
* **空物体 (`Empties.ts`)**：支持参考图片（Reference Image）等非 B-Rep 辅助对象，参与场景序列化与历史撤销。

---

## 4. 撤销/重做机制 (`History.ts`)

采用 **Memento（备忘录）模式** 实现多子系统协同的全局撤销栈：

```text
EditorOriginator
 ├── GeometryDatabase.saveToMemento()   ──► 记录当前活跃实体 ID 集合与版本映射
 ├── SelectionDatabase.saveToMemento()  ──► 记录选中的 Solid / Face / Edge / Curve / ControlPoint / Group / Empty
 ├── Groups.saveToMemento()             ──► 记录分组树拓扑
 ├── Empties.saveToMemento()            ──► 记录辅助对象状态
 └── LayerManager.saveToMemento()       ──► 记录图层状态
```

每次成功的命令提交都会生成一个不可变的 `Memento` 压入 `History` 栈；执行 `Undo` / `Redo` 时，各子系统根据 `Memento` 增量恢复状态并派发 `historyChanged` 信号。

---

## 5. 文件序列化与自动备份 (`src/editor/serialization/`)

* **二进制分块格式 (`Chunkifier.ts` & `PlasticityDocument.ts`)**：
  * `.plasticity` 文件采用自定义二进制分块容器（Magic Header + Version + JSON 元数据块 + C3D 原生二进制几何流块）。
  * JSON 块存储名称、材质、图层、分组、相机与辅助信息；C3D 块直接调用 C3D 内核的流式序列化接口保存精确 NURBS 拓扑。
* **外部格式导入导出 (`ImporterExporter.ts`)**：支持 STEP、IGES、SAT、OBJ、STL 等工业 CAD 与网格格式互操作。
* **崩溃恢复 (`Backup.ts` & `TempDir.ts`)**：定期在系统临时目录写入 `backup.<env>.plasticity`，异常退出后重启可自动恢复工作现场。
