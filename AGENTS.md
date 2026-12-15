# AGENTS.md — Crane3D (`crane3d/plasticity`)

> **Project**: Crane3D (forked from Plasticity, LGPL-3.0)  
> **Stack**: Electron 35 LTS + TypeScript 5.9 + Preact 10 + Three.js 0.140 + SMLib Native Addon (`smlib.node`)  
> **Runtime / Pkg**: Node.js `22.x` · Yarn `3.1.1` (`nodeLinker: node-modules`)

---

## 1. Architecture Overview

Crane3D is a desktop NURBS/B-Rep CAD modeling application built on Electron 35 LTS with an open-source C++ geometric kernel (**SMLib / `usd-brep`**) exposed via a V8-sandbox-safe Node-API (N-API) addon (`build/Release/smlib.node`).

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
├── forge.config.js           # Electron Forge v7 packaging & prebuilt smlib.node protection
├── webpack.*.config.js       # Main & renderer Webpack 5 configurations
├── eslint.config.mjs         # ESLint v9 flat config
├── jest.config.ts            # Base Jest v29 + ts-jest configuration
└── jest.ci.config.ts         # Full migrated CI suite configuration (used by yarn ci)
```

---

## 2. Build, Lint & Test Commands

Always use **Yarn 3** (`.yarn/releases/yarn-3.1.1.cjs`) rather than `npm` or `pnpm`.

| Task | Command | Notes |
| :--- | :--- | :--- |
| **Install dependencies** | `yarn install --immutable` | Uses Yarn 3 lockfile |
| **Build SMLib addon** | `yarn build:smlib` | Compiles `backends/smlib` via CMake -> `build/Release/smlib.node` |
| **C++ smoke & unit tests** | `yarn test:smlib:cpp` | Builds & runs `smlib_smoke` and `smlib_unit_tests` |
| **Start dev app** | `yarn start` | Launches Electron Forge dev server with Webpack |
| **Package app** | `yarn package` | Builds standalone Electron 35 app into `out/` bundling `build/Release/smlib.node` |
| **Make installers** | `yarn make` | Builds platform distributables (Squirrel, DEB, RPM, ZIP, etc.) |
| **Typecheck** | `yarn exec tsc --noEmit` | Runs TypeScript `5.9.3` strict check (`isolatedModules: true`) |
| **Lint** | `yarn lint` | Runs `eslint .` via `eslint.config.mjs` (flat config) |
| **Full CI test suite** | `yarn ci` | Runs all 60 migrated Jest suites (`jest.ci.config.ts`) incl. 1,000-round memory stress & perf benchmarks |
| **Perf benchmarks** | `yarn bench` | Runs `__tests__/Performance.test.ts` |

---

## 3. Code Style & Conventions

### TypeScript & Preact (`src/`)
- **Strict TypeScript (`5.9.3`)**: `noImplicitAny: true`, `strictFunctionTypes: true`, `isolatedModules: true`.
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
2. **DO NOT upgrade `three` (`^0.140.0`) or `@types/three` (`0.139.0`) casually**:
   - Viewport shaders and geometry pipelines (`OutlinePass.js`, `Viewport.tsx`, `VisualModel.ts`, `ExportFactory.ts`) depend directly on Three.js r140 internals.
3. **License & Attribution**:
   - Keep `LICENSE` (LGPL-3.0) and `plasticity.LICENSE` intact; never strip upstream copyright notices.
4. **Git Submodules**:
   - `.gitmodules` points `external/usd-brep` to `https://github.com/NVIDIA-Omniverse/usd-brep.git` so CI runs cleanly with `submodules: recursive`.
5. **Changelog Maintenance (`docs/changes.log`)**:
   - After modifying code, record significant improvements, bug fixes, migrations, and verification results at the top of `## Detailed Development Log` in `docs/changes.log` (matching the existing dated entry format).
6. **UI & Feature Test Synchronization (Mandatory Rule)**:
   - Whenever modifying GUI layout (`src/index.html`, `src/css/index.css`), HUD Web Components (`src/components/`), or command dialogs/features (`src/commands/**/*Dialog.tsx`), you MUST synchronously update and pass `__tests__/components/GuiLayout.test.ts`, `__tests__/components/UiComponents.test.ts`, and `__tests__/components/CommandDialogs.test.ts` (which enforces 100% `*Dialog.tsx` coverage) before pushing.
