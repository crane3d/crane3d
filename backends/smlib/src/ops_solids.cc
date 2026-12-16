#include "ops_solids.h"

#include "ops_curves.h"
#include "ownership_guard.h"
#include "ops_queries.h"
#include "ops_primitives.h"

#include <SmApiFillets.h>
#include <SmApiHeal.h>
#include <SmApiPrimitives.h>
#include <SmApiTrimmedSurfaces.h>
#include <SmEdgeuse.h>
#include <SmLoop.h>
#include <SmPlane.h>
#include <SmPrimitiveCreation.h>
#include <SmSurface.h>
#include <algorithm>
#include <unordered_map>
#include <unordered_set>

#include <SmApiBrep.h>
#include <SmApiGeneral.h>
#include <SmAxis2Placement.h>
#include <SmApiQueries.h>
#include <SmBrep.h>
#include <SmBrepCutting.h>
#include <SmBSplineSurface.h>
#include <SmCutter.h>
#include <SmSurface.h>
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

namespace { SmFace* FindFaceByTopologyId(const SmBrep* brep, uint32_t faceId); }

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
    uint32_t faceId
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
        if (faceId != 0) {
            SmFace* targetFace = FindFaceByTopologyId(profileBrep, faceId);
            if (targetFace == nullptr) {
                outError = {"INVALID_HANDLE", "extrude: faceId not found", 0, {faceId}};
                return false;
            }
            targetFace->GetEdges(edges);
        } else {
            profileBrep->GetEdges(edges);
        }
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
    const SmBrep* profileBrep,
    const Vec3& axisOrigin,
    const Vec3& axisDir,
    double angleRad,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError,
    uint32_t faceId
) {
    outResult = SolidOpResult{};
    if (profileCurve == nullptr && profileBrep == nullptr) {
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
        if (faceId != 0) {
            SmFace* targetFace = FindFaceByTopologyId(profileBrep, faceId);
            if (targetFace == nullptr) {
                outError = {"INVALID_HANDLE", "revolve: faceId not found", 0, {faceId}};
                return false;
            }
            targetFace->GetEdges(edges);
        } else {
            profileBrep->GetEdges(edges);
        }
        if (edges.GetSize() == 0) {
            outError = {"DEGENERATE_GEOMETRY", "revolve: profile brep has no edges", 0};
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

    SmTArray<SmFace*> initialTargetFaces;
    targetGuard->GetFaces(initialTargetFaces);
    const bool targetHadFaces = (initialTargetFaces.GetSize() > 0);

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

    if (kind == BooleanOpKind::Union && targetHadFaces) {
        SmTArray<SmFace*> finalFaces;
        targetGuard->GetFaces(finalFaces);
        if (finalFaces.GetSize() == 0) {
            outError = {"BOOLEAN_FAILED", std::string(opName) + ": union produced empty B-Rep", 0};
            return false;
        }
    }

    FinalizeTopologyTracking(std::move(session), targetGuard.get(), outResult.changes);
    outResult.brep = targetGuard.release();
    return true;
}


namespace {
void CapOpenPlanarCutIfNeeded(
    SmBrep* brep,
    bool wasManifoldSolid,
    const Vec3& planeOrigin,
    const Vec3& planeNormalUnit
) {
    if (brep == nullptr || !wasManifoldSolid) return;
    SmBoolean isManifoldNow = FALSE;
    if (SmApiBrepIsManifoldSolid(brep, isManifoldNow) == SM_SUCCESS && isManifoldNow == TRUE) {
        return;
    }
    const double planeTol = std::max(brep->GetTolerance() * 20.0, 1.0e-3);
    auto pointOnCutPlane = [&](const SmPoint3d& pt) -> bool {
        const double d =
            (pt.x - planeOrigin[0]) * planeNormalUnit[0] +
            (pt.y - planeOrigin[1]) * planeNormalUnit[1] +
            (pt.z - planeOrigin[2]) * planeNormalUnit[2];
        return std::fabs(d) <= planeTol;
    };

    SmTArray<SmEdge*> allEdges;
    brep->GetEdges(allEdges);
    SmTArray<SmCurve*> openCurves;
    std::vector<SmCurve*> allocated;
    for (ULONG i = 0; i < allEdges.GetSize(); ++i) {
        SmEdge* e = allEdges[i];
        if (e == nullptr) continue;
        SmTArray<SmFace*> adjFaces;
        e->GetFaces(adjFaces);
        if (adjFaces.GetSize() != 1) continue;
        SmCurve* rawC = e->GetCurve();
        if (rawC == nullptr) continue;

        double tMin = 0.0, tMax = 0.0;
        bool hasRange = (SmApiEdgeParameterRange(e, tMin, tMax) == SM_SUCCESS && tMax > tMin + 1.0e-12);
        if (!hasRange) {
            SmExtent1d nat = rawC->GetNaturalInterval();
            tMin = nat.GetMin();
            tMax = nat.GetMax();
        }
        // Filter out non-cut edges (e.g., seam edges on spheres/cylinders that have 1 adjacent face)
        SmPoint3d p0, pMid, p1;
        bool onPlane = true;
        if (rawC->Evaluate(tMin, 0, 0, &p0, 1) == SM_SUCCESS &&
            rawC->Evaluate(0.5 * (tMin + tMax), 0, 0, &pMid, 1) == SM_SUCCESS &&
            rawC->Evaluate(tMax, 0, 0, &p1, 1) == SM_SUCCESS) {
            onPlane = pointOnCutPlane(p0) && pointOnCutPlane(pMid) && pointOnCutPlane(p1);
        }
        if (!onPlane) continue;

        SmBSplineCurve* bs = nullptr;
        MappedError tmpErr;
        if (CloneCurveAsBSpline(rawC, bs, tmpErr) && bs != nullptr) {
            if (hasRange) {
                SmExtent1d nat = bs->GetNaturalInterval();
                if (tMin > nat.GetMin() + 1.0e-9 || tMax < nat.GetMax() - 1.0e-9) {
                    SmExtent1d trimIvl(std::max(tMin, nat.GetMin()), std::min(tMax, nat.GetMax()));
                    bs->Trim(trimIvl);
                }
            }
            allocated.push_back(bs);
            openCurves.Add(bs);
        }
    }
    if (openCurves.GetSize() == 0) {
        return;
    }
    SmBrep* capBrep = nullptr;
    SmApiStatus capSt = SmApiCreatePlanarFaces(openCurves, capBrep);
    if (capSt == SM_SUCCESS && capBrep != nullptr) {
        ScopedBrep capGuard(capBrep);
        // Note: SmApiCreatePlanarFaces consumes openCurves on success.
        brep->MergeBrep(*capGuard.get());
        SmApiStitch(brep);
    } else {
        for (SmCurve* c : allocated) delete c;
    }
}
}  // namespace

bool CutBrepByPlaneOp(
    const SmBrep* target,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError,
    bool removeCutPortions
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
    SmBoolean wasManifold = FALSE;
    SmApiBrepIsManifoldSolid(guard.get(), wasManifold);

    SmBrepCutting cutting(guard.get());
    SmPlaneCutter planeCutter(
        SmPoint3d(planeOrigin[0], planeOrigin[1], planeOrigin[2]),
        SmVector3d(nUnit[0], nUnit[1], nUnit[2])
    );
    double cutTol = guard->GetTolerance();
    SmStatus status = cutting.DoCut(&planeCutter, cutTol, removeCutPortions ? TRUE : FALSE);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "cutBrep");
        return false;
    }
    if (removeCutPortions) {
        CapOpenPlanarCutIfNeeded(guard.get(), wasManifold == TRUE, planeOrigin, nUnit);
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

bool ImprintBrepOp(
    const SmBrep* target,
    const SmBrep* tool,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (target == nullptr || tool == nullptr) {
        outError = {"INVALID_HANDLE", "imprintBrep: target or tool handle is invalid", 0};
        return false;
    }

    SmBrep* workA = nullptr;
    SmApiStatus statusA = CopyBrepWithTopologyIds(target, workA);
    ScopedBrep guardA(workA);
    if (statusA != SM_SUCCESS || !guardA) {
        outError = MapSmStatus(statusA, "imprintBrep");
        return false;
    }

    SmBrep* workB = nullptr;
    SmApiStatus statusB = CopyBrepWithTopologyIds(tool, workB);
    ScopedBrep guardB(workB);
    if (statusB != SM_SUCCESS || !guardB) {
        outError = MapSmStatus(statusB, "imprintBrep");
        return false;
    }

    auto session = BeginTopologyTracking(guardA.get());
    SmBrep* rawResult = nullptr;
    SmApiStatus status = SmApiBooleanWithOptions(
        guardA.get(),
        guardB.get(),
        SM_BO_IMPRINT,
        FALSE, // bCookieCutter
        TRUE,  // bImprinting
        FALSE, // bBooleanPostProcess
        FALSE, // bImprintAndClassifyFaces
        TRUE,  // bKeepOtherBrep (guardB still owns workB)
        rawResult
    );
    if (status != SM_SUCCESS || rawResult == nullptr) {
        outError = MapSmStatus(status, "imprintBrep");
        return false;
    }

    // rawResult aliases guardA.get() on success
    FinalizeTopologyTracking(std::move(session), rawResult, outResult.changes);
    if (rawResult == guardA.get()) {
        outResult.brep = guardA.release();
    } else {
        outResult.brep = rawResult;
    }
    return true;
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


namespace {

SmEdge* FindEdgeByTopologyId(const SmBrep* brep, uint32_t edgeId) {
    if (brep == nullptr || edgeId == 0) return nullptr;
    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        if (GetTopologyId(edges[i]) == edgeId) {
            return edges[i];
        }
    }
    return nullptr;
}

SmFace* FindFaceByTopologyId(const SmBrep* brep, uint32_t faceId) {
    if (brep == nullptr || faceId == 0) return nullptr;
    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        if (GetTopologyId(faces[i]) == faceId) {
            return faces[i];
        }
    }
    return nullptr;
}

void BuildOrthonormalFrame(const Vec3& normal, Vec3& outX, Vec3& outY, Vec3& outZ) {
    Normalize(normal, outZ);
    Vec3 ref = (std::abs(outZ[2]) < 0.9) ? Vec3{0.0, 0.0, 1.0} : Vec3{1.0, 0.0, 0.0};
    Normalize(Cross(ref, outZ), outX);
    Normalize(Cross(outZ, outX), outY);
}

bool RunFilletOrChamferImpl(
    const SmBrep* source,
    const std::vector<uint32_t>& edgeIds,
    double radius,
    uint32_t crossSectionType,
    uint32_t continuity,
    double thumbweight,
    bool isChamfer,
    SolidOpResult& outResult,
    MappedError& outError
) {
    const char* opName = isChamfer ? "chamferEdges" : "filletEdges";
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", std::string(opName) + ": source handle is invalid", 0, edgeIds};
        return false;
    }
    if (!std::isfinite(radius) || radius <= 0.0) {
        outError = {"INVALID_INPUT", std::string(opName) + ": radius/distance must be > 0", 0, edgeIds};
        return false;
    }

    auto attempt = [&](bool healFirst, SolidOpResult& res, MappedError& err) -> bool {
        SmBrep* copyRaw = nullptr;
        SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
        ScopedBrep guard(copyRaw);
        if (copyStatus != SM_SUCCESS || !guard) {
            err = MapSmStatus(copyStatus, opName, "FILLET_FAILED");
            err.failingTopologyIds = edgeIds;
            return false;
        }
        if (healFirst) {
            SmApiHealBrep(guard.get());
        }

        auto session = BeginTopologyTracking(guard.get());
        SmApiStatus status = SM_SUCCESS;

        if (edgeIds.empty()) {
            if (isChamfer) {
                status = SmApiChamferFillet(guard.get(), radius);
            } else {
                status = SmApiCircularFillet(guard.get(), radius);
            }
        } else {
            SmTArray<SmEdge*> targetEdges;
            std::vector<uint32_t> missingIds;
            for (uint32_t eid : edgeIds) {
                SmEdge* e = FindEdgeByTopologyId(guard.get(), eid);
                if (e == nullptr) {
                    missingIds.push_back(eid);
                } else {
                    targetEdges.Add(e);
                }
            }
            if (!missingIds.empty() || targetEdges.GetSize() == 0) {
                err = {
                    "FILLET_FAILED",
                    std::string(opName) + ": one or more requested edgeIds not found",
                    0,
                    missingIds.empty() ? edgeIds : missingIds,
                };
                return false;
            }
            ULONG xsect = isChamfer ? 0UL : static_cast<ULONG>(crossSectionType);
            ULONG cont = continuity < 1 ? 1UL : (continuity > 3 ? 3UL : static_cast<ULONG>(continuity));
            double tw = (std::isfinite(thumbweight) && thumbweight > 0.0) ? thumbweight : 1.0;
            status = SmApiFilletEdges(guard.get(), targetEdges, radius, xsect, cont, tw);
        }

        if (status != SM_SUCCESS) {
            err = MapSmStatus(status, opName, "FILLET_FAILED");
            err.code = "FILLET_FAILED";
            err.failingTopologyIds = edgeIds;
            return false;
        }

        FinalizeTopologyTracking(std::move(session), guard.get(), res.changes);
        res.brep = guard.release();
        return true;
    };

    if (attempt(false, outResult, outError)) {
        return true;
    }
    // Retry once with SmApiHealBrep pre-conditioning if geometry failed (not missing edgeIds)
    if (outError.smStatus != 0) {
        MappedError retryErr;
        if (attempt(true, outResult, retryErr)) {
            return true;
        }
        outError = retryErr;
    }
    return false;
}

}  // namespace

bool FilletEdgesOp(
    const SmBrep* source,
    const std::vector<uint32_t>& edgeIds,
    double radius,
    uint32_t crossSectionType,
    uint32_t continuity,
    double thumbweight,
    SolidOpResult& outResult,
    MappedError& outError
) {
    return RunFilletOrChamferImpl(
        source, edgeIds, radius, crossSectionType, continuity, thumbweight, false, outResult, outError
    );
}

bool ChamferEdgesOp(
    const SmBrep* source,
    const std::vector<uint32_t>& edgeIds,
    double distance,
    SolidOpResult& outResult,
    MappedError& outError
) {
    return RunFilletOrChamferImpl(
        source, edgeIds, distance, 0, 1, 1.0, true, outResult, outError
    );
}

bool LoftCurvesOp(
    const std::vector<std::vector<const SmCurve*>>& profiles,
    uint32_t degree,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (profiles.size() < 2) {
        outError = {"INVALID_INPUT", "loftCurves: at least 2 profiles are required", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmTArray<ULONG> curvesPerProfile;
    SmTArray<const SmCurve*> allCurves;
    std::vector<ScopedCurve> ownedCurves;

    for (const auto& prof : profiles) {
        if (prof.empty()) {
            outError = {"INVALID_INPUT", "loftCurves: profile cannot be empty", 0};
            return false;
        }
        curvesPerProfile.Add(static_cast<ULONG>(prof.size()));
        for (const SmCurve* c : prof) {
            if (c == nullptr) {
                outError = {"INVALID_HANDLE", "loftCurves: invalid curve handle in profile", 0};
                return false;
            }
            SmBSplineCurve* bs = nullptr;
            if (!CloneCurveAsBSpline(c, bs, outError)) {
                return false;
            }
            ownedCurves.emplace_back(bs);
            allCurves.Add(bs);
        }
    }

    ULONG maxDeg = static_cast<ULONG>(profiles.size() - 1);
    ULONG deg = static_cast<ULONG>(degree == 0 ? 1 : degree);
    if (deg > maxDeg) deg = maxDeg;
    if (deg > 3) deg = 3;

    SmBrep* rawResult = nullptr;
    SmApiStatus status = SmApiCreateSkinPrimitive(
        curvesPerProfile,
        allCurves,
        deg,
        capEnds ? TRUE : FALSE,
        rawResult,
        nullptr,
        nullptr,
        nullptr
    );
    ScopedBrep guard(rawResult);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "loftCurves");
        return false;
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool PipeSweepOp(
    const SmCurve* pathCurve,
    double radius,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (pathCurve == nullptr) {
        outError = {"INVALID_HANDLE", "pipeSweep: pathCurve handle is invalid", 0};
        return false;
    }
    if (!std::isfinite(radius) || radius <= 0.0) {
        outError = {"INVALID_INPUT", "pipeSweep: radius must be > 0", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmBSplineCurve* bsPath = nullptr;
    if (!CloneCurveAsBSpline(pathCurve, bsPath, outError)) {
        return false;
    }
    ScopedCurve pathGuard(bsPath);

    SmBrep* rawResult = nullptr;
    SmApiStatus status = SmApiCreatePipeSweep(radius, bsPath, capEnds ? TRUE : FALSE, rawResult);
    ScopedBrep guard(rawResult);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "pipeSweep");
        return false;
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool CurveSweepOp(
    const std::vector<const SmCurve*>& profileCurves,
    const SmCurve* pathCurve,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (profileCurves.empty() || pathCurve == nullptr) {
        outError = {"INVALID_INPUT", "curveSweep: profileCurves and pathCurve are required", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    std::vector<ScopedCurve> ownedProfiles;
    SmTArray<SmCurve*> smProfiles;
    for (const SmCurve* c : profileCurves) {
        if (c == nullptr) {
            outError = {"INVALID_HANDLE", "curveSweep: invalid profile curve handle", 0};
            return false;
        }
        SmBSplineCurve* bs = nullptr;
        if (!CloneCurveAsBSpline(c, bs, outError)) {
            return false;
        }
        ownedProfiles.emplace_back(bs);
        smProfiles.Add(bs);
    }

    SmBSplineCurve* bsPath = nullptr;
    if (!CloneCurveAsBSpline(pathCurve, bsPath, outError)) {
        return false;
    }
    ScopedCurve pathGuard(bsPath);

    SmSweepOptions options;
    options.bCapEndsArg = capEnds ? TRUE : FALSE;
    SmBrep* rawResult = nullptr;
    SmApiStatus status = SmApiCreateCurveSweep(
        smProfiles, bsPath, nullptr, nullptr, &options, rawResult, nullptr, nullptr, nullptr
    );
    if (status != SM_SUCCESS || rawResult == nullptr) {
        SmTArray<SmCurve*> pathArr;
        pathArr.Add(bsPath);
        status = SmApiCreateSweepAlongPlanarPath(
            smProfiles, pathArr, FALSE, capEnds ? 3 : 0, rawResult
        );
    }
    ScopedBrep guard(rawResult);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "curveSweep");
        return false;
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool ShellSolidOp(
    const SmBrep* source,
    const std::vector<uint32_t>& openFaceIds,
    double thickness,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "shellSolid: source handle is invalid", 0, openFaceIds};
        return false;
    }
    if (!std::isfinite(thickness) || std::abs(thickness) < 1.0e-9) {
        outError = {"INVALID_INPUT", "shellSolid: thickness must be non-zero", 0, openFaceIds};
        return false;
    }

    auto attempt = [&](SmBoolean extendedOffset, bool healFirst, SolidOpResult& res, MappedError& err) -> bool {
        SmBrep* copyRaw = nullptr;
        SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
        ScopedBrep copyGuard(copyRaw);
        if (copyStatus != SM_SUCCESS || !copyGuard) {
            err = MapSmStatus(copyStatus, "shellSolid", "SHELL_FAILED");
            err.failingTopologyIds = openFaceIds;
            return false;
        }
        if (healFirst) {
            SmApiHealBrep(copyGuard.get());
        }

        SmTArray<const SmFace*> facesToOpen;
        std::vector<uint32_t> missingIds;
        for (uint32_t fid : openFaceIds) {
            SmFace* f = FindFaceByTopologyId(copyGuard.get(), fid);
            if (f == nullptr) {
                missingIds.push_back(fid);
            } else {
                facesToOpen.Add(f);
            }
        }
        if (!missingIds.empty()) {
            err = {"SHELL_FAILED", "shellSolid: one or more openFaceIds not found", 0, missingIds};
            return false;
        }

        // In SMLib SmApiShellBrepFull, negative dOffsetDistance shells inward when thickness > 0.
        // We accept positive thickness as inward wall thickness (matching CAD convention),
        // and negative thickness as outward wall thickness.
        double smOffset = -thickness;
        SmBrep* rawResult = nullptr;
        SmApiStatus status = SmApiShellBrepFull(
            copyGuard.get(),
            smOffset,
            extendedOffset,
            TRUE,
            TRUE,
            facesToOpen,
            rawResult
        );
        ScopedBrep resultGuard(rawResult);
        if (status != SM_SUCCESS || !resultGuard) {
            err = MapSmStatus(status, "shellSolid", "SHELL_FAILED");
            err.code = "SHELL_FAILED";
            err.failingTopologyIds = openFaceIds;
            return false;
        }

        AssignInitialTopologyIds(resultGuard.get());
        RecordAllCreatedTopology(resultGuard.get(), res.changes);
        res.brep = resultGuard.release();
        return true;
    };

    if (attempt(TRUE, false, outResult, outError)) return true;
    if (outError.smStatus != 0) {
        MappedError err2;
        if (attempt(FALSE, false, outResult, err2)) return true;
        MappedError err3;
        if (attempt(TRUE, true, outResult, err3)) return true;
        outError = err2;
    }
    return false;
}

bool OffsetBrepOp(
    const SmBrep* source,
    double distance,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "offsetBrep: source handle is invalid", 0};
        return false;
    }
    if (!std::isfinite(distance) || std::abs(distance) < 1.0e-9) {
        outError = {"INVALID_INPUT", "offsetBrep: distance must be non-zero", 0};
        return false;
    }

    auto attempt = [&](SmBoolean extendedOffset, SolidOpResult& res, MappedError& err) -> bool {
        SmBrep* copyRaw = nullptr;
        SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
        ScopedBrep copyGuard(copyRaw);
        if (copyStatus != SM_SUCCESS || !copyGuard) {
            err = MapSmStatus(copyStatus, "offsetBrep");
            return false;
        }

        SmBrep* rawResult = nullptr;
        SmApiStatus status = SmApiOffsetBrepFull(copyGuard.get(), distance, extendedOffset, TRUE, rawResult);
        ScopedBrep resultGuard(rawResult);
        if (status != SM_SUCCESS || !resultGuard) {
            err = MapSmStatus(status, "offsetBrep");
            return false;
        }

        AssignInitialTopologyIds(resultGuard.get());
        RecordAllCreatedTopology(resultGuard.get(), res.changes);
        res.brep = resultGuard.release();
        return true;
    };

    if (attempt(TRUE, outResult, outError)) return true;
    MappedError err2;
    if (attempt(FALSE, outResult, err2)) return true;
    return false;
}

bool CreatePlanarRegionOp(
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    const std::vector<const SmCurve*>& outerLoopCurves,
    const std::vector<std::vector<const SmCurve*>>& innerHoleLoops,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (!IsFiniteVec3(planeOrigin) || !IsFiniteVec3(planeNormal)) {
        outError = {"INVALID_INPUT", "createPlanarRegion: plane parameters must be finite", 0};
        return false;
    }
    if (outerLoopCurves.empty()) {
        outError = {"INVALID_INPUT", "createPlanarRegion: outerLoopCurves cannot be empty", 0};
        return false;
    }

    Vec3 xAxis, yAxis, zAxis;
    if (!Normalize(planeNormal, zAxis)) {
        outError = {"INVALID_INPUT", "createPlanarRegion: planeNormal must be non-zero", 0};
        return false;
    }
    BuildOrthonormalFrame(zAxis, xAxis, yAxis, zAxis);

    SmApiGetOrCreateContext();

    // Clone all curves and compute 2D UV extent in plane coordinates
    SmTArray<ULONG> loopCounts;
    SmTArray<SmCurve*> rawCurves;
    std::vector<SmCurve*> allocatedCurves;
    double minU = 1e30, maxU = -1e30, minV = 1e30, maxV = -1e30;

    auto addLoop = [&](const std::vector<const SmCurve*>& loop) -> bool {
        if (loop.empty()) return true;
        loopCounts.Add(static_cast<ULONG>(loop.size()));
        for (const SmCurve* c : loop) {
            if (c == nullptr) {
                outError = {"INVALID_HANDLE", "createPlanarRegion: invalid curve handle", 0};
                return false;
            }
            SampledCurveData sampled;
            if (SampleCurveOp(c, 0.05, sampled, outError)) {
                for (size_t i = 0; i + 2 < sampled.positions.size(); i += 3) {
                    double dx = sampled.positions[i] - planeOrigin[0];
                    double dy = sampled.positions[i + 1] - planeOrigin[1];
                    double dz = sampled.positions[i + 2] - planeOrigin[2];
                    double u = dx * xAxis[0] + dy * xAxis[1] + dz * xAxis[2];
                    double v = dx * yAxis[0] + dy * yAxis[1] + dz * yAxis[2];
                    minU = std::min(minU, u);
                    maxU = std::max(maxU, u);
                    minV = std::min(minV, v);
                    maxV = std::max(maxV, v);
                }
            }
            SmBSplineCurve* bs = nullptr;
            if (!CloneCurveAsBSpline(c, bs, outError)) {
                return false;
            }
            allocatedCurves.push_back(bs);
            rawCurves.Add(bs);
        }
        return true;
    };

    if (!addLoop(outerLoopCurves)) {
        for (SmCurve* c : allocatedCurves) delete c;
        return false;
    }
    for (const auto& hole : innerHoleLoops) {
        if (!addLoop(hole)) {
            for (SmCurve* c : allocatedCurves) delete c;
            return false;
        }
    }

    if (minU > maxU || minV > maxV) {
        minU = -10.0; maxU = 10.0; minV = -10.0; maxV = 10.0;
    }
    double margin = std::max(1.0, 0.25 * std::max(maxU - minU, maxV - minV));
    double widthU = (maxU - minU) + 2.0 * margin;
    double widthV = (maxV - minV) + 2.0 * margin;
    double startU = minU - margin;
    double startV = minV - margin;

    SmPlane* rawPlane = nullptr;
    SmApiStatus planeStatus = SmApiCreatePlane(SmVector3d(startU, startV, 0.0), widthU, widthV, rawPlane);
    if (planeStatus != SM_SUCCESS || rawPlane == nullptr) {
        for (SmCurve* c : allocatedCurves) delete c;
        outError = MapSmStatus(planeStatus, "createPlanarRegion");
        return false;
    }

    // Transform XY plane into the target 3D plane frame
    double mat[16] = {
        xAxis[0], xAxis[1], xAxis[2], 0.0,
        yAxis[0], yAxis[1], yAxis[2], 0.0,
        zAxis[0], zAxis[1], zAxis[2], 0.0,
        planeOrigin[0], planeOrigin[1], planeOrigin[2], 1.0,
    };
    SmAxis2Placement xform;
    xform.SetFrom4x4(mat);
    rawPlane->Transform(xform);

    SmBrep* rawResult = nullptr;
    // Note: SmApiTrimSurfaceWith3dCurves consumes rawPlane and rawCurves on success.
    SmApiStatus trimStatus = SmApiTrimSurfaceWith3dCurves(rawPlane, loopCounts, rawCurves, rawResult);
    ScopedBrep guard(rawResult);
    if (trimStatus != SM_SUCCESS || !guard) {
        // Fallback: try SmApiCreatePlanarFaces with freshly cloned curves if single loop
        if (innerHoleLoops.empty()) {
            SmTArray<SmCurve*> fbCurves;
            std::vector<SmCurve*> fbOwned;
            bool okClone = true;
            for (const SmCurve* c : outerLoopCurves) {
                SmBSplineCurve* bs = nullptr;
                MappedError tmpErr;
                if (!CloneCurveAsBSpline(c, bs, tmpErr)) {
                    okClone = false;
                    break;
                }
                fbOwned.push_back(bs);
                fbCurves.Add(bs);
            }
            if (okClone) {
                SmBrep* fbResult = nullptr;
                SmApiStatus fbStatus = SmApiCreatePlanarFaces(fbCurves, fbResult);
                if (fbStatus == SM_SUCCESS && fbResult != nullptr) {
                    guard.reset(fbResult);
                } else {
                    for (SmCurve* c : fbOwned) delete c;
                }
            } else {
                for (SmCurve* c : fbOwned) delete c;
            }
        }
        if (!guard) {
            outError = MapSmStatus(trimStatus, "createPlanarRegion");
            return false;
        }
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool RemoveFilletOp(
    const SmBrep* source,
    const std::vector<uint32_t>& faceIds,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "removeFillet: source handle is invalid", 0, faceIds};
        return false;
    }

    SmBrep* copyRaw = nullptr;
    SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
    ScopedBrep guard(copyRaw);
    if (copyStatus != SM_SUCCESS || !guard) {
        outError = MapSmStatus(copyStatus, "removeFillet");
        return false;
    }

    auto session = BeginTopologyTracking(guard.get());
    SmApiStatus status = SmApiRemoveFillet(guard.get());
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "removeFillet", "FILLET_FAILED");
        outError.failingTopologyIds = faceIds;
        return false;
    }

    FinalizeTopologyTracking(std::move(session), guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool DraftExtrudeOp(
    const std::vector<const SmCurve*>& profileCurves,
    double height,
    double draftAngleDeg,
    bool capEnds,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (profileCurves.empty()) {
        outError = {"INVALID_INPUT", "draftExtrude: profileCurves cannot be empty", 0};
        return false;
    }
    if (!std::isfinite(height) || std::abs(height) < 1.0e-9 || !std::isfinite(draftAngleDeg)) {
        outError = {"INVALID_INPUT", "draftExtrude: invalid height or draftAngleDeg", 0};
        return false;
    }

    SmApiGetOrCreateContext();
    std::vector<ScopedCurve> ownedCurves;
    SmTArray<SmCurve*> smCurves;
    for (const SmCurve* c : profileCurves) {
        if (c == nullptr) {
            outError = {"INVALID_HANDLE", "draftExtrude: invalid curve handle", 0};
            return false;
        }
        SmBSplineCurve* bs = nullptr;
        if (!CloneCurveAsBSpline(c, bs, outError)) {
            return false;
        }
        ownedCurves.emplace_back(bs);
        smCurves.Add(bs);
    }

    SmBrep* rawResult = nullptr;
    SmApiStatus status = SmApiCreateDraftSweep(
        smCurves, height, draftAngleDeg, 0, capEnds ? 3 : 0, rawResult
    );
    if (status != SM_SUCCESS || rawResult == nullptr) {
        status = SmApiCreateTaperExtrude(
            smCurves, height, draftAngleDeg, capEnds ? 3 : 0, FALSE, rawResult
        );
    }
    ScopedBrep guard(rawResult);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "draftExtrude");
        return false;
    }

    AssignInitialTopologyIds(guard.get());
    RecordAllCreatedTopology(guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool PushPullPlanarFaceOp(
    const SmBrep* source,
    uint32_t faceId,
    double distance,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "pushPullPlanarFace: source handle is invalid", 0};
        return false;
    }
    if (!std::isfinite(distance)) {
        outError = {"INVALID_INPUT", "pushPullPlanarFace: distance must be finite", 0};
        return false;
    }
    if (std::abs(distance) < 1.0e-9) {
        SmBrep* copyRaw = nullptr;
        SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
        if (copyStatus != SM_SUCCESS || copyRaw == nullptr) {
            outError = MapSmStatus(copyStatus, "pushPullPlanarFace");
            return false;
        }
        outResult.brep = copyRaw;
        return true;
    }

    FaceInfoData faceInfo;
    if (!GetFaceInfo(const_cast<SmBrep*>(source), faceId, faceInfo, outError)) {
        return false;
    }
    if (!faceInfo.isPlanar) {
        outError = {"INVALID_INPUT", "pushPullPlanarFace: target face is not planar", 0, {faceId}};
        return false;
    }

    SmFace* targetFace = FindFaceByTopologyId(source, faceId);
    if (targetFace == nullptr) {
        outError = {"INVALID_HANDLE", "pushPullPlanarFace: faceId not found", 0, {faceId}};
        return false;
    }

    // Extract boundary edge curves of the target face
    SmTArray<SmEdge*> faceEdges;
    targetFace->GetEdges(faceEdges);
    if (faceEdges.GetSize() == 0) {
        outError = {"DEGENERATE_GEOMETRY", "pushPullPlanarFace: face has no boundary edges", 0, {faceId}};
        return false;
    }

    SmApiGetOrCreateContext();
    std::vector<ScopedCurve> ownedCurves;
    SmTArray<SmCurve*> smCurves;
    for (ULONG i = 0; i < faceEdges.GetSize(); ++i) {
        SmCurve* c = faceEdges[i]->GetCurve();
        if (c == nullptr) continue;
        SmBSplineCurve* bs = nullptr;
        if (!CloneCurveAsBSpline(c, bs, outError)) {
            return false;
        }
        ownedCurves.emplace_back(bs);
        smCurves.Add(bs);
    }
    if (smCurves.GetSize() == 0) {
        outError = {"DEGENERATE_GEOMETRY", "pushPullPlanarFace: failed to extract face loop curves", 0, {faceId}};
        return false;
    }

    Vec3 n = faceInfo.normalAtCentroid;
    Vec3 nUnit;
    if (!Normalize(n, nUnit)) {
        outError = {"DEGENERATE_GEOMETRY", "pushPullPlanarFace: invalid face normal", 0, {faceId}};
        return false;
    }

    // Small overlap epsilon eliminates coplanar-face boolean degeneracy while keeping exact target volume.
    constexpr double kOverlap = 1.0e-3;
    Vec3 sweepDir = (distance > 0.0) ? nUnit : Vec3{-nUnit[0], -nUnit[1], -nUnit[2]};
    double sweepLen = std::abs(distance) + kOverlap;

    // Shift profile curves backward along sweepDir by kOverlap so prism overlaps the target face cleanly
    double mat[16] = {
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        -sweepDir[0] * kOverlap, -sweepDir[1] * kOverlap, -sweepDir[2] * kOverlap, 1.0,
    };
    SmAxis2Placement shift;
    shift.SetFrom4x4(mat);
    for (auto& c : ownedCurves) {
        c->Transform(shift);
    }

    SmBrep* rawPrism = nullptr;
    SmApiStatus sweepStatus = SmApiCreateLinearSweep(
        smCurves,
        SmVector3d(sweepDir[0], sweepDir[1], sweepDir[2]),
        sweepLen,
        TRUE,
        rawPrism
    );
    ScopedBrep prismGuard(rawPrism);
    if (sweepStatus != SM_SUCCESS || !prismGuard) {
        outError = MapSmStatus(sweepStatus, "pushPullPlanarFace");
        return false;
    }

    AssignInitialTopologyIds(prismGuard.get());
    BooleanOpKind boolKind = (distance > 0.0) ? BooleanOpKind::Union : BooleanOpKind::Subtract;
    return BooleanOp(boolKind, source, {prismGuard.get()}, outResult, outError);
}


bool ExtendShellOp(
    const SmBrep* source,
    double distance,
    uint32_t continuity,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "extendShell: source handle is invalid", 0};
        return false;
    }
    if (!std::isfinite(distance) || distance <= 1.0e-9) {
        outError = {"INVALID_INPUT", "extendShell: distance must be > 0", 0};
        return false;
    }

    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    SmContinuityType cont = SM_CT_G1;
    if (continuity == 2) cont = SM_CT_G1_G2;
    else if (continuity >= 3) cont = SM_CT_CINFINITY;

    // For open sheets (e.g. single or multi-face untrimmed/trimmed surfaces), extend underlying
    // SmSurface geometry natively via SmSurface::CreateExtendedSurface and rebuild faces on a new SmBrep.
    SmBoolean isManifoldSolid = FALSE;
    SmApiBrepIsManifoldSolid(source, isManifoldSolid);

    SmTArray<SmFace*> faces;
    source->GetFaces(faces);

    if (isManifoldSolid != TRUE && faces.GetSize() > 0) {
        SmBrep* newBrep = new (*ctx) SmBrep();
        ScopedBrep newGuard(newBrep);
        uint32_t builtCount = 0;

        for (ULONG i = 0; i < faces.GetSize(); ++i) {
            SmFace* f = faces[i];
            if (f == nullptr) continue;
            SmSurface* surf = f->GetSurface();
            if (surf == nullptr) continue;

            SmSurface* extSurf = nullptr;
            SmStatus st = surf->CreateExtendedSurface(*ctx, distance, cont, extSurf);
            if (st != SM_SUCCESS || extSurf == nullptr) {
                // Convert analytic surface (e.g. SmPlane/SmCylinder) to NURBS first, then extend
                SmSurface* nurbSurf = nullptr;
                if (surf->CopyAnalyticAsNurb(*ctx, nurbSurf) == SM_SUCCESS && nurbSurf != nullptr) {
                    st = nurbSurf->CreateExtendedSurface(*ctx, distance, cont, extSurf);
                    delete nurbSurf;
                }
            }
            if (st == SM_SUCCESS && extSurf != nullptr) {
                SmExtent2d dom = extSurf->GetNaturalUVDomain();
                SmFace* newFace = nullptr;
                if (newBrep->CreateFaceFromSurface(extSurf, dom, newFace) == SM_SUCCESS && newFace != nullptr) {
                    builtCount++;
                } else {
                    delete extSurf;
                }
            }
        }

        if (builtCount > 0) {
            AssignInitialTopologyIds(newGuard.get());
            RecordAllCreatedTopology(newGuard.get(), outResult.changes);
            outResult.brep = newGuard.release();
            return true;
        }
    }

    // Fallback or closed solid: extend all underlying surfaces via native SmBrep::ExtendSurfaces
    SmBrep* copyRaw = nullptr;
    SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
    ScopedBrep guard(copyRaw);
    if (copyStatus != SM_SUCCESS || !guard) {
        outError = MapSmStatus(copyStatus, "extendShell");
        return false;
    }

    auto session = BeginTopologyTracking(guard.get());
    SmStatus st = guard->ExtendSurfaces(cont, distance);
    if (st != SM_SUCCESS) {
        outError = MapSmStatus(st, "extendShell");
        return false;
    }

    FinalizeTopologyTracking(std::move(session), guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}

bool DraftFacesOp(
    const SmBrep* source,
    const std::vector<uint32_t>& faceIds,
    const Vec3& neutralOrigin,
    const Vec3& pullDirection,
    double angleRad,
    SolidOpResult& outResult,
    MappedError& outError
) {
    outResult = SolidOpResult{};
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "draftFaces: source handle is invalid", 0, faceIds};
        return false;
    }
    if (!IsFiniteVec3(neutralOrigin) || !IsFiniteVec3(pullDirection) || !std::isfinite(angleRad)) {
        outError = {"INVALID_INPUT", "draftFaces: parameters must be finite", 0, faceIds};
        return false;
    }
    if (std::abs(angleRad) < 1.0e-7) {
        SmBrep* copyRaw = nullptr;
        SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, copyRaw);
        if (copyStatus != SM_SUCCESS || copyRaw == nullptr) {
            outError = MapSmStatus(copyStatus, "draftFaces");
            return false;
        }
        outResult.brep = copyRaw;
        return true;
    }
    if (std::abs(angleRad) >= 1.483529864) {  // >= 85 degrees
        outError = {"INVALID_INPUT", "draftFaces: draft angle must be < 85 degrees", 0, faceIds};
        return false;
    }

    Vec3 pullUnit;
    if (!Normalize(pullDirection, pullUnit)) {
        outError = {"INVALID_INPUT", "draftFaces: pullDirection must be non-zero", 0, faceIds};
        return false;
    }

    SmBrep* workRaw = nullptr;
    SmApiStatus copyStatus = CopyBrepWithTopologyIds(source, workRaw);
    ScopedBrep guard(workRaw);
    if (copyStatus != SM_SUCCESS || !guard) {
        outError = MapSmStatus(copyStatus, "draftFaces");
        return false;
    }

    auto vecDot = [](const Vec3& a, const Vec3& b) -> double {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    };
    auto vecSub = [](const Vec3& a, const Vec3& b) -> Vec3 {
        return {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
    };
    auto vecAdd = [](const Vec3& a, const Vec3& b) -> Vec3 {
        return {a[0] + b[0], a[1] + b[1], a[2] + b[2]};
    };
    auto vecScale = [](const Vec3& a, double s) -> Vec3 {
        return {a[0] * s, a[1] * s, a[2] * s};
    };

    // Collect target planar faces: if faceIds is empty, select all planar side faces roughly perpendicular to pullUnit
    std::vector<uint32_t> targets = faceIds;
    if (targets.empty()) {
        SmTArray<SmFace*> allFaces;
        guard->GetFaces(allFaces);
        for (ULONG i = 0; i < allFaces.GetSize(); ++i) {
            uint32_t fid = GetTopologyId(allFaces[i]);
            FaceInfoData fi;
            MappedError tmpErr;
            if (fid != 0 && GetFaceInfo(guard.get(), fid, fi, tmpErr) && fi.isPlanar) {
                double d = std::abs(vecDot(fi.normalAtCentroid, pullUnit));
                if (d < 0.25) {
                    targets.push_back(fid);
                }
            }
        }
    }

    if (targets.empty()) {
        outError = {"INVALID_INPUT", "draftFaces: no eligible planar faces to draft", 0, faceIds};
        return false;
    }

    auto session = BeginTopologyTracking(guard.get());
    bool anyApplied = false;
    double cutTol = guard->GetTolerance();

    for (uint32_t fid : targets) {
        FaceInfoData fi;
        MappedError tmpErr;
        if (!GetFaceInfo(guard.get(), fid, fi, tmpErr) || !fi.isPlanar) {
            continue;
        }
        Vec3 fNorm;
        if (!Normalize(fi.normalAtCentroid, fNorm)) continue;

        // Hinge direction = pullUnit x fNorm (line where face plane intersects neutral plane)
        Vec3 hingeDir;
        if (!Normalize(Cross(pullUnit, fNorm), hingeDir)) continue;

        // Find a point on the intersection line of face plane (fi.planeOrigin, fNorm) and neutral plane (neutralOrigin, pullUnit)
        // Since pullUnit and fNorm are not parallel, solve along the direction perp to both hingeDir and pullUnit:
        Vec3 inNeutralPerp = Cross(hingeDir, pullUnit);  // lies in neutral plane, dot(inNeutralPerp, fNorm) != 0
        double denom = vecDot(inNeutralPerp, fNorm);
        if (std::abs(denom) < 1.0e-9) continue;
        double s = vecDot(vecSub(fi.planeOrigin, neutralOrigin), fNorm) / denom;
        Vec3 hingePt = vecAdd(neutralOrigin, vecScale(inNeutralPerp, s));

        // Rotate fNorm around hingeDir by -angleRad so positive angle tilts face inward above neutral plane
        double c = std::cos(-angleRad);
        double sn = std::sin(-angleRad);
        Vec3 kCrossN = Cross(hingeDir, fNorm);
        double kDotN = vecDot(hingeDir, fNorm);
        Vec3 tiltedNorm = vecAdd(
            vecAdd(vecScale(fNorm, c), vecScale(kCrossN, sn)),
            vecScale(hingeDir, kDotN * (1.0 - c))
        );
        if (!Normalize(tiltedNorm, tiltedNorm)) continue;

        // Cut with native SmPlaneCutter + SmBrepCutting (removes material on +tiltedNorm side)
        SmBrepCutting cutting(guard.get());
        SmPlaneCutter planeCutter(
            SmPoint3d(hingePt[0], hingePt[1], hingePt[2]),
            SmVector3d(tiltedNorm[0], tiltedNorm[1], tiltedNorm[2])
        );
        SmBoolean wasManifold = FALSE;
        SmApiBrepIsManifoldSolid(guard.get(), wasManifold);
        SmStatus st = cutting.DoCut(&planeCutter, cutTol, TRUE);
        if (st == SM_SUCCESS) {
            CapOpenPlanarCutIfNeeded(guard.get(), wasManifold == TRUE, hingePt, tiltedNorm);
            anyApplied = true;
        }
    }

    if (!anyApplied) {
        outError = {"GEOMETRY_FAILED", "draftFaces: failed to apply plane draft cut to target faces", 0, targets};
        return false;
    }

    FinalizeTopologyTracking(std::move(session), guard.get(), outResult.changes);
    outResult.brep = guard.release();
    return true;
}


namespace {

double SolLen(const Vec3& v) { return std::sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]); }
Vec3 SolSub(const Vec3& a, const Vec3& b) { return {a[0]-b[0], a[1]-b[1], a[2]-b[2]}; }
Vec3 SolAdd(const Vec3& a, const Vec3& b) { return {a[0]+b[0], a[1]+b[1], a[2]+b[2]}; }
Vec3 SolScale(const Vec3& v, double s) { return {v[0]*s, v[1]*s, v[2]*s}; }
double SolDot(const Vec3& a, const Vec3& b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
Vec3 SolCross(const Vec3& a, const Vec3& b) {
    return {a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]};
}
Vec3 SolNorm(const Vec3& v, const Vec3& fb = {0.0, 0.0, 1.0}) {
    const double l = SolLen(v);
    return l < 1.0e-12 ? fb : Vec3{v[0]/l, v[1]/l, v[2]/l};
}

}  // namespace

bool CutBrepByCurveOp(
    const SmBrep* target,
    const SmCurve* curve,
    const Vec3* extrudeDirHint,
    bool keepBoth,
    std::vector<SolidOpResult>& outResults,
    MappedError& outError
) {
    outResults.clear();
    if (target == nullptr || curve == nullptr) {
        outError = {"INVALID_HANDLE", "cutBrepByCurve: invalid handle", 0};
        return false;
    }
    CurveCanonicalInfoData info;
    if (!GetCurveCanonicalInfoOp(curve, false, 0.0, 1.0, info, outError)) {
        return false;
    }
    const Vec3 p0 = info.startPoint;
    const Vec3 pLast = info.endPoint;
    const Vec3 chord = SolSub(pLast, p0);
    const double chordLen = SolLen(chord);
    if (chordLen < 1.0e-7 && !info.isClosed) {
        SmBrep* copy = nullptr;
        if (!CloneBrep(target, copy, outError)) return false;
        outResults.push_back({copy, {}});
        return true;
    }

    // Fast path for straight line: cut by plane spanned by line & extrudeDirHint
    if (info.curveType == "line") {
        Vec3 extDir = extrudeDirHint != nullptr ? SolNorm(*extrudeDirHint) : Vec3{0.0, 0.0, 1.0};
        Vec3 normal = SolCross(chord, extDir);
        if (SolLen(normal) < 1.0e-10) {
            extDir = std::abs(chord[2]) < 0.9 * chordLen ? Vec3{0.0, 0.0, 1.0} : Vec3{1.0, 0.0, 0.0};
            normal = SolCross(chord, extDir);
        }
        normal = SolNorm(normal);
        std::string cls;
        if (ClassifyBrepAgainstPlaneOp(target, p0, normal, 1.0e-4, cls, outError) && cls != "spanning") {
            SmBrep* copy = nullptr;
            if (!CloneBrep(target, copy, outError)) return false;
            outResults.push_back({copy, {}});
            return true;
        }
        for (double sign : (keepBoth ? std::vector<double>{1.0, -1.0} : std::vector<double>{1.0})) {
            SolidOpResult r;
            MappedError cerr;
            if (CutBrepByPlaneOp(target, p0, SolScale(normal, sign), r, cerr, true) && r.brep != nullptr) {
                MassPropertiesData mp;
                MappedError mperr;
                if (ComputeMassProperties(r.brep, mp, mperr) && mp.volume > 1.0e-9 && mp.faceCount > 0) {
                    outResults.push_back(std::move(r));
                } else {
                    delete r.brep;
                }
            }
        }
        if (outResults.empty()) {
            SmBrep* copy = nullptr;
            if (!CloneBrep(target, copy, outError)) return false;
            outResults.push_back({copy, {}});
        }
        return true;
    }

    // Curved cut: build half-space extrusion around curve
    BoundingBox3 box;
    if (!GetBoundingBox(target, box, outError)) return false;
    const Vec3 chordDir = chordLen > 1.0e-7 ? SolScale(chord, 1.0 / chordLen) : Vec3{1.0, 0.0, 0.0};
    Vec3 extDir = info.hasPlane ? SolNorm(info.planeNormal) : Vec3{0.0, 0.0, 1.0};
    if (!info.hasPlane) {
        const Vec3 midDiff = SolSub(info.midpoint, p0);
        const Vec3 c = SolCross(midDiff, chordDir);
        if (SolLen(c) > 1.0e-6) extDir = SolNorm(c);
        else if (extrudeDirHint != nullptr) extDir = SolNorm(*extrudeDirHint);
    }
    const Vec3 perpDir = SolNorm(SolCross(extDir, chordDir), {0.0, 1.0, 0.0});
    const double dx = box[3] - box[0], dy = box[4] - box[1], dz = box[5] - box[2];
    const double diag = std::max({std::sqrt(dx*dx + dy*dy + dz*dz), chordLen, 1.0});
    const double pad = diag * 2.5;

    std::vector<SmCurve*> ownedCurves;
    auto cleanupCurves = [&]() { for (SmCurve* c : ownedCurves) delete c; };
    SmCurve* closedLoop = nullptr;
    if (!info.isClosed) {
        const Vec3 extStart = SolSub(p0, SolScale(chordDir, pad));
        const Vec3 extEnd = SolAdd(pLast, SolScale(chordDir, pad));
        const Vec3 farStart = SolAdd(extStart, SolScale(perpDir, pad));
        const Vec3 farEnd = SolAdd(extEnd, SolScale(perpDir, pad));
        std::vector<std::pair<Vec3, Vec3>> segPairs = {
            {extStart, p0}, {pLast, extEnd}, {extEnd, farEnd}, {farEnd, farStart}, {farStart, extStart}
        };
        std::vector<const SmCurve*> parts;
        parts.push_back(curve);
        for (const auto& sp : segPairs) {
            SmCurve* seg = nullptr;
            if (!CreateLineCurve(sp.first, sp.second, seg, outError)) {
                cleanupCurves();
                return false;
            }
            ownedCurves.push_back(seg);
            parts.push_back(seg);
        }
        if (!JoinCurvesOp(parts, 1.0e-3, closedLoop, outError)) {
            cleanupCurves();
            return false;
        }
        ownedCurves.push_back(closedLoop);
    }

    const SmCurve* loopToUse = closedLoop != nullptr ? closedLoop : curve;
    double minProj = 1.0e300, maxProj = -1.0e300;
    const double xs[2] = {box[0], box[3]}, ys[2] = {box[1], box[4]}, zs[2] = {box[2], box[5]};
    for (int ix = 0; ix < 2; ++ix)
      for (int iy = 0; iy < 2; ++iy)
        for (int iz = 0; iz < 2; ++iz) {
            const double p = SolDot(SolSub({xs[ix], ys[iy], zs[iz]}, p0), extDir);
            if (p < minProj) minProj = p;
            if (p > maxProj) maxProj = p;
        }
    const double margin = std::max(diag * 0.5, 1.0);
    const double shift = minProj - margin;
    const double extHeight = (maxProj - minProj) + 2.0 * margin;

    SmCurve* shiftedCurve = nullptr;
    if (!TransformCurve(loopToUse, MakeTranslationMat4(SolScale(extDir, shift)), shiftedCurve, outError)) {
        cleanupCurves();
        return false;
    }
    ownedCurves.push_back(shiftedCurve);

    SolidOpResult extRes;
    if (!ExtrudeOp(shiftedCurve, nullptr, extDir, extHeight, 0.0, 0.0, true, extRes, outError, 0) || extRes.brep == nullptr) {
        cleanupCurves();
        return false;
    }
    ScopedBrep halfGuard(extRes.brep);
    cleanupCurves();

    SolidOpResult interRes;
    MappedError berr;
    if (BooleanOp(BooleanOpKind::Intersect, target, {extRes.brep}, interRes, berr) && interRes.brep != nullptr) {
        MassPropertiesData mp;
        MappedError mperr;
        if (ComputeMassProperties(interRes.brep, mp, mperr) && mp.volume > 1.0e-9 && mp.faceCount > 0) {
            outResults.push_back(std::move(interRes));
        } else {
            delete interRes.brep;
        }
    }
    if (keepBoth) {
        SolidOpResult subRes;
        if (BooleanOp(BooleanOpKind::Subtract, target, {extRes.brep}, subRes, berr) && subRes.brep != nullptr) {
            MassPropertiesData mp;
            MappedError mperr;
            if (ComputeMassProperties(subRes.brep, mp, mperr) && mp.volume > 1.0e-9 && mp.faceCount > 0) {
                outResults.push_back(std::move(subRes));
            } else {
                delete subRes.brep;
            }
        }
    }
    if (outResults.empty()) {
        SmBrep* copy = nullptr;
        if (!CloneBrep(target, copy, outError)) return false;
        outResults.push_back({copy, {}});
    }
    return true;
}

bool ImprintBrepByPlaneOp(
    const SmBrep* target,
    const std::vector<uint32_t>& faceIds,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SolidOpResult& outResult,
    MappedError& outError
) {
    if (target == nullptr) {
        outError = {"INVALID_HANDLE", "imprintBrepByPlane: invalid target", 0};
        return false;
    }
    SmBrep* current = nullptr;
    if (!CloneBrep(target, current, outError)) return false;
    const Vec3 cutN = SolNorm(planeNormal);

    for (uint32_t fid : faceIds) {
        FaceInfoData finfo;
        MappedError ferr;
        if (!GetFaceInfo(current, fid, finfo, ferr) || !finfo.hasPlane) continue;
        bool hasHit = false;
        PlaneIntersectionData line;
        if (!IntersectPlanesOp(finfo.planeOrigin, finfo.planeNormal, planeOrigin, cutN, 1.0e-8, hasHit, line, ferr) || !hasHit) {
            continue;
        }
        BoundingBox3 box;
        double halfLen = 10.0;
        if (GetBoundingBox(current, box, ferr)) {
            const double dx = box[3]-box[0], dy = box[4]-box[1], dz = box[5]-box[2];
            halfLen = std::max(std::sqrt(dx*dx + dy*dy + dz*dz) * 2.0, 10.0);
        }
        const Vec3 fN = SolNorm(finfo.planeNormal);
        const double tProj = SolDot(SolSub(finfo.planeOrigin, line.origin), line.direction);
        const Vec3 mid = SolAdd(line.origin, SolScale(line.direction, tProj));
        const Vec3 segStart = SolSub(mid, SolScale(line.direction, halfLen));
        const Vec3 segEnd = SolAdd(mid, SolScale(line.direction, halfLen));

        SmCurve* lineCurve = nullptr;
        if (!CreateLineCurve(SolSub(segStart, SolScale(fN, 0.5)), SolSub(segEnd, SolScale(fN, 0.5)), lineCurve, ferr)) {
            continue;
        }
        ScopedCurve cg(lineCurve);
        SolidOpResult sheetRes;
        if (!ExtrudeOp(lineCurve, nullptr, fN, 1.0, 0.0, 0.0, false, sheetRes, ferr, 0) || sheetRes.brep == nullptr) {
            continue;
        }
        ScopedBrep sg(sheetRes.brep);
        SolidOpResult impRes;
        if (ImprintBrepOp(current, sheetRes.brep, impRes, ferr) && impRes.brep != nullptr) {
            delete current;
            current = impRes.brep;
        }
    }
    outResult = {current, {}};
    return true;
}

bool ImprintBrepByCurveOp(
    const SmBrep* target,
    const std::vector<uint32_t>& faceIds,
    const SmCurve* curve,
    const Vec3* direction,
    SolidOpResult& outResult,
    MappedError& outError
) {
    if (target == nullptr || curve == nullptr) {
        outError = {"INVALID_HANDLE", "imprintBrepByCurve: invalid handle", 0};
        return false;
    }
    SmBrep* current = nullptr;
    if (!CloneBrep(target, current, outError)) return false;

    for (uint32_t fid : faceIds) {
        FaceInfoData finfo;
        MappedError ferr;
        Vec3 extN = direction != nullptr ? SolNorm(*direction) : Vec3{0.0, 0.0, 1.0};
        Vec3 fOrigin = {0.0, 0.0, 0.0};
        if (GetFaceInfo(current, fid, finfo, ferr) && finfo.hasPlane) {
            if (direction == nullptr) extN = SolNorm(finfo.planeNormal);
            fOrigin = finfo.planeOrigin;
        }
        EvaluatedCurvePoint ev;
        double dCurve = 0.0;
        if (EvaluateCurveOp(curve, 0.0, ev, ferr)) {
            dCurve = SolDot(SolSub(ev.point, fOrigin), extN);
        }
        const double halfDepth = std::max(std::abs(dCurve) + 1.0, 1.0);
        SmCurve* shifted = nullptr;
        if (!TransformCurve(curve, MakeTranslationMat4(SolScale(extN, -dCurve - halfDepth)), shifted, ferr)) {
            continue;
        }
        ScopedCurve cg(shifted);
        SolidOpResult sheetRes;
        if (!ExtrudeOp(shifted, nullptr, extN, halfDepth * 2.0, 0.0, 0.0, false, sheetRes, ferr, 0) || sheetRes.brep == nullptr) {
            continue;
        }
        ScopedBrep sg(sheetRes.brep);
        SolidOpResult impRes;
        if (ImprintBrepOp(current, sheetRes.brep, impRes, ferr) && impRes.brep != nullptr) {
            delete current;
            current = impRes.brep;
        }
    }
    outResult = {current, {}};
    return true;
}

bool CreateSlotOnFaceOp(
    const SmBrep* target,
    uint32_t faceId,
    const Vec3& p1,
    const Vec3& p2,
    double width,
    double depth,
    double floorRadius,
    double /*tailAngleRad*/,
    SolidOpResult& outResult,
    MappedError& outError
) {
    if (target == nullptr) {
        outError = {"INVALID_HANDLE", "createSlotOnFace: invalid target", 0};
        return false;
    }
    FaceInfoData finfo;
    MappedError ferr;
    Vec3 normal = {0.0, 0.0, 1.0};
    if (GetFaceInfo(const_cast<SmBrep*>(target), faceId, finfo, ferr)) {
        normal = finfo.hasPlane ? SolNorm(finfo.planeNormal) : SolNorm(finfo.normalAtCentroid);
    }
    const Vec3 center = p1;
    const Vec3 yDir = SolSub(p2, p1);
    const double halfLen = SolLen(yDir);
    const double slotLen = std::max(1.0e-4, halfLen * 2.0);
    const double slotWidth = std::max(1.0e-4, width);
    const double slotDepth = std::max(1.0e-4, depth);
    const Vec3 yAxis = halfLen > 1.0e-9 ? SolNorm(yDir) : Vec3{0.0, 1.0, 0.0};
    const Vec3 xAxis = SolNorm(SolCross(yAxis, normal), {1.0, 0.0, 0.0});

    const double overlap = 1.0e-3;
    const Vec3 rectCenter = SolAdd(center, SolScale(normal, overlap));
    SmCurve* rectCurve = nullptr;
    if (!CreateRectangleCurve(rectCenter, normal, xAxis, slotWidth, slotLen, rectCurve, outError)) {
        return false;
    }
    ScopedCurve rectGuard(rectCurve);

    SolidOpResult extRes;
    if (!ExtrudeOp(rectCurve, nullptr, SolScale(normal, -1.0), slotDepth + overlap, 0.0, 0.0, true, extRes, outError, 0) || extRes.brep == nullptr) {
        return false;
    }
    ScopedBrep extGuard(extRes.brep);

    SolidOpResult subRes;
    if (!BooleanOp(BooleanOpKind::Subtract, target, {extRes.brep}, subRes, outError) || subRes.brep == nullptr) {
        return false;
    }
    SmBrep* current = subRes.brep;

    if (floorRadius > 1.0e-6) {
        const double effRadius = std::min({floorRadius, slotWidth * 0.45, slotDepth * 0.45});
        if (effRadius > 1.0e-6) {
            std::vector<uint32_t> floorEdgeIds;
            SmTArray<SmEdge*> edges;
            current->GetEdges(edges);
            for (ULONG ei = 0; ei < edges.GetSize(); ++ei) {
                SmEdge* edge = edges[ei];
                if (edge == nullptr) continue;
                const uint32_t eid = GetTopologyId(edge);
                if (eid == 0) continue;
                EdgeInfoData einfo;
                if (!GetEdgeInfo(current, eid, einfo, ferr)) continue;
                const double ds = -SolDot(SolSub(einfo.startPoint, center), normal);
                const double de = -SolDot(SolSub(einfo.endPoint, center), normal);
                if (std::abs(ds - slotDepth) < 1.0e-3 && std::abs(de - slotDepth) < 1.0e-3) {
                    const double xs = SolDot(SolSub(einfo.startPoint, center), xAxis);
                    const Vec3 dir = SolSub(einfo.endPoint, einfo.startPoint);
                    if (std::abs(std::abs(xs) - slotWidth * 0.5) < 1.0e-3 &&
                        SolLen(dir) > 1.0e-4 &&
                        std::abs(SolDot(SolNorm(dir), yAxis)) > 0.99) {
                        floorEdgeIds.push_back(eid);
                    }
                }
            }
            if (!floorEdgeIds.empty()) {
                SolidOpResult filRes;
                if (FilletEdgesOp(current, floorEdgeIds, effRadius, 0, 0, 0.5, filRes, ferr) && filRes.brep != nullptr) {
                    delete current;
                    current = filRes.brep;
                }
            }
        }
    }
    outResult = {current, subRes.changes};
    return true;
}

bool SymmetryMirrorSolidOp(
    const SmBrep* source,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    double offset,
    bool clipHalfSpace,
    bool unionResult,
    std::vector<SolidOpResult>& outResults,
    MappedError& outError
) {
    outResults.clear();
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "symmetryMirrorSolid: invalid source", 0};
        return false;
    }
    const Vec3 n = SolNorm(planeNormal);
    const Vec3 effOrigin = SolAdd(planeOrigin, SolScale(n, offset));

    SmBrep* baseSolid = nullptr;
    if (clipHalfSpace) {
        std::string cls;
        MappedError cerr;
        if (ClassifyBrepAgainstPlaneOp(source, effOrigin, n, 1.0e-4, cls, cerr) && cls == "spanning") {
            SolidOpResult cutRes;
            // SmPlaneCutter removes the +normal side and retains the -normal side,
            // so pass -n to retain the +n (keepNormal) half-space.
            if (CutBrepByPlaneOp(source, effOrigin, SolScale(n, -1.0), cutRes, cerr, true) && cutRes.brep != nullptr) {
                baseSolid = cutRes.brep;
            }
        }
    }
    if (baseSolid == nullptr) {
        if (!CloneBrep(source, baseSolid, outError)) return false;
    }

    SolidOpResult mirRes;
    if (!MirrorBrepOp(baseSolid, effOrigin, n, mirRes, outError) || mirRes.brep == nullptr) {
        delete baseSolid;
        return false;
    }

    if (!clipHalfSpace && !unionResult) {
        delete baseSolid;
        outResults.push_back(std::move(mirRes));
        return true;
    }
    if (!unionResult) {
        outResults.push_back({baseSolid, {}});
        outResults.push_back(std::move(mirRes));
        return true;
    }

    SolidOpResult unionRes;
    MappedError uerr;
    if (BooleanOp(BooleanOpKind::Union, baseSolid, {mirRes.brep}, unionRes, uerr) && unionRes.brep != nullptr) {
        delete baseSolid;
        delete mirRes.brep;
        outResults.push_back(std::move(unionRes));
        return true;
    }
    // Fallback to returning both halves if union fails
    outResults.push_back({baseSolid, {}});
    outResults.push_back(std::move(mirRes));
    return true;
}

}  // namespace crane::smlib
