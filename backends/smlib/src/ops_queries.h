#pragma once

#include "common.h"
#include "error_mapper.h"

#include <cstdint>
#include <string>
#include <vector>

class SmBrep;
class SmCurve;
class SmFace;

namespace crane::smlib {

struct MassPropertiesData {
    double volume = 0.0;
    double surfaceArea = 0.0;
    Vec3 centroid = {0.0, 0.0, 0.0};
    BoundingBox3 boundingBox = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
    uint32_t faceCount = 0;
    uint32_t edgeCount = 0;
    uint32_t vertexCount = 0;
    uint32_t shellCount = 0;
    bool isClosed = false;
    bool isManifold = false;
};

struct FaceInfoData {
    uint32_t faceId = 0;
    std::string surfaceType = "other";
    double area = 0.0;
    Vec3 centroid = {0.0, 0.0, 0.0};
    Vec3 normalAtCentroid = {0.0, 0.0, 1.0};
    bool isPlanar = false;
    bool hasPlane = false;
    Vec3 planeOrigin = {0.0, 0.0, 0.0};
    Vec3 planeNormal = {0.0, 0.0, 1.0};
    std::vector<uint32_t> adjacentEdgeIds;
};

struct EdgeInfoData {
    uint32_t edgeId = 0;
    std::string curveType = "other";
    double length = 0.0;
    bool isClosed = false;
    Vec3 startPoint = {0.0, 0.0, 0.0};
    Vec3 endPoint = {0.0, 0.0, 0.0};
    Vec3 midpoint = {0.0, 0.0, 0.0};
    std::vector<uint32_t> adjacentFaceIds;
};

struct ClosestPointData {
    Vec3 point = {0.0, 0.0, 0.0};
    double distance = 0.0;
    double parameterU = 0.0;
    bool hasParameterV = false;
    double parameterV = 0.0;
    bool hasNormal = false;
    Vec3 normal = {0.0, 0.0, 1.0};
    bool hasTangent = false;
    Vec3 tangent = {1.0, 0.0, 0.0};
};

struct CurveIntersectionData {
    Vec3 point = {0.0, 0.0, 0.0};
    double paramA = 0.0;
    double paramB = 0.0;
};

// Returns +1.0 if SmFace's surface normal points outward, -1.0 if inward.
double GetFaceOutwardNormalSign(const SmFace* face);

bool ComputeMassProperties(
    SmBrep* brep,
    MassPropertiesData& outProps,
    MappedError& outError
);

bool GetBoundingBox(
    const SmBrep* brep,
    BoundingBox3& outBox,
    MappedError& outError
);

bool GetFaceInfo(
    SmBrep* brep,
    uint32_t faceId,
    FaceInfoData& outInfo,
    MappedError& outError
);

bool GetEdgeInfo(
    SmBrep* brep,
    uint32_t edgeId,
    EdgeInfoData& outInfo,
    MappedError& outError
);

bool ClosestPointOnCurveOp(
    const SmCurve* curve,
    const Vec3& queryPoint,
    bool clampToRange,
    double rangeMin,
    double rangeMax,
    ClosestPointData& outResult,
    MappedError& outError
);

bool ClosestPointOnEdgeOp(
    SmBrep* brep,
    uint32_t edgeId,
    const Vec3& queryPoint,
    ClosestPointData& outResult,
    MappedError& outError
);

bool ClosestPointOnFaceOp(
    SmBrep* brep,
    uint32_t faceId,
    const Vec3& queryPoint,
    ClosestPointData& outResult,
    MappedError& outError
);

bool IntersectCurvesOp(
    SmCurve* curveA,
    SmCurve* curveB,
    double tolerance,
    std::vector<CurveIntersectionData>& outPoints,
    MappedError& outError
);

bool IntersectCurveBrepOp(
    SmCurve* curve,
    SmBrep* brep,
    double tolerance,
    std::vector<Vec3>& outPoints,
    MappedError& outError
);

bool ClassifyPointInSolidOp(
    const SmBrep* brep,
    const Vec3& queryPoint,
    std::string& outClassification,
    MappedError& outError
);


struct CurveCanonicalInfoData {
    std::string curveType = "other";  // line | circle | arc | ellipse | nurbs | other
    bool isClosed = false;
    bool isPlanar = false;
    double length = 0.0;
    Vec3 startPoint = {0.0, 0.0, 0.0};
    Vec3 endPoint = {0.0, 0.0, 0.0};
    Vec3 midpoint = {0.0, 0.0, 0.0};
    bool hasCenter = false;
    Vec3 center = {0.0, 0.0, 0.0};
    Vec3 normal = {0.0, 0.0, 1.0};
    Vec3 xAxis = {1.0, 0.0, 0.0};
    double radius = 0.0;
    double majorRadius = 0.0;
    double minorRadius = 0.0;
    double startAngleRad = 0.0;
    double endAngleRad = 0.0;
    bool hasPlane = false;
    Vec3 planeOrigin = {0.0, 0.0, 0.0};
    Vec3 planeNormal = {0.0, 0.0, 1.0};
};

struct CurveDerivativesData {
    Vec3 point = {0.0, 0.0, 0.0};
    Vec3 firstDerivative = {1.0, 0.0, 0.0};
    Vec3 secondDerivative = {0.0, 0.0, 0.0};
    Vec3 tangent = {1.0, 0.0, 0.0};
    Vec3 normal = {0.0, 0.0, 0.0};
    double curvature = 0.0;
    double parameter = 0.0;
};

bool GetCurveCanonicalInfoOp(
    const SmCurve* curve,
    bool hasRange,
    double rangeMin,
    double rangeMax,
    CurveCanonicalInfoData& outInfo,
    MappedError& outError
);

bool GetEdgeCanonicalInfoOp(
    SmBrep* brep,
    uint32_t edgeId,
    CurveCanonicalInfoData& outInfo,
    MappedError& outError
);

bool EvaluateCurveDerivativesOp(
    const SmCurve* curve,
    double t,
    bool normalized,
    bool hasRange,
    double rangeMin,
    double rangeMax,
    CurveDerivativesData& outData,
    MappedError& outError
);

bool EvaluateEdgeDerivativesOp(
    SmBrep* brep,
    uint32_t edgeId,
    double t,
    bool normalized,
    CurveDerivativesData& outData,
    MappedError& outError
);

}  // namespace crane::smlib
