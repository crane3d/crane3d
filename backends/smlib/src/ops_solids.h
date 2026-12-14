#pragma once

#include "common.h"
#include "error_mapper.h"
#include "topology_id.h"

#include <vector>

class SmBrep;
class SmCurve;

namespace crane::smlib {

enum class BooleanOpKind {
    Union,
    Subtract,
    Intersect,
};

struct SolidOpResult {
    SmBrep* brep = nullptr;
    TopologyChangeRecord changes;
};

bool ExtrudeOp(
    const SmCurve* profileCurve,
    const SmBrep* profileBrep,
    const Vec3& direction,
    double distance,
    double distanceBack,
    double draftAngleRad,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool RevolveOp(
    const SmCurve* profileCurve,
    const Vec3& axisOrigin,
    const Vec3& axisDir,
    double angleRad,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool BooleanOp(
    BooleanOpKind kind,
    const SmBrep* target,
    const std::vector<const SmBrep*>& tools,
    SolidOpResult& outResult,
    MappedError& outError
);

bool CutBrepByPlaneOp(
    const SmBrep* target,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError
);

bool CutBrepByBrepOp(
    const SmBrep* target,
    const SmBrep* cutter,
    SolidOpResult& outResult,
    MappedError& outError
);

bool MirrorBrepOp(
    const SmBrep* source,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError
);

}  // namespace crane::smlib
