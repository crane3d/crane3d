cmake_minimum_required(VERSION 3.16)
project(crane_cad_converter LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(OpenCASCADE QUIET)

add_executable(crane-cad-converter src/main.cpp)

if(OpenCASCADE_FOUND)
    target_compile_definitions(crane-cad-converter PRIVATE CRANE_HAS_OCCT=1)
    target_include_directories(crane-cad-converter PRIVATE ${OpenCASCADE_INCLUDE_DIR})
    target_link_libraries(crane-cad-converter PRIVATE
        TKernel TKMath TKG2d TKG3d TKGeomBase TKBRep TKGeomAlgo TKTopAlgo
        TKShHealing TKXSBase TKSTEP TKIGES
    )
    message(STATUS "crane-cad-converter: OpenCASCADE found, enabling native STEP/IGES conversion")
else()
    message(STATUS "crane-cad-converter: OpenCASCADE not found; building SMB passthrough + diagnostics CLI")
endif()
