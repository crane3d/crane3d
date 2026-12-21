# Crane3D

[中文版](./README.md)

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

![Crane3D preview](./img/crane3d-2026-12-15.png)

**Crane3D** is an actively maintained open-source 3D NURBS/B-Rep CAD modeling application forked from [Plasticity](https://github.com/nkallen/plasticity), powered by **Electron 45 + TypeScript 6.0 + Preact 10 + Three.js 0.187.0 + the open-source SMLib C++ geometric kernel (`external/usd-brep`)**.

- Website: [crane3d.com](https://crane3d.com/)
- Documentation (Wiki): [GitHub Wiki](https://github.com/crane3d/crane3d/wiki) (auto-synced from `docs/`: architecture, feature guides, command reference, and technical plans)
- Architecture & Design Docs: [docs/deisgn/README.md](./docs/deisgn/README.md)
- <ins>**Feature requests**</ins> and <ins>**Bug reports**</ins> should be submitted via [GitHub Issues](../../issues) or [GitHub Discussions](../../discussions).

## Development Environment Prerequisites

| Tool / Dependency | Required Version | Notes |
| :--- | :--- | :--- |
| **Git** | `2.30+` | Required for `--recursive` cloning of the `external/usd-brep` submodule |
| **Node.js** | `26.15` LTS | Matches CI and Electron 45 build toolchain |
| **Yarn** | `4.19.0` (bundled) | Located in `.yarn/releases/yarn-4.19.0.cjs` (`nodeLinker: node-modules`); always use `yarn` instead of `npm` or `pnpm` |
| **CMake** | `3.20+` | Builds the `backends/smlib` native N-API addon and C++ unit tests |
| **C++17 Compiler** | Native platform toolchain | See platform-specific instructions below |

### Platform-Specific Native Toolchain Setup
- **Windows**: Install **Visual Studio 2022** (or Build Tools for Visual Studio 2022) with the **"Desktop development with C++"** workload (MSVC + Windows SDK) and CMake.
- **macOS**: Install **Xcode Command Line Tools** (`xcode-select --install`) and CMake (`brew install cmake`).
- **Linux (Ubuntu / Debian)**: Install the C++ build toolchain and CMake:
  ```bash
  sudo apt-get update && sudo apt-get install -y build-essential cmake
  ```

## Build & Run Workflow

```bash
# 1. Clone the repository recursively with the SMLib kernel submodule (external/usd-brep)
git clone --recursive https://github.com/crane3d/plasticity.git
cd plasticity

# If you cloned without --recursive, initialize submodules first:
# git submodule update --init --recursive

# 2. Install JS, Electron, and build dependencies (does NOT compile the C++ kernel)
yarn install --immutable

# 3. Build the SMLib C++ native N-API addon (outputs build/Release/smlib.node)
yarn build:smlib

# 4. Launch the Electron dev environment (auto-verifies smlib.node & starts Webpack)
yarn start
```

### Automatic Native Addon Verification (`tools/ensure-smlib.cjs`)

Crane3D replaced the legacy `binding.gyp` / `@electron/rebuild` flow with a CMake-built, ABI-stable N-API addon (`build/Release/smlib.node`). To prevent missing-addon failures when running `yarn install && yarn start` on a fresh checkout—and to keep script behavior identical across Windows, macOS, and Linux—the repository provides `tools/ensure-smlib.cjs`:

- **Auto-build & fast-path skip**: `yarn start`, `yarn package`, `yarn make`, `yarn publish`, `yarn test`, and `yarn ci` all chain `yarn ensure:smlib` (`node tools/ensure-smlib.cjs`) upfront.
  - When `build/Release/smlib.node` **already exists**: skips CMake in ~10 ms so daily dev launches stay fast.
  - When `build/Release/smlib.node` **is missing**: verifies that `external/usd-brep` is initialized (failing early with an actionable message if empty), then runs the CMake Release build automatically.
- **Rebuilding after C++ edits**: Because `ensure:smlib` only checks file existence, run **`yarn build:smlib`** (which passes `--force` for an incremental CMake rebuild) whenever you edit C++ files under `backends/smlib/`, or **`yarn clean:smlib && yarn build:smlib`** for a clean rebuild.

## Common Development, Test & Packaging Scripts

| Command | Behavior & Purpose |
| :--- | :--- |
| `yarn install --immutable` | Install all JS/Electron dependencies from `yarn.lock` |
| `yarn ensure:smlib` | Run `tools/ensure-smlib.cjs`: build `build/Release/smlib.node` only if missing |
| `yarn build:smlib` | Run `tools/ensure-smlib.cjs --force`: force incremental CMake build of `build/Release/smlib.node` |
| `yarn clean:smlib` | Remove `backends/smlib/build` and `build/Release/smlib.node` |
| `yarn test:smlib:cpp` | Build and run pure C++ smoke & unit tests (`smlib_smoke` + `smlib_unit_tests`, 414 checks) |
| `yarn start` | `ensure:smlib` + launch Electron Forge dev server (Webpack Main/Renderer) |
| `yarn typecheck` | Run TypeScript `6.0.3` strict typecheck (`tsc --noEmit`) |
| `yarn lint` | Run ESLint v10 flat config checks |
| `yarn ci` | `ensure:smlib` + run the full CI Jest suite (119 auto-discovered suites: kernel, commands, viewport, diagnostics, memory stress & UI) |
| `yarn check:asan` | Run all 414 C++ unit tests locally under AddressSanitizer to catch UAF/OOB bugs (supports `--full` / `--leaks`) |
| `yarn check:leaks` | Run 200-round native modeling, tessellation & SMB stress test asserting zero handle leaks and stable RSS / ArrayBuffers |
| `yarn check:local` | Fast local pre-commit check (`typecheck` -> `ensure:smlib` -> `check:leaks` -> `check:asan` -> core Jest suites) |
| `yarn diag:collect` | Collect a symbolized `diagnostic-report.txt` for the latest session (or `--crash` for the latest crash session) |
| `yarn bench` | Run performance benchmarks (`__tests__/Performance.test.ts`) |
| `yarn package` | `ensure:smlib` + bundle standalone Electron 45 app into `out/` (embedding `smlib.node`) |
| `yarn make` | `ensure:smlib` + build platform installers (Windows Squirrel, macOS ZIP, Linux DEB/RPM, etc.) |

## Troubleshooting

1. **`Missing external/usd-brep submodule`**: Run `git submodule update --init --recursive`.
2. **C++ edits under `backends/smlib/` are not reflected after `yarn start`**: `ensure:smlib` fast-skips when `smlib.node` already exists; run `yarn build:smlib` explicitly to recompile.
3. **Cross-platform lockfile checksum warning on `yarn install --immutable`**: Fall back to `yarn install` locally if needed.
4. **Reporting crashes or memory issues**: Use `Help -> Export Diagnostic Report...` in the app or run `yarn diag:collect --crash` to attach a diagnostic report to your GitHub Issue. See [docs/deisgn/09-diagnostics-logging-and-crash-reporting.md](./docs/deisgn/09-diagnostics-logging-and-crash-reporting.md) for architecture details.

## License & Attribution

Crane3D is a derivative work based on [Plasticity](https://github.com/nkallen/plasticity) and is distributed under the same open-source license (LGPL-3.0). See [LICENSE](./LICENSE) and [plasticity.LICENSE](./plasticity.LICENSE) for details.
