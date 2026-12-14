#include "ops_solids.h"

#include "ops_curves.h"
#include "ownership_guard.h"

#include <SmApiBrep.h>
#include <SmApiGeneral.h>
#include <SmAxis2Placement.h>
#include <SmBrep.h>
#include <SmBSplineCurve.h>
#include <SmCurve.h>
#include <SmEdge.h>
#include <SmFace.h>
#include <SmTArray.h>

#include <cmath>
#include <vector>

namespace crane::smlib {

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kEps = 1.0e-12;

bool IsFiniteVec3(const Vec3& v) {
    return std::isfinite(v[0]) && std::isfinite(v[1]) && std::isfinite(v[2]);
}

bool Normalize(const Vec3& v, Vec3& out) {
    double len = std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    if (!std::isfinite(len) || len < kEps) return false;
    out = {v[0] / len, v[1] / len, v[2] / len};
    return true;
}

Vec3 Cross(const Vec3& a, const Vec3& b) {
    return {
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    };
}

void RecordAllCreatedTopology(const SmBrep* brep, TopologyChangeRecord& outRecord) {
    if (brep == nullptr) return;
    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    outRecord.createdFaces.reserve(faces.GetSize());
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        uint32_t id = GetTopologyId(faces[i]);
        if (id != 0) outRecord.createdFaces.push_back(id);
    }

    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    outRecord.createdEdges.reserve(edges.GetSize());
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        uint32_t id = GetTopologyId(edges[i]);
        if (id != 0) outRecord.createdEdges.push_back(id);
    }
}

}  // namespace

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
) {
    outResult = SolidOpResult{};
    if (profileCurve == nullptr && profileBrep == nullptr) {
        outError = {"INVALID_HANDLE", "extrude: profile handle is invalid", 0};
        return false;
    }
    if (!IsFiniteVec3(direction) || !std::isfinite(distance) || !std::isfinite(distanceBack) || !std::isfinite(draftAngleRad)) {
        outError = {"INVALID_INPUT", "extrude: parameters must be finite", 0};
        return false;
    }

    Vec3 dirUnit;
    if (!Normalize(direction, dirUnit)) {
        outError = {"INVALID_INPUT", "extrude: direction must be non-zero", 0};
        return false;
    }

    double totalDist = distance + distanceBack;
    if (std::abs(totalDist) < 1.0e-9) {
        outError = {"DEGENERATE_GEOMETRY", "extrude: total extrusion distance is zero", 0};
        return false;
    }

    // If totalDist is negative, flip direction so sweep distance is positive
    if (totalDist < 0.0) {
        dirUnit = {-dirUnit[0], -dirUnit[1], -dirUnit[2]};
        totalDist = -totalDist;
        distanceBack = -distanceBack;
    }

    SmApiGetOrCreateContext();
    std::vector<ScopedCurve> ownedCurves;
    SmTArray<SmCurve*> smCurves;

    if (profileCurve != nullptr) {
        SmBSplineCurve* bs = nullptr;
        if (!CloneCurveAsBSpline(profileCurve, bs, outError)) {
            return false;
        }
        ownedCurves.emplace_back(bs);
        smCurves.Add(bs);
    } else if (profileBrep != nullptr) {
        SmTArray<SmEdge*> edges;
        profileBrep->GetEdges(edges);
        if (edges.GetSize() == 0) {
            outError = {"DEGENERATE_GEOMETRY", "extrude: profile brep has no edges", 0};
            return false;
        }
        for (ULONG i = 0; i < edges.GetSize(); ++i) {
            SmCurve* c = edges[i]->GetCurve();
            if (c == nullptr) continue;
            SmBSplineCurve* bs = nullptr;
            if (!CloneCurveAsBSpline(c, bs, outError)) {
                return false;
            }
            ownedCurves.emplace_back(bs);
            smCurves.Add(bs);
        }
    }

    // Apply distanceBack offset to the cloned profile curves if non-zero
    if (std::abs(distanceBack) > 1.0e-9) {
        double mat[16] = {
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            -dirUnit[0] * distanceBack, -dirUnit[1] * distanceBack, -dirUnit[2] * distanceBack, 1,
        };
        SmAxis2Placement shift;
        shift.SetFrom4x4(mat);
        for (auto& c : ownedCurves) {
            c->Transform(shift);
        }
    }

    SmBrep* raw = nullptr;
    SmApiStatus status = SM_ERR;
    if (std::abs(draftAngleRad) > 1.0e-7) {
        double angleDeg = draftAngleRad * (180.0 / kPi);
        status = SmApiCreateDraftSweep(smCurves, totalDist, angleDeg, FALSE, capEnds ? 3 : 0, raw);
    } else {
        status = SmApiCreateLinearSweep(
            smCurves,
            SmVector3d(dirUnit[0], dirUnit[1], dirUnit[2]),
            totalDist,
            capEnds ? TRUE : FALSE,
            raw
        );
    }

    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "extrude");
        return false;
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool RevolveOp(
    const SmCurve* profileCurve,
    const Vec3& axisOrigin,
    const Vec3& axisDir,
    double angleRad,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (profileCurve == nullptr) {
        outError = {"INVALID_HANDLE", "revolve: profile handle is invalid", 0};
        return false;
    }
    if (!IsFiniteVec3(axisOrigin) || !IsFiniteVec3(axisDir) || !std::isfinite(angleRad)) {
        outError = {"INVALID_INPUT", "revolve: parameters must be finite", 0};
        return false;
    }

    Vec3 axisUnit;
    if (!Normalize(axisDir, axisUnit)) {
        outError = {"INVALID_INPUT", "revolve: axisDir must be non-zero", 0};
        return false;
    }
    double angleDeg = angleRad * (180.0 / kPi);
    if (std::abs(angleDeg) < 1.0e-7) {
        outError = {"DEGENERATE_GEOMETRY", "revolve: angleRad must be non-zero", 0};
        return false;
    }

    SmApiGetOrCreateContext();
    SmBSplineCurve* bs = nullptr;
    if (!CloneCurveAsBSpline(profileCurve, bs, outError)) {
        return false;
    }
    ScopedCurve curveGuard(bs);

    SmTArray<SmCurve*> smCurves;
    smCurves.Add(bs);

    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiCreateRotationalSweep(
        smCurves,
        SmPoint3d(axisOrigin[0], axisOrigin[1], axisOrigin[2]),
        SmVector3d(axisUnit[0], axisUnit[1], axisUnit[2]),
        angleDeg,
        capEnds ? TRUE : FALSE,
        raw
    );
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "revolve");
        return false;
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool BooleanOp(
    BooleanOpKind kind,
    const SmBrep* target,
    const std::vector<const SmBrep*>& tools,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    const char* opName = (kind == BooleanOpKind::Union)
        ? "booleanUnion"
        : (kind == BooleanOpKind::Subtract ? "booleanSubtract" : "booleanIntersect");

    if (target == nullptr) {
        outError = {"INVALID_HANDLE", std::string(opName) + ": target handle is invalid", 0};
        return false;
    }
    if (tools.empty()) {
        outError = {"INVALID_INPUT", std::string(opName) + ": at least one tool handle required", 0};
        return false;
    }

    // Copy-on-Write: clone target with 1:1 topology ID propagation so original handle is never mutated.
    SmBrep* workTargetRaw = nullptr;
    SmApiStatus copyStatus = CopyBrepWithTopologyIds(target, workTargetRaw);
    ScopedBrep targetGuard(workTargetRaw);
    if (copyStatus != SM_SUCCESS || !targetGuard) {
        outError = MapSmStatus(copyStatus, opName);
        return false;
    }

    auto session = BeginTopologyTracking(targetGuard.get());

    for (const SmBrep* tool : tools) {
        if (tool == nullptr) {
            outError = {"INVALID_HANDLE", std::string(opName) + ": tool handle is invalid", 0};
            return false;
        }

        SmBrep* workToolRaw = nullptr;
        SmApiStatus toolCopyStatus = CopyBrepWithTopologyIds(tool, workToolRaw);
        ScopedBrep toolGuard(workToolRaw);
        if (toolCopyStatus != SM_SUCCESS || !toolGuard) {
            outError = MapSmStatus(toolCopyStatus, opName);
            return false;
        }

        SmBrep* rawResult = nullptr;
        SmApiStatus status = SM_ERR;
        switch (kind) {
            case BooleanOpKind::Union:
                status = SmApiBooleanUnion(targetGuard.get(), toolGuard.get(), rawResult);
                break;
            case BooleanOpKind::Subtract:
                status = SmApiBooleanDifference(targetGuard.get(), toolGuard.get(), rawResult);
                break;
            case BooleanOpKind::Intersect:
                status = SmApiBooleanIntersection(targetGuard.get(), toolGuard.get(), rawResult);
                break;
        }

        if (status != SM_SUCCESS || rawResult == nullptr) {
            // Per SmApiBrep.h: on failure both targetGuard and toolGuard remain allocated;
            // RAII guards will free both without leaking or double-freeing.
            outError = MapSmStatus(status, opName);
            return false;
        }

        // Per SmApiBrep.h: pBrep2 (toolGuard) is DELETED by SMLib on success -> release without deleting!
        toolGuard.release();

        // rawResult normally aliases targetGuard.get(); handle re-assignment safely if different.
        if (rawResult != targetGuard.get()) {
            targetGuard.reset(rawResult);
        }
    }

    FinalizeTopologyTracking(std::move(session), targetGuard.get(), outResult.changes);
    outResult.brep = targetGuard.release();
    return true;
}

bool CutBrepByPlaneOp(
    const SmBrep* target,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (target == nullptr) {
        outError = {"INVALID_HANDLE", "cutBrep: target handle is invalid", 0};
        return false;
    }
    if (!IsFiniteVec3(planeOrigin) || !IsFiniteVec3(planeNormal)) {
        outError = {"INVALID_INPUT", "cutBrep: plane parameters must be finite", 0};
        return false;
    }
    Vec3 nUnit;
    if (!Normalize(planeNormal, nUnit)) {
        outError = {"INVALID_INPUT", "cutBrep: planeNormal must be non-zero", 0};
        return false;
    }

    SmBrep* workRaw = nullptr;
    SmApiStatus copyStatus = CopyBrepWithTopologyIds(target, workRaw);
    ScopedBrep guard(workRaw);
    if (copyStatus != SM_SUCCESS || !guard) {
        outError = MapSmStatus(copyStatus, "cutBrep");
        return false;
    }

    auto session = BeginTopologyTracking(guard.get());
    SmApiStatus status = SmApiCut(
        guard.get(),
        SmVector3d(planeOrigin[0], planeOrigin[1], planeOrigin[2]),
        SmVector3d(nUnit[0], nUnit[1], nUnit[2])
    );
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "cutBrep");
        return false;
    }

    FinalizeTopologyTracking(std::move(session), guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool CutBrepByBrepOp(
    const SmBrep* target,
    const SmBrep* cutter,
    SolidOpResult& outResult,
    MappedError& outError
) {
    if (cutter == nullptr) {
        outError = {"INVALID_HANDLE", "cutBrep: cutter handle is invalid", 0};
        return false;
    }
    return BooleanOp(BooleanOpKind::Subtract, target, {cutter}, outResult, outError);
}

bool MirrorBrepOp(
    const SmBrep* source,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "mirrorHandle: source handle is invalid", 0};
        return false;
    }
    if (!IsFiniteVec3(planeOrigin) || !IsFiniteVec3(planeNormal)) {
        outError = {"INVALID_INPUT", "mirrorHandle: plane parameters must be finite", 0};
        return false;
    }
    Vec3 zAxis;
    if (!Normalize(planeNormal, zAxis)) {
        outError = {"INVALID_INPUT", "mirrorHandle: planeNormal must be non-zero", 0};
        return false;
    }
    Vec3 ref = (std::abs(zAxis[2]) < 0.9) ? Vec3{0.0, 0.0, 1.0} : Vec3{1.0, 0.0, 0.0};
    Vec3 xAxis{1.0, 0.0, 0.0};
    Normalize(Cross(ref, zAxis), xAxis);
    Vec3 yAxis{0.0, 1.0, 0.0};
    Normalize(Cross(zAxis, xAxis), yAxis);

    SmBrep* workRaw = nullptr;
    SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, workRaw);
    ScopedBrep guard(workRaw);
    if (copyStatus != SM_SUCCESS || !guard) {
        outError = MapSmStatus(copyStatus, "mirrorHandle");
        return false;
    }

    SmAxis2Placement mirrorPlane(
        SmPoint3d(planeOrigin[0], planeOrigin[1], planeOrigin[2]),
        SmVector3d(xAxis[0], xAxis[1], xAxis[2]),
        SmVector3d(yAxis[0], yAxis[1], yAxis[2])
    );

    SmStatus status = guard->Mirror(mirrorPlane);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "mirrorHandle");
        return false;
    }

    outResult.brep = guard.release();
    return true;
}

}  // namespace crane::smlib
