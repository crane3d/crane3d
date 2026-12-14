cmake_minimum_required(VERSION 3.22)
cmake_policy(SET CMP0091 NEW)

project(smlib_backend LANGUAGES CXX)

option(BUILD_NAPI_ADDON "Build Node-API native addon (smlib.node)" ON)
option(BUILD_CPP_TESTS "Build standalone C++ smoke and unit tests" ON)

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

add_library(SMLib STATIC ${SMLIB_SOURCES})
target_include_directories(SMLib SYSTEM PUBLIC "${SMLIB_INC_DIR}")
target_compile_definitions(SMLib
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
    target_compile_options(SMLib PRIVATE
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
    target_compile_options(SMLib PRIVATE
        -Wno-write-strings
        -Wno-unused-variable
        -Wno-unused-but-set-variable
        -Wno-sign-compare
    )
    if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64|ARM64)$" OR APPLE)
        # Keep multiply-add rounding consistent with x86_64/Windows (matches premake5.lua).
        target_compile_options(SMLib PRIVATE -ffp-contract=off)
    endif()
endif()

# ------------------------------------------------------------------------------
# Static library: SM_API (high-level C++ modeling API)
# ------------------------------------------------------------------------------
file(GLOB SM_API_SOURCES CONFIGURE_DEPENDS "${SM_API_SRC_DIR}/*.cpp")

add_library(SM_API STATIC ${SM_API_SOURCES})
target_include_directories(SM_API SYSTEM PUBLIC "${SM_API_INC_DIR}")
target_link_libraries(SM_API PUBLIC SMLib)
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
# Standalone C++ smoke test target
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
endif()

# ------------------------------------------------------------------------------
# Node-API native addon target (implemented in Task T0.3)
# ------------------------------------------------------------------------------
if(BUILD_NAPI_ADDON)
    if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/src/addon.cc")
        message(STATUS "N-API addon sources found; configure N-API target here.")
    else()
        message(STATUS "BUILD_NAPI_ADDON=ON requested, but src/addon.cc does not exist yet (scheduled for T0.3).")
    endif()
endif()
