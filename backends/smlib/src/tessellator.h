#pragma once

#include "common.h"
#include "error_mapper.h"

#include <cstdint>
#include <string>
#include <vector>

class SmBrep;

namespace crane::smlib {

struct TessellationConfig {
    std::string quality = "standard";  // "preview" | "standard" | "fine"
    bool hasChordHeightTolerance = false;
    double chordHeightTolerance = 0.0;
    bool hasNormalAngleDegrees = false;
    double normalAngleDegrees = 15.0;
    bool hasMaxEdgeLength = false;
    double maxEdgeLength = 0.0;
    bool hasMaxAspectRatio = false;
    double maxAspectRatio = 0.0;
};

struct FaceMeshData {
    uint32_t faceId = 0;
    std::vector<float> positions;
    std::vector<float> normals;
    std::vector<uint32_t> indices;
    BoundingBox3 boundingBox = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
};

struct EdgePolylineData {
    uint32_t edgeId = 0;
    std::vector<float> positions;
    uint32_t startVertexId = 0;
    uint32_t endVertexId = 0;
};

struct VertexPointData {
    uint32_t vertexId = 0;
    Vec3 position = {0.0, 0.0, 0.0};
};

struct TessellationResult {
    std::vector<FaceMeshData> faces;
    std::vector<EdgePolylineData> edges;
    std::vector<VertexPointData> vertices;
};

bool TessellateBrep(
    SmBrep* brep,
    const TessellationConfig& config,
    TessellationResult& outResult,
    MappedError& outError
);

#ifdef CRANE_SMLIB_NAPI
Napi::Object TessellationResultToNapi(Napi::Env env, const TessellationResult& result);
#endif

}  // namespace crane::smlib
