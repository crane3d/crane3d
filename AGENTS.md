# AGENTS.md — Crane3D (`crane3d/plasticity`)

> **Project**: Crane3D (forked from Plasticity, LGPL-3.0)  
> **Stack**: Electron 45 + TypeScript 6.0 + Preact 10 + Three.js 0.187.0 + SMLib Native Addon (`smlib.node`)  
> **Runtime / Pkg**: Node.js `26.15` · Yarn `4.19.0` (`nodeLinker: node-modules`)

---

## 1. Architecture Overview

Crane3D is a desktop NURBS/B-Rep CAD modeling application built on Electron 45 with an open-source C++ geometric kernel (**SMLib / `usd-brep`**) exposed via a V8-sandbox-safe Node-API (N-API) addon (`build/Release/smlib.node`).

```text
crane3d/plasticity/
├── backends/
│   └── smlib/                # C++17 CMake + N-API binding over external/usd-brep (SMLib)
│       ├── CMakeLists.txt    # Builds build/Release/smlib.node + smlib_smoke + smlib_unit_tests
│       └── src/              # HandleTable, ErrorMapper, ops_primitives/curves/solids/queries/tessellation/io
├── external/
│   └── usd-brep/             # Git submodule (NVIDIA-Omniverse/usd-brep, SMLib C++ kernel)
├── tools/
│   └── cad-converter/        # Out-of-process CLI (crane-cad-converter) for STEP/IGES <-> .smb conversion
├── src/
│   ├── index.ts              # Electron main process (window lifecycle, crashReporter, native menu)
│   ├── Menu.ts               # Native application menu & OrbitMode switching
│   ├── renderer.ts           # Renderer entry point (initializes SMLib kernel, mounts Editor & UI)
│   ├── command/              # Base Command / GeometryFactory framework & gizmo/dialog abstractions
│   ├── commands/             # Concrete modeling commands (box, cylinder, extrude, boolean, fillet, loft, etc.)
│   ├── components/           # Preact custom-element UI (viewport, toolbar, outliner, dialog, planes, snaps)
│   ├── editor/               # Core state: Editor, GeometryDatabase, History/Memento, ImporterExporter (.smb v2)
│   ├── kernel/               # IKernel abstraction, SmlibKernel backend, HandleRef, 2D DCEL region extractor
│   ├── selection/            # SelectionDatabase, SelectionProxy, TypedSelection (Solid/Face/Edge/Curve/ControlPoint)
│   ├── startup/              # Default keymaps, theme loader, user settings
│   ├── visual_model/         # Three.js scene graph & visual representations of B-Rep topology (1:1 world units)
│   └── css/ & img/           # Tailwind CSS styles, HDRIs, MatCaps
├── dot-crane3d/           # Default user configuration files copied into build output (keymap.json, etc.)
├── __tests__/ & __mocks__/   # Jest unit, analytical, invariant, E2E, stress (1,000-round) & perf suites
├── forge.config.js           # Electron Forge v8 packaging & prebuilt smlib.node protection
├── webpack.*.config.js       # Main & renderer Webpack 5 configurations
├── eslint.config.mjs         # ESLint v10 flat config
├── jest.config.ts            # Base Jest v30 + ts-jest configuration
└── jest.ci.config.ts         # Full migrated CI suite configuration (used by yarn ci)
```

---

## 2. Build, Lint & Test Commands

Always use **Yarn 4** (`.yarn/releases/yarn-4.19.0.cjs`) rather than `npm` or `pnpm`.

### Development Environment Prerequisites
- **Node.js**: `26.15` LTS + bundled **Yarn `4.19.0`** (`nodeLinker: node-modules`).
- **CMake**: `3.20+` and a **C++17** compiler:
  - **Windows**: Visual Studio 2022 / Build Tools with *"Desktop development with C++"* (MSVC + Windows SDK).
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`) + CMake (`brew install cmake`).
  - **Linux**: `build-essential` + `cmake`.
- **Submodule**: `external/usd-brep` (SMLib C++ kernel) must be initialized via `git submodule update --init --recursive`.

### Standard Setup, Native Build & `tools/ensure-smlib.cjs`
1. **Initialize submodules**: `git submodule update --init --recursive`
2. **Install JS dependencies**: `yarn install --immutable` (installs JS/Electron packages only; does **not** compile `build/Release/smlib.node`).
3. **Compile SMLib native addon**: `yarn build:smlib` (runs `node tools/ensure-smlib.cjs --force`, executing CMake Release build -> `build/Release/smlib.node`).
4. **Auto-verification via `tools/ensure-smlib.cjs`**:
   - Because Crane3D uses CMake (not legacy `binding.gyp` / `@electron/rebuild`) and Yarn 4 does not run implicit `pre*` hooks, `start`, `package`, `make`, `publish`, `test`, `ci`, and `watch-test` explicitly chain `yarn ensure:smlib` (`node tools/ensure-smlib.cjs`).
   - **Fast-path skip**: If `build/Release/smlib.node` already exists, `ensure-smlib.cjs` exits in ~10 ms without re-invoking CMake.
   - **Missing-addon auto-build**: If `build/Release/smlib.node` is missing, it checks that `external/usd-brep` is populated and automatically runs CMake Release build.
   - **After C++ edits**: Always run `yarn build:smlib` (or `yarn clean:smlib && yarn build:smlib`) explicitly so changes in `backends/smlib/` are compiled into `build/Release/smlib.node`.

| Task | Command | Notes |
| :--- | :--- | :--- |
| **Install dependencies** | `yarn install --immutable` | Installs JS/Electron packages using Yarn 4 lockfile |
| **Ensure SMLib addon** | `yarn ensure:smlib` | Runs `tools/ensure-smlib.cjs`; builds `build/Release/smlib.node` only if missing |
| **Build SMLib addon** | `yarn build:smlib` | Runs `tools/ensure-smlib.cjs --force` for incremental CMake build (run after C++ edits) |
| **Clean SMLib build** | `yarn clean:smlib` | Removes `backends/smlib/build` and `build/Release/smlib.node` |
| **C++ smoke & unit tests** | `yarn test:smlib:cpp` | Builds & runs `smlib_smoke` and `smlib_unit_tests` (414 checks) |
| **Start dev app** | `yarn start` | Runs `ensure:smlib` then launches Electron Forge dev server |
| **Package app** | `yarn package` | Runs `ensure:smlib` then builds standalone Electron 45 app into `out/` |
| **Make installers** | `yarn make` | Runs `ensure:smlib` then builds platform distributables (Squirrel, DEB, RPM, ZIP, etc.) |
| **Typecheck** | `yarn typecheck` | Runs TypeScript `6.0.3` strict check (`tsc --noEmit`, `isolatedModules: true`) |
| **Lint** | `yarn lint` | Runs `eslint .` via `eslint.config.mjs` (flat config) |
| **Full CI test suite** | `yarn ci` | Runs `ensure:smlib` then all 119 auto-discovered Jest suites (`jest.ci.config.ts`) incl. diagnostics, memory stress, perf & UI tests |
| **Local ASan check** | `yarn check:asan` | Builds & runs all 414 C++ checks under AddressSanitizer (`ENABLE_ASAN=ON`) |
| **Local leak stress** | `yarn check:leaks` | Runs 200-round native modeling, tessellation & SMB stress test (zero handle leaks) |
| **Local pre-commit check** | `yarn check:local` | Runs `typecheck`, `ensure:smlib`, `check:leaks`, `check:asan` & core Jest suites |
| **Collect diagnostics** | `yarn diag:collect` | Collects symbolized `diagnostic-report.txt` for latest (or `--crash`) session |
| **Perf benchmarks** | `yarn bench` | Runs `__tests__/Performance.test.ts` |

---

## 3. Code Style & Conventions

### TypeScript & Preact (`src/`)
- **Strict TypeScript (`6.0.3`)**: `noImplicitAny: true`, `strictFunctionTypes: true`, `isolatedModules: true`.
- **Kernel Boundary**: Never import native `.node` addons directly outside `src/kernel/smlib/binding.ts`. Always program against `IKernel` (`getKernel()`) and `HandleRef` with explicit lifecycle management.
- **Units**: SMLib operates in **1:1 world units** (no legacy scaling factor).
- **Web Components + Preact**: UI components register custom elements (`customElements.define('crane3d-...', ...)`).
- **Typed Arrays & Blobs**: Wrap `Buffer` / `Uint8Array` views explicitly when constructing Web `Blob` instances (`new Blob([new Uint8Array(data)])`).

### C++ Backend (`backends/smlib/`, `.clang-format`)
- **V8 Memory Cage Safety**: Never use `napi_create_external_arraybuffer` with raw C++ heap pointers. Always allocate V8-managed `Napi::ArrayBuffer` / `Napi::TypedArray` and `memcpy` into it.
- **Generational Handles**: All BRep/Curve/Surface handles pass through `HandleTable` with generation counters and Copy-on-Write (CoW) cloning on mutating operations.
- **Formatting**: C++ formatting is governed by `.clang-format`.

### Git Commit Style
- Use **Conventional Commits**: `<type>(<scope>): <imperative summary>` (e.g., `feat(kernel): ...`, `fix(selection): ...`, `ci: ...`).

---

## 4. Boundaries & Critical Constraints

1. **Zero Proprietary Kernel Dependencies**:
   - All legacy proprietary kernel assets (`generate/`, `lib/c3d/`, `legacy-c3d-stub.ts`, `c3d.node`) have been completely removed. Do not reintroduce any proprietary SDK bindings or license-key checks.
2. **Keep `three` pinned at `0.187.0` (`@types/three` `0.187.x`)**:
   - Viewport shaders and post-processing pipelines (`OutlinePass.ts`, `Viewport.tsx`, `ViewportNavigator.ts`, `VisualModel.ts`) use Three.js r187 `three/addons/*.js` imports and `ColorManagement` / `OutputPass`; ESLint `no-restricted-imports` forbids legacy `three/examples/jsm/*` paths.
3. **License & Attribution**:
   - Keep `LICENSE` (LGPL-3.0) and `plasticity.LICENSE` intact; never strip upstream copyright notices.
4. **Git Submodules**:
   - `.gitmodules` points `external/usd-brep` to `https://github.com/NVIDIA-Omniverse/usd-brep.git` so CI runs cleanly with `submodules: recursive`.
5. **UI & Feature Test Synchronization (Mandatory Rule)**:
   - Whenever modifying GUI layout (`src/index.html`, `src/css/index.css`), HUD Web Components (`src/components/`), or command dialogs/features (`src/commands/**/*Dialog.tsx`), you MUST synchronously update and pass `__tests__/components/GuiLayout.test.ts`, `__tests__/components/UiComponents.test.ts`, and `__tests__/components/CommandDialogs.test.ts` (which enforces 100% `*Dialog.tsx` coverage) before pushing.

6. **Design Documentation Synchronization (Mandatory Rule)**:
   - Whenever modifying architecture, runtime/toolchain versions, SMLib kernel/N-API boundaries, editor/serialization, tessellation/rendering, selection/snapping, command/factory resilience, GUI layout, diagnostics, or CI/build workflows, you MUST check the code-to-doc mapping matrix in `docs/AGENTS.md` and refresh the affected `docs/deisgn/*.md` documents (plus `docs/deisgn/README.md`) before pushing.
