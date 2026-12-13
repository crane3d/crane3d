# AGENTS.md — Crane3D (`crane3d/plasticity`)

> **Project**: Crane3D (forked from Plasticity, LGPL-3.0)  
> **Stack**: Electron 19.1.9 + TypeScript 5.9 + Preact 10 + Three.js 0.140 + C3D Native Addon (`c3d.node`)  
> **Runtime / Pkg**: Node.js `22.x` · Yarn `3.1.1` (`nodeLinker: node-modules`)

---

## 1. Architecture Overview

Crane3D is a desktop NURBS/B-Rep CAD modeling application built on Electron with a C++ geometric kernel (`c3d.node`) exposed via N-API.

```text
crane3d/plasticity/
├── src/
│   ├── index.ts              # Electron main process (window lifecycle, crashReporter, native menu)
│   ├── Menu.ts               # Native application menu & OrbitMode switching
│   ├── renderer.ts           # Renderer entry point (loads themes/settings, mounts Editor & UI)
│   ├── command/              # Base Command / GeometryFactory framework & gizmo/dialog abstractions
│   ├── commands/             # Concrete modeling commands (boolean, curve, fillet, loft, hole, etc.)
│   ├── components/           # Preact custom-element UI (viewport, toolbar, outliner, dialog, planes, snaps)
│   ├── editor/               # Core application state: Editor, History/Memento, ImporterExporter, Backup, Images
│   ├── kernel/               # Kernel-level wrappers & geometry helpers around c3d
│   ├── selection/            # SelectionDatabase, SelectionProxy, TypedSelection (Solid/Face/Edge/Curve/ControlPoint)
│   ├── startup/              # Default keymaps, theme loader, user settings
│   ├── visual_model/         # Three.js scene graph & visual representations of B-Rep topology
│   ├── css/ & img/           # Tailwind CSS styles, HDRIs, MatCaps
│   └── types/                # Ambient TypeScript declarations (including c3d.node typings)
├── generate/
│   ├── api.mjs               # C3D C++ API declaration metadata used for N-API binding generation
│   ├── src/generate.mjs      # Codegen script: emits C++ wrappers + TS enums, formats with clang-format
│   ├── manual/               # Hand-written C++ N-API addons (MeshAddon.cc, SolidDuplicateAddon.cc, etc.)
│   └── templates/            # EJS templates for binding.gyp and generated C++ bindings
├── lib/c3d/                  # Generated C++ bindings & TypeScript enums (only enums.ts is linted)
├── dot-plasticity/           # Default user configuration files copied into build output (keymap.json, etc.)
├── vendor/
│   ├── microsoft/            # Vendored Microsoft dependencies
│   └── usd-brep/             # Git submodule (NVIDIA-Omniverse/usd-brep)
├── __tests__/ & __mocks__/   # Jest unit & jsdom tests (Note: console.ts currently expects root license-key.json)
├── forge.config.js           # Electron Forge v7 packaging & .forge-meta prebuilt c3d.node protection
├── webpack.*.config.js       # Main & renderer Webpack 5 configurations
├── eslint.config.mjs         # ESLint v9 flat config
└── jest.config.ts            # Jest v29 + ts-jest configuration
```

---

## 2. Build, Lint & Test Commands

Always use **Yarn 3** (`.yarn/releases/yarn-3.1.1.cjs`) rather than `npm` or `pnpm`.

| Task | Command | Notes |
| :--- | :--- | :--- |
| **Install dependencies** | `yarn install --immutable` | Fallback to `yarn install` if lockfile checksums differ across OS |
| **Start dev app** | `yarn start` | Launches Electron Forge dev server with Webpack |
| **Package app** | `yarn package` | Builds standalone app into `out/`; preserves prebuilt `build/Release/c3d.node` |
| **Make installers** | `yarn make` | Builds platform distributables (Squirrel, DEB, RPM, ZIP, etc.) |
| **Typecheck** | `yarn exec tsc --noEmit` | Runs TypeScript `5.9.3` strict check (`isolatedModules: true`) |
| **Lint** | `yarn lint` | Runs `eslint .` via `eslint.config.mjs` (flat config) |
| **C++ codegen** | `yarn generate` | Requires `vendor/c3d/` SDK headers/libs and `clang-format` |
| **Native rebuild** | `yarn rebuild` | Runs `node-gyp rebuild -j max`; **only run when `vendor/c3d/` is present** |
| **Unit tests** | `yarn test` | Runs Jest (`jsdom`); requires `license-key.json` at repo root for full suite |

---

## 3. Code Style & Conventions

### TypeScript & Preact (`src/`)
- **Strict TypeScript (`5.9.3`)**: `noImplicitAny: true`, `strictFunctionTypes: true`, `isolatedModules: true`. Always add explicit return types on getters/overrides and avoid relying on legacy ambient `NodeJS` types (`@types/node` v22 is installed).
- **Web Components + Preact**: UI components register custom elements (`customElements.define('plasticity-...', ...)`). Use standard lowercase HTML/ARIA attributes in JSX (`spellcheck`, `aria-disabled` instead of invalid `disabled` on `<div>`).
- **Typed Arrays & Blobs**: Wrap `Buffer` / `Uint8Array` views explicitly when constructing Web `Blob` instances (`new Blob([new Uint8Array(data)])`) to satisfy TS 5.9 `BlobPart` types.
- **Formatting**: 4-space indentation, single or double quotes consistent with surrounding file, semicolons retained.

### C++ Codegen & Native Addons (`generate/`, `.clang-format`)
- C++ formatting is governed by `.clang-format` (Allman-style brace wrapping, 4 spaces, 150-column limit, `Cpp11` standard). `astyle` has been completely removed—do not reintroduce `.astylerc`.

### Git Commit Style
- Use **Conventional Commits** for feature/fix commits: `<type>(<scope>): <imperative summary>` (e.g., `fix(readme): ...`, `feat(selection): ...`, `ci: ...`).
- Keep commit titles concise, English-first for code changes, and scoped to a single logical change.

---

## 4. Boundaries & Critical Constraints

1. **DO NOT upgrade `electron` above `19.1.9` yet**:
   - The repository relies on a precompiled `build/Release/c3d.node` while `vendor/c3d/` SDK headers/libraries are absent.
   - Electron 21+ enforces V8 Memory Cage / Sandbox, which crashes `c3d.node` (`Error: External buffers are not allowed` in `MeshAddon.cc` / `SolidDuplicateAddon.cc`). See `TODO.md` and `handoff.md` for the full migration plan once `vendor/c3d/` is available.
2. **DO NOT run `node-gyp rebuild` or delete `build/Release/` without `vendor/c3d/`**:
   - `forge.config.js` contains protection logic that writes `build/Release/.forge-meta` when `vendor/c3d` is missing so `@electron/rebuild` does not wipe precompiled binaries. Do not remove this guard.
3. **DO NOT upgrade `three` (`^0.140.0`) or `@types/three` (`0.139.0`) casually**:
   - Viewport shaders and geometry pipelines (`OutlinePass.js`, `Viewport.tsx`, `VisualModel.ts`, `ExportFactory.ts`) depend directly on Three.js r140 internals (`sRGBEncoding`, `PlaneBufferGeometry`, `mergeBufferGeometries`, `GammaCorrectionShader`).
4. **DO NOT edit generated files under `lib/c3d/` manually**:
   - All files in `lib/c3d/` (except `lib/c3d/enums.ts` lint rules) are generated by `generate/src/generate.mjs`. Edit `generate/templates/` or `generate/manual/` instead.
5. **License & Attribution**:
   - Keep `LICENSE` (LGPL-3.0) and `plasticity.LICENSE` intact; never strip upstream copyright notices.
6. **Git Submodules**:
   - `.gitmodules` points `vendor/usd-brep` to a local SSH host alias (`git@crane3d.github:NVIDIA-Omniverse/usd-brep.git`). Do not enable `submodules: true` in public/CI checkout workflows without updating the URL.
