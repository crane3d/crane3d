[0.7.3]

- [x] Upgrade Three.js from `0.140.0` to `0.187.0` (`@types/three` `^0.187.0`): migrate all imports to `three/addons/*.js` (enforced via ESLint), adopt r187 `ColorManagement` (`SRGBColorSpace`, `OutputPass`, removing 29 manual `.convertSRGBToLinear()` calls), rewrite `OutlinePass.ts` with full GPU resource disposal, migrate to `THREE.Timer` and `Object3D.DEFAULT_UP`, adapt HiDPI `ViewportNavigatorPass` offscreen viewports, rename `MoveGizmo`/`RotateGizmo`/`ScaleGizmo` `pivot` -> `gizmoPivot`, and add headless SwiftShader screenshot visual regression harness (`tools/visual-regression/`, `docs/google.md`)

[0.7.2]

- [x] Implement cross-platform per-session diagnostic, logging, and crash-reporting system (`SessionLogger`, 64-slot C++ `FlightRecorder`, Windows DbgHelp / POSIX signal crash capture, `DiagnosticsMonitor` RSS & handle leak tracking, `Help` menu `Export Diagnostic Report...` / `Open Logs Folder`, and local check scripts `yarn check:asan`, `yarn check:leaks`, `yarn check:local`, `yarn diag:collect`) plus design doc `09` and updated README  
- [x] Harden N-API boundary in `backends/smlib/src/addon.cc` with `TypedArray` buffer validation in `DeserializeFromSmbFn` and `catch (...)` guards across all 42 N-API entry points to prevent uncaught native exceptions from aborting Electron #bug  
- [x] Eliminate heap-use-after-free (`0xC0000005`) on `SmPolyEdge::GetOriginalEdgeuse` during tessellation (`ExtractWatertightEdges` in `backends/smlib/src/tessellator.cc`), verified cleanly under AddressSanitizer (414 C++ checks) with C++ and Jest regression tests #bug  
- [x] Auto-rebuild stale `smlib.node` in `tools/ensure-smlib.cjs` on C++/CMake source changes, add `.loading.lock` crash-loop quarantine and `CRANE3D_SKIP_BACKUP=1` in `Backup.load()`, and add startup-stage diagnostics with safe recovery auto-reload #bug  
- [x] Prevent white screen on `yarn start` (defer `electron-window-state` management, dark `#191919` window background, dev-server retry, disable Terser in dev mode) and sync main window & document title dynamically with `package.json` version #bug  
- [x] Harden all 24 modeling factories and `GeometryFactory.update()` against interactive drag kernel errors (`KernelOperationError` with `failingTopologyIds`), add sub-tolerance (`< 1e-4`) drag guards, and release temporary phantom `HandleRef`s cleanly #bug  
- [x] Prevent freeze and `SmApiStatus=1001` crash during interactive boolean extrude drags by handling empty/zero-face B-Reps in `TessellateBrep`, adding fallback tessellation passes, rejecting degenerate empty boolean unions, and gracefully handling transient preview errors #bug  
- [x] Clear document in-process on `New Document` (`Editor.clear()`, `EditorOriginator.clear()`) instead of calling `forcefullyCrashRenderer()`, with full UI, viewport, and undo-history refresh #bug  
- [x] Refactor SMLib solid/surface tessellation strategy with adaptive bounding-box `chordHeightTolerance` scaling, `bAllowPartial` fallback, Newell-plane ear-clipping triangulation, exact face-varying vertex normals, O(1) winding alignment, watertight boundary edge extraction, and optional `maxEdgeLength`/`maxAspectRatio` controls  
- [x] Add repository community & governance files (`CONTRIBUTING.md`, `SECURITY.md`, issue & pull request templates)  
- [x] Upgrade Node.js runtime to `26.15.0` LTS (`.nvmrc`, `engines.node`, CI workflow, `@types/node` `^26.6.12`) and upgrade bundled Yarn from `3.1.1` to `4.19.0` for Node 26 compatibility  
- [x] Upgrade Electron from `35.7.5` to `45.7.0`, `@electron-forge/*` to `8.0.1`, and `@electron/rebuild` to `4.2.1`; migrate drag-and-drop file paths in `src/renderer.ts` to `webUtils.getPathForFile()` and update `package.json` `main` entry to `.webpack/main/index.cjs`  
- [x] Upgrade TypeScript from `5.9.3` to `6.0.3` and modernize `tsconfig.json` (`moduleResolution: "bundler"`, explicit `rootDir`/`types`, remove deprecated `baseUrl`, add `src/types.d.ts` ambient asset declarations)  
- [x] Upgrade Jest (`30.5.2`), `jest-environment-jsdom` (`30.5.2`), `@types/jest` (`30.0.0`), ESLint (`10.17.0`), `@typescript-eslint/*` (`8.76.0`), `canvas` (`3.2.5`), `node-gyp` (`13.2.0`), `webpack-cli` (`7.3.3`), `webpack-dev-server` (`5.2.4`), and `json5` (`2.2.3`); fix Jest 30 matcher aliases, native ESM `.ts` config import, and jsdom 26 `canvas` compatibility  

[0.7.1]

- [x] Remove right-side `crane3d-stats` panel and `stats.js` dependency  
- [x] Rebrand application, `.crane` file format (`Crane3DDocument`), `dot-crane3d/` config dir, and all 48 `crane3d-*` Web Components to Crane3D  
- [x] Fix `CharacterCurveFactory` unit conversion (`deunit`) to match 1:1 scene units #bug  
- [x] Expand SMLib C++ unit tests (348 checks) and add `CommandOptionMatrix` & `CommandParameterMatrix` Jest CI suites  
- [x] Eliminate all 193 legacy compat proxy symbols across 59 files (zero compat proxy hits, zero TS errors)  
- [x] Add `ImprintBrepOp`, `MirrorCurve`, and `TransformCurve` C++ operators and migrate `DraftSolid`, `Cut`/`Split`/`MultiCut`, `Symmetry`, `ProjectCurve`, `Array`, and `Loft` to SMLib  
- [x] Fix `SlotFactory` outward face normal direction and add interior floor-radius filleting #bug  
- [x] Fix 3-point `CreateInterpolatedSplineCurve` cubic overshoot and add bidirectional `JoinCurvesOp` chain ordering #bug  
- [x] Fix `RadialArrayFactory` off-by-one item count and remove legacy `deunit(1)` scaling in `TranslateFactory` #bug  
- [x] Migrate `Extrude`, `Sweep`, `Revolution`, `Region`, `TranslateEmpty`, `PossiblyBooleanFactory`, and `MovingBooleanFactory` to SMLib `HandleRef`  
- [x] Fix `CurveSweepOp` `capEnds` option handling in `ops_solids.cc` #bug  
- [x] Remove all 44 legacy C3D assets, add 1,000-round zero-leak memory stress & performance benchmarks, and enable 3-platform CI (Linux/Windows/macOS)  
- [x] Implement SMLib direct modeling (`RemoveFillet`, `DraftExtrude`, `PushPullPlanarFace`), native `.smb`/`.obj`/`.stl` I/O, and out-of-process `crane-cad-converter` CLI for STEP/IGES  
- [x] Build 6-stage 2D DCEL `PlanarRegionExtractor` engine and migrate `PlanarCurveDatabase`, `RegionManager`, `Contour`, `Trim`, and `Multiline`  
- [x] Implement SMLib advanced solid features (`Fillet`, `Chamfer`, `Loft`, `Pipe`, `Sweep`, `Shell`, `Offset`, `Spiral`, `Slot`, `Array`) with structured failure diagnostics  
- [x] Implement `.smb` persistence (`CSMB` v1 envelope), document format v2 (`CRDB`), and SMLib `Clipboard`  
- [x] Implement exact SMLib geometric queries (`closestPoint`, `intersect`, `classifyPointInSolid`) and migrate `SnapManager`  
- [x] Implement Copy-on-Write solid features (`extrude`, `revolve`, booleans, `cutBrep`, `mirrorHandle`) and 13 native curve operators  
- [x] Implement 3-layer stable Topology ID tracking across clone, transform, and boolean operations  
- [x] Upgrade Electron from `19.1.9` to `35.7.5` LTS and bundle `smlib.node` in Webpack & Electron Forge packaging  
- [x] Refactor rendering pipeline (`CachedSerialMeshCreator`, `VisualModelBuilder`, pure Three.js `VisualModelRaycasting`), `GeometryDatabase`, `History`, and `Box`/`Sphere`/`Cylinder` primitives to SMLib  
- [x] Integrate `external/usd-brep` (SMLib) submodule, pure C++ CMake build, V8-safe N-API `smlib.node` addon, and `IKernel` / `SmlibKernel` / `MockKernel` contracts  
