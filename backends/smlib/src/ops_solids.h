#pragma once

#include "common.h"
#include "error_mapper.h"
#include "topology_id.h"

#include <cstdint>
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
    MappedError& outError,
    uint32_t faceId = 0
);

bool RevolveOp(
    const SmCurve* profileCurve,
    const SmBrep* profileBrep,
    const Vec3& axisOrigin,
    const Vec3& axisDir,
    double angleRad,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError,
    uint32_t faceId = 0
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
    MappedError& outError,
    bool removeCutPortions = true
);

bool CutBrepByBrepOp(
    const SmBrep* target,
    const SmBrep* cutter,
    SolidOpResult& outResult,
    MappedError& outError
);

bool ImprintBrepOp(
    const SmBrep* target,
    const SmBrep* tool,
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

// Phase 3 (T3.1 / T3.2 / T3.3) advanced solid & region operators

bool FilletEdgesOp(
    const SmBrep* source,
    const std::vector<uint32_t>& edgeIds,
    double radius,
    uint32_t crossSectionType,
    uint32_t continuity,
    double thumbweight,
    SolidOpResult& outResult,
    MappedError& outError
);

bool ChamferEdgesOp(
    const SmBrep* source,
    const std::vector<uint32_t>& edgeIds,
    double distance,
    SolidOpResult& outResult,
    MappedError& outError
);

bool LoftCurvesOp(
    const std::vector<std::vector<const SmCurve*>>& profiles,
    uint32_t degree,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool PipeSweepOp(
    const SmCurve* pathCurve,
    double radius,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool CurveSweepOp(
    const std::vector<const SmCurve*>& profileCurves,
    const SmCurve* pathCurve,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool ShellSolidOp(
    const SmBrep* source,
    const std::vector<uint32_t>& openFaceIds,
    double thickness,
    SolidOpResult& outResult,
    MappedError& outError
);

bool OffsetBrepOp(
    const SmBrep* source,
    double distance,
    SolidOpResult& outResult,
    MappedError& outError
);

bool CreatePlanarRegionOp(
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    const std::vector<const SmCurve*>& outerLoopCurves,
    const std::vector<std::vector<const SmCurve*>>& innerHoleLoops,
    SolidOpResult& outResult,
    MappedError& outError
);

bool RemoveFilletOp(
    const SmBrep* source,
    const std::vector<uint32_t>& faceIds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool DraftExtrudeOp(
    const std::vector<const SmCurve*>& profileCurves,
    double height,
    double draftAngleDeg,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
);

bool PushPullPlanarFaceOp(
    const SmBrep* source,
    uint32_t faceId,
    double distance,
    SolidOpResult& outResult,
    MappedError& outError
);


bool ExtendShellOp(
    const SmBrep* source,
    double distance,
    uint32_t continuity,
    SolidOpResult& outResult,
    MappedError& outError
);

bool DraftFacesOp(
    const SmBrep* source,
    const std::vector<uint32_t>& faceIds,
    const Vec3& neutralOrigin,
    const Vec3& pullDirection,
    double angleRad,
    SolidOpResult& outResult,
    MappedError& outError
);


bool CutBrepByCurveOp(
    const SmBrep* target,
    const SmCurve* curve,
    const Vec3* extrudeDirHint,
    bool keepBoth,
    std::vector<SolidOpResult>& outResults,
    MappedError& outError
);

bool ImprintBrepByPlaneOp(
    const SmBrep* target,
    const std::vector<uint32_t>& faceIds,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError
);

bool ImprintBrepByCurveOp(
    const SmBrep* target,
    const std::vector<uint32_t>& faceIds,
    const SmCurve* curve,
    const Vec3* direction,
    SolidOpResult& outResult,
    MappedError& outError
);

bool CreateSlotOnFaceOp(
    const SmBrep* target,
    uint32_t faceId,
    const Vec3& p1,
    const Vec3& p2,
    double width,
    double depth,
    double floorRadius,
    double tailAngleRad,
    SolidOpResult& outResult,
    MappedError& outError
);

bool SymmetryMirrorSolidOp(
    const SmBrep* source,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    double offset,
    bool clipHalfSpace,
    bool unionResult,
    std::vector<SolidOpResult>& outResults,
    MappedError& outError
);

}  // namespace crane::smlib
