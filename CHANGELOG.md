[0.7.2]

- [x] Upgrade Node.js runtime to `26.15.0` LTS (`.nvmrc`, `engines.node`, CI workflow, `@types/node` `^26.6.12`) and upgrade bundled Yarn from `3.1.1` to `4.19.0` for Node 26 compatibility  
- [x] Upgrade Electron from `35.7.5` to `45.7.0`, `@electron-forge/*` to `8.0.1`, and `@electron/rebuild` to `4.2.1`; migrate drag-and-drop file paths in `src/renderer.ts` to `webUtils.getPathForFile()` and update `package.json` `main` entry to `.webpack/main/index.cjs`  
- [x] Upgrade TypeScript from `5.9.3` to `6.0.3` and modernize `tsconfig.json` (`moduleResolution: "bundler"`, explicit `rootDir`/`types`, remove deprecated `baseUrl`, add `src/types.d.ts` ambient asset declarations)  
- [x] Upgrade Jest (`30.5.2`), `jest-environment-jsdom` (`30.5.2`), `@types/jest` (`30.0.0`), ESLint (`10.17.0`), `@typescript-eslint/*` (`8.76.0`), `canvas` (`3.2.5`), `node-gyp` (`13.2.0`), `webpack-cli` (`7.3.3`), `webpack-dev-server` (`5.2.4`), and `json5` (`2.2.3`); fix Jest 30 matcher aliases, native ESM `.ts` config import, and jsdom 26 `canvas` compatibility  

[0.6.30]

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
