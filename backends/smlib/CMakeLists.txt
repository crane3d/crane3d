cmake_minimum_required(VERSION 3.22)
cmake_policy(SET CMP0091 NEW)

project(smlib_backend LANGUAGES CXX)

option(BUILD_NAPI_ADDON "Build Node-API native addon (smlib.node)" ON)
option(BUILD_CPP_TESTS "Build standalone C++ smoke and unit tests" ON)
option(ENABLE_ASAN "Enable AddressSanitizer instrumentation" OFF)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Default to Release on single-config generators (Make/Ninja) and match
# multi-config output layout (build/Release/<target>) across platforms.
if(NOT CMAKE_CONFIGURATION_TYPES)
    if(NOT CMAKE_BUILD_TYPE)
        set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
    endif()
    set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/${CMAKE_BUILD_TYPE}")
    set(CMAKE_LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/${CMAKE_BUILD_TYPE}")
    set(CMAKE_ARCHIVE_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/${CMAKE_BUILD_TYPE}")
endif()

if(MSVC)
    # Must match Node.js / Electron dynamic CRT (/MD); never use /MT.
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreadedDLL")
endif()

if(ENABLE_ASAN)
    if(MSVC)
        # /EHsc prevents C4530; /Zi + /FS enable debug info required by MSVC ASan (prevents C5072).
        add_compile_options(/EHsc /Zi /FS /fsanitize=address)
        add_link_options(/DEBUG)
    else()
        add_compile_options(-fsanitize=address -fno-omit-frame-pointer -O1 -g)
        add_link_options(-fsanitize=address)
    endif()
endif()

set(USD_BREP_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../external/usd-brep")
set(SMLIB_SRC_DIR "${USD_BREP_ROOT}/source/SMLib/src")
set(SMLIB_INC_DIR "${USD_BREP_ROOT}/source/SMLib/inc")
set(SM_API_SRC_DIR "${USD_BREP_ROOT}/source/SM_API/src")
set(SM_API_INC_DIR "${USD_BREP_ROOT}/source/SM_API/inc")

if(NOT EXISTS "${SM_API_INC_DIR}/SmApiBrep.h")
    message(FATAL_ERROR
        "external/usd-brep submodule not found or not initialized.\n"
        "Run: git submodule sync --recursive && git submodule update --init --recursive"
    )
endif()

# ------------------------------------------------------------------------------
# Static library: SMLib (pure C++ geometric kernel, zero OpenUSD/Python/OCCT/TBB)
# ------------------------------------------------------------------------------
file(GLOB SMLIB_SOURCES CONFIGURE_DEPENDS "${SMLIB_SRC_DIR}/*.cpp")
# Exclude Windows DLL entry point when building as a static library.
list(FILTER SMLIB_SOURCES EXCLUDE REGEX ".*/SmDllMain\\.cpp$")

# Keep the static library name distinct from the addon on case-insensitive filesystems.
add_library(smlib_kernel STATIC ${SMLIB_SOURCES})
target_include_directories(smlib_kernel SYSTEM PUBLIC "${SMLIB_INC_DIR}")
target_compile_definitions(smlib_kernel
    PUBLIC
        NOMINMAX
        $<$<CONFIG:Debug>:_DEBUG>
        $<$<NOT:$<CONFIG:Debug>>:NDEBUG>
    PRIVATE
        $<$<CXX_COMPILER_ID:MSVC>:WIN32_LEAN_AND_MEAN>
        $<$<CXX_COMPILER_ID:MSVC>:_CRT_SECURE_NO_WARNINGS>
        $<$<CXX_COMPILER_ID:MSVC>:_SCL_SECURE_NO_WARNINGS>
)

if(MSVC)
    target_compile_options(smlib_kernel PRIVATE
        /utf-8
        /bigobj
        /W1
        /wd4996
        /wd4244
        /wd4267
        /wd4251
        /wd4305
    )
else()
    target_compile_options(smlib_kernel PRIVATE
        -Wno-write-strings
        -Wno-unused-variable
        -Wno-unused-but-set-variable
        -Wno-sign-compare
    )
    if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64|ARM64)$" OR APPLE)
        # Keep multiply-add rounding consistent with x86_64/Windows (matches premake5.lua).
        target_compile_options(smlib_kernel PRIVATE -ffp-contract=off)
    endif()
endif()

# ------------------------------------------------------------------------------
# Static library: SM_API (high-level C++ modeling API)
# ------------------------------------------------------------------------------
file(GLOB SM_API_SOURCES CONFIGURE_DEPENDS "${SM_API_SRC_DIR}/*.cpp")

add_library(SM_API STATIC ${SM_API_SOURCES})
target_include_directories(SM_API SYSTEM PUBLIC "${SM_API_INC_DIR}")
target_link_libraries(SM_API PUBLIC smlib_kernel)
# Define SM_API_EXPORTS publicly so Windows consumers of static SM_API never
# expand SMAPI_EXPORT to __declspec(dllimport).
target_compile_definitions(SM_API
    PUBLIC
        SM_API_EXPORTS
    PRIVATE
        $<$<CXX_COMPILER_ID:MSVC>:WIN32_LEAN_AND_MEAN>
        $<$<CXX_COMPILER_ID:MSVC>:_CRT_SECURE_NO_WARNINGS>
        $<$<CXX_COMPILER_ID:MSVC>:_SCL_SECURE_NO_WARNINGS>
)

if(MSVC)
    target_compile_options(SM_API PRIVATE
        /utf-8
        /bigobj
        /W1
        /wd4996
        /wd4244
        /wd4267
        /wd4251
        /wd4305
    )
else()
    target_compile_options(SM_API PRIVATE
        -Wno-write-strings
        -Wno-unused-variable
        -Wno-unused-but-set-variable
        -Wno-sign-compare
    )
    if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64|ARM64)$" OR APPLE)
        target_compile_options(SM_API PRIVATE -ffp-contract=off)
    endif()
endif()

# ------------------------------------------------------------------------------
# Shared C++ core sources (compiled without N-API for C++ unit tests, and with
# CRANE_SMLIB_NAPI for the Node-API addon)
# ------------------------------------------------------------------------------
set(SMLIB_BACKEND_CORE_SOURCES
    "${CMAKE_CURRENT_SOURCE_DIR}/src/handle_table.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/error_mapper.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/topology_id.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/ops_primitives.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/ops_curves.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/ops_solids.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/ops_io.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/ops_queries.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/tessellator.cc"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/crash_diagnostics.cc"
)

# ------------------------------------------------------------------------------
# Standalone C++ smoke & unit test targets
# ------------------------------------------------------------------------------
if(BUILD_CPP_TESTS)
    add_executable(smlib_smoke
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke_main.cpp"
    )
    target_link_libraries(smlib_smoke PRIVATE SM_API)
    if(MSVC)
        target_compile_options(smlib_smoke PRIVATE /utf-8 /W3 /wd4996)
    else()
        target_compile_options(smlib_smoke PRIVATE -Wall -Wextra)
    endif()

    add_executable(smlib_unit_tests
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/unit_tests.cpp"
        ${SMLIB_BACKEND_CORE_SOURCES}
    )
    target_include_directories(smlib_unit_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")
    target_link_libraries(smlib_unit_tests PRIVATE SM_API)
    if(MSVC)
        target_compile_options(smlib_unit_tests PRIVATE /utf-8 /W3 /wd4996 /Zi)
        target_link_options(smlib_unit_tests PRIVATE /DEBUG)
        target_link_libraries(smlib_unit_tests PRIVATE DbgHelp Psapi)
    else()
        target_compile_options(smlib_unit_tests PRIVATE -Wall -Wextra -g1 -fno-omit-frame-pointer)
        if(UNIX AND NOT APPLE)
            target_link_options(smlib_unit_tests PRIVATE -rdynamic)
        endif()
    endif()
endif()

# ------------------------------------------------------------------------------
# Node-API native addon target: smlib.node
# ------------------------------------------------------------------------------
if(BUILD_NAPI_ADDON)
    set(NODE_INCLUDE_DIR "")
    set(NODE_IMPORT_LIB "")
    if(DEFINED CMAKE_JS_INC AND NOT "${CMAKE_JS_INC}" STREQUAL "")
        set(NODE_INCLUDE_DIR ${CMAKE_JS_INC})
        if(DEFINED CMAKE_JS_LIB AND NOT "${CMAKE_JS_LIB}" STREQUAL "")
            set(NODE_IMPORT_LIB ${CMAKE_JS_LIB})
        endif()
    else()
        execute_process(
            COMMAND node -e [[
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const nodeVer = process.versions.node;
const arch = process.arch;
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

let electronVer = '';
try {
  electronVer = require('./node_modules/electron/package.json').version;
} catch {}

function candidateRoots() {
  const roots = [
    path.resolve(path.dirname(process.execPath), '..'),
    path.join(localAppData, 'node-gyp', 'Cache', nodeVer),
    path.join(os.homedir(), '.node-gyp', nodeVer),
    path.join(os.homedir(), '.cmake-js', `node-${arch}`, `v${nodeVer}`),
  ];
  if (electronVer) {
    roots.push(path.join(os.homedir(), '.electron-gyp', electronVer));
    roots.push(path.join(os.homedir(), '.cmake-js', `electron-${arch}`, `v${electronVer}`));
  }
  return roots;
}

function findHeadersAndLib() {
  for (const root of candidateRoots()) {
    const inc = path.join(root, 'include', 'node');
    if (fs.existsSync(path.join(inc, 'node_api.h'))) {
      let lib = '';
      if (process.platform === 'win32') {
        const libCandidates = [
          path.join(root, arch, 'node.lib'),
          path.join(root, `win-${arch}`, 'node.lib'),
          path.join(path.dirname(process.execPath), 'node.lib'),
        ];
        lib = libCandidates.find((p) => fs.existsSync(p)) || '';
      }
      return { inc, lib };
    }
  }
  if (fs.existsSync('/usr/include/node/node_api.h')) {
    return { inc: '/usr/include/node', lib: '' };
  }
  return null;
}

let found = findHeadersAndLib();
if (!found || (process.platform === 'win32' && !found.lib)) {
  const nodeGypBin = path.resolve('node_modules', 'node-gyp', 'bin', 'node-gyp.js');
  if (fs.existsSync(nodeGypBin)) {
    try {
      cp.execFileSync(process.execPath, [nodeGypBin, 'install', `--target=${nodeVer}`, `--arch=${arch}`], {
        stdio: 'ignore',
      });
      found = findHeadersAndLib();
    } catch {}
  }
}

if (found) {
  process.stdout.write(`${found.inc.replace(/\\/g, '/')};${found.lib.replace(/\\/g, '/')}`);
}
]]
            WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../.."
            OUTPUT_VARIABLE NODE_DETECT_RESULT
            OUTPUT_STRIP_TRAILING_WHITESPACE
        )
        if(NOT "${NODE_DETECT_RESULT}" STREQUAL "")
            list(LENGTH NODE_DETECT_RESULT NODE_DETECT_LEN)
            if(NODE_DETECT_LEN GREATER_EQUAL 1)
                list(GET NODE_DETECT_RESULT 0 DETECTED_NODE_INC)
                if(EXISTS "${DETECTED_NODE_INC}/node_api.h")
                    set(NODE_INCLUDE_DIR "${DETECTED_NODE_INC}")
                endif()
            endif()
            if(NODE_DETECT_LEN GREATER_EQUAL 2)
                list(GET NODE_DETECT_RESULT 1 DETECTED_NODE_LIB)
                if(NOT "${DETECTED_NODE_LIB}" STREQUAL "" AND EXISTS "${DETECTED_NODE_LIB}")
                    set(NODE_IMPORT_LIB "${DETECTED_NODE_LIB}")
                endif()
            endif()
        endif()

        if("${NODE_INCLUDE_DIR}" STREQUAL "")
            message(FATAL_ERROR
                "Could not locate node_api.h.\n"
                "Run 'npx node-gyp install' or set CMAKE_JS_INC (and CMAKE_JS_LIB on Windows)."
            )
        endif()
    endif()

    if(WIN32 AND "${NODE_IMPORT_LIB}" STREQUAL "")
        message(FATAL_ERROR
            "Located node_api.h at ${NODE_INCLUDE_DIR}, but could not locate node.lib required on Windows.\n"
            "Run 'npx node-gyp install' or pass -DCMAKE_JS_LIB=<path/to/node.lib>."
        )
    endif()

    execute_process(
        COMMAND node -p "require('path').dirname(require.resolve('node-addon-api/napi.h'))"
        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../.."
        OUTPUT_VARIABLE NODE_ADDON_API_DIR
        OUTPUT_STRIP_TRAILING_WHITESPACE
    )
    string(REPLACE "\"" "" NODE_ADDON_API_DIR "${NODE_ADDON_API_DIR}")
    if(NOT EXISTS "${NODE_ADDON_API_DIR}/napi.h")
        set(NODE_ADDON_API_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../node_modules/node-addon-api")
    endif()

    add_library(smlib SHARED
        "${CMAKE_CURRENT_SOURCE_DIR}/src/addon.cc"
        ${SMLIB_BACKEND_CORE_SOURCES}
    )
    set_target_properties(smlib PROPERTIES
        PREFIX ""
        SUFFIX ".node"
    )
    target_include_directories(smlib
        PRIVATE
            "${CMAKE_CURRENT_SOURCE_DIR}/src"
        SYSTEM PRIVATE
            ${NODE_INCLUDE_DIR}
            "${NODE_ADDON_API_DIR}"
    )
    target_compile_definitions(smlib PRIVATE
        CRANE_SMLIB_NAPI=1
        NAPI_VERSION=8
    )
    target_link_libraries(smlib PRIVATE SM_API)

    if(NOT "${NODE_IMPORT_LIB}" STREQUAL "")
        target_link_libraries(smlib PRIVATE ${NODE_IMPORT_LIB})
    endif()

    if(APPLE)
        target_link_options(smlib PRIVATE -undefined dynamic_lookup)
    endif()

    if(MSVC)
        # Resolve Node-API imports from the running host (Electron or Node).
        set(delay_hook "${CMAKE_CURRENT_SOURCE_DIR}/../../node_modules/node-gyp/src/win_delay_load_hook.cc")
        target_sources(smlib PRIVATE "${delay_hook}")
        set_source_files_properties("${delay_hook}" PROPERTIES COMPILE_DEFINITIONS "HOST_BINARY=\"node.exe\"")
        target_link_options(smlib PRIVATE /DELAYLOAD:node.exe /DEBUG)
        target_link_libraries(smlib PRIVATE delayimp DbgHelp Psapi)
        target_compile_options(smlib PRIVATE /utf-8 /W3 /wd4996 /Zi)
    else()
        target_compile_options(smlib PRIVATE -Wall -Wextra -g1 -fno-omit-frame-pointer)
    endif()

    set(SMLIB_OUTPUT_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../build/Release")
    if(MSVC)
        add_custom_command(TARGET smlib POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E make_directory "${SMLIB_OUTPUT_DIR}"
            COMMAND ${CMAKE_COMMAND} -E copy_if_different "$<TARGET_FILE:smlib>" "${SMLIB_OUTPUT_DIR}/smlib.node"
            COMMAND ${CMAKE_COMMAND} -E copy_if_different "$<TARGET_PDB_FILE:smlib>" "${SMLIB_OUTPUT_DIR}/smlib.pdb"
            COMMENT "Copying smlib.node and smlib.pdb to ${SMLIB_OUTPUT_DIR}"
        )
    else()
        add_custom_command(TARGET smlib POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E make_directory "${SMLIB_OUTPUT_DIR}"
            COMMAND ${CMAKE_COMMAND} -E copy_if_different "$<TARGET_FILE:smlib>" "${SMLIB_OUTPUT_DIR}/smlib.node"
            COMMENT "Copying smlib.node to ${SMLIB_OUTPUT_DIR}"
        )
    endif()
endif()
