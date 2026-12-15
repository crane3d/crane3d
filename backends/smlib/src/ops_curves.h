#pragma once

#include "common.h"
#include "error_mapper.h"

#include <array>
#include <cstdint>
#include <vector>

class SmBrep;
class SmBSplineCurve;
class SmCurve;

namespace crane::smlib {

struct SampledCurveData {
    std::vector<float> positions;
    double length = 0.0;
    bool isClosed = false;
};

struct EvaluatedCurvePoint {
    Vec3 point{0.0, 0.0, 0.0};
    Vec3 tangent{1.0, 0.0, 0.0};
};

// Converts any SmCurve to a newly allocated SmBSplineCurve copy (caller owns result).
bool CloneCurveAsBSpline(const SmCurve* curve, SmBSplineCurve*& outBSpline, MappedError& outError);

bool CreateLineCurve(
    const Vec3& start,
    const Vec3& end,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateArcCurve(
    const Vec3& center,
    const Vec3& normal,
    const Vec3& start,
    double angleRad,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateArc3PtCurve(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateCircleCurve(
    const Vec3& center,
    const Vec3& normal,
    double radius,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateEllipseCurve(
    const Vec3& center,
    const Vec3& normal,
    const Vec3& majorAxis,
    double majorRadius,
    double minorRadius,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateRectangleCurve(
    const Vec3& center,
    const Vec3& normal,
    const Vec3& xAxis,
    double width,
    double height,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreatePolygonCurve(
    const Vec3& center,
    const Vec3& normal,
    double radius,
    uint32_t sides,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateInterpolatedSplineCurve(
    const std::vector<Vec3>& points,
    bool closed,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateSpiralCurve(
    const Vec3& origin,
    const Vec3& axis,
    const Vec3& startPoint,
    double turns,
    double height,
    double radiusEnd,
    bool hasRadiusEnd,
    SmCurve*& outCurve,
    MappedError& outError
);

bool OffsetCurveOp(
    const SmCurve* source,
    double distance,
    const Vec3* planeNormal,
    SmCurve*& outCurve,
    MappedError& outError
);

bool ProjectCurveOntoBrepOp(
    const SmCurve* sourceCurve,
    const SmBrep* targetBrep,
    const Vec3* direction,
    std::vector<SmCurve*>& outCurves,
    MappedError& outError
);

bool JoinCurvesOp(
    const std::vector<const SmCurve*>& sources,
    double tolerance,
    SmCurve*& outCurve,
    MappedError& outError
);

bool SampleCurveOp(
    const SmCurve* curve,
    double chordTolerance,
    SampledCurveData& outData,
    MappedError& outError
);

bool EvaluateCurveOp(
    const SmCurve* curve,
    double normalizedT,
    EvaluatedCurvePoint& outEval,
    MappedError& outError
);

bool TransformCurve(
    const SmCurve* source,
    const std::array<double, 16>& mat4,
    SmCurve*& outCurve,
    MappedError& outError
);

bool MirrorCurve(
    const SmCurve* source,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SmCurve*& outCurve,
    MappedError& outError
);


struct CurveControlPointsData {
    std::vector<Vec3> points;
    std::vector<double> weights;
    uint32_t degree = 1;
    bool isRational = false;
    bool isClosed = false;
};

struct FilletCurvesOutput {
    SmCurve* filletCurve = nullptr;
    SmCurve* trimmedCurve1 = nullptr;
    SmCurve* trimmedCurve2 = nullptr;
};

// Native SMLib curve & edge operators (Phase A)

bool ExtractEdgeCurveOp(
    SmBrep* brep,
    uint32_t edgeId,
    SmCurve*& outCurve,
    MappedError& outError
);

bool TrimCurveOp(
    const SmCurve* curve,
    double tStart,
    double tEnd,
    bool normalized,
    SmCurve*& outCurve,
    MappedError& outError
);

bool SplitCurveOp(
    const SmCurve* curve,
    double tSplit,
    bool normalized,
    SmCurve*& outFirst,
    SmCurve*& outSecond,
    MappedError& outError
);

bool BlendCurvesOp(
    const Vec3& p1,
    const Vec3& t1,
    const Vec3& p2,
    const Vec3& t2,
    double tension1,
    double tension2,
    SmCurve*& outCurve,
    MappedError& outError
);

bool FilletCurvesOp(
    const SmCurve* curve1,
    const SmCurve* curve2,
    double radius,
    bool trim,
    bool join,
    FilletCurvesOutput& outResult,
    MappedError& outError
);

bool ProjectCurveToPlaneOp(
    const SmCurve* curve,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    const Vec3* direction,
    SmCurve*& outCurve,
    MappedError& outError
);

bool GetCurveControlPointsOp(
    const SmCurve* curve,
    CurveControlPointsData& outData,
    MappedError& outError
);

bool EditCurveControlPointsOp(
    const SmCurve* curve,
    const std::vector<Vec3>& newPoints,
    SmCurve*& outCurve,
    MappedError& outError
);


struct ContourCornerInfoData {
    Vec3 origin = {0.0, 0.0, 0.0};
    Vec3 bisector = {1.0, 0.0, 0.0};
    Vec3 axis = {0.0, 0.0, 1.0};
    double angleRad = 0.0;
    double maxRadius = 0.0;
};

struct ContourVertexRadius {
    uint32_t vertexIndex = 0;
    double radius = 0.0;
};

bool CreateCircle3PtCurve(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateCircle2PtCurve(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& normal,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateArcCenterStartEndCurve(
    const Vec3& center,
    const Vec3& start,
    const Vec3& end,
    const Vec3* normalHint,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateEllipseFromPointsCurve(
    const Vec3& center,
    const Vec3& majorPoint,
    const Vec3& minorPoint,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateRectangle3PtCurve(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateRectangleFromCornersCurve(
    const Vec3& corner1,
    const Vec3& corner2,
    const Vec3& planeNormal,
    const Vec3* upHint,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreatePolygonFromCenterPointCurve(
    const Vec3& center,
    const Vec3& vertexPoint,
    const Vec3& normal,
    uint32_t sides,
    bool inscribed,
    SmCurve*& outCurve,
    MappedError& outError
);

bool CreateSpiralFromPointsCurve(
    const Vec3& axisStart,
    const Vec3& axisEnd,
    const Vec3& startPoint,
    double turns,
    double taperAngleRad,
    SmCurve*& outCurve,
    MappedError& outError
);

bool GetContourCornerInfoOp(
    const SmCurve* curve,
    std::vector<ContourCornerInfoData>& outCorners,
    MappedError& outError
);

bool FilletContourVerticesOp(
    const SmCurve* curve,
    const std::vector<ContourVertexRadius>& vertexRadii,
    SmCurve*& outCurve,
    MappedError& outError
);

bool OffsetContourSegmentOp(
    const SmCurve* curve,
    uint32_t segmentIndex,
    double distance,
    SmCurve*& outCurve,
    MappedError& outError
);

bool TransformCurveControlPointsOp(
    const SmCurve* curve,
    const std::vector<uint32_t>& indices,
    const std::array<double, 16>& mat4,
    SmCurve*& outCurve,
    MappedError& outError
);

}  // namespace crane::smlib
