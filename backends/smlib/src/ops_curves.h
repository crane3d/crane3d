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

}  // namespace crane::smlib
