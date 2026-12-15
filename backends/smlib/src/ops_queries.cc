#include "ops_queries.h"

#include "topology_id.h"
#include "ops_curves.h"
#include "ownership_guard.h"

#include <SmApiCurves.h>
#include <SmApiIntersectors.h>
#include <SmApiQueries.h>
#include <SmAxis2Placement.h>
#include <SmBrep.h>
#include <SmBSplineCurve.h>
#include <SmBSplineSurface.h>
#include <SmCircle.h>
#include <SmCone.h>
#include <SmCurve.h>
#include <SmCylinder.h>
#include <SmEdge.h>
#include <SmEllipse.h>
#include <SmFace.h>
#include <SmFaceuse.h>
#include <SmLine.h>
#include <SmPlane.h>
#include <SmPointClass.h>
#include <SmRegion.h>
#include <SmShell.h>
#include <SmSphere.h>
#include <SmSurface.h>
#include <SmTol.h>
#include <SmTorus.h>
#include <SmVertex.h>

#include <algorithm>
#include <cmath>

namespace crane::smlib {

namespace {

std::string ClassifySurfaceType(const SmSurface* surf) {
    if (surf == nullptr) return "other";
    if (surf->IsKindOf(SmPlane_TYPE)) return "plane";
    if (surf->IsKindOf(SmCylinder_TYPE)) return "cylinder";
    if (surf->IsKindOf(SmCone_TYPE)) return "cone";
    if (surf->IsKindOf(SmSphere_TYPE)) return "sphere";
    if (surf->IsKindOf(SmTorus_TYPE)) return "torus";
    if (surf->IsKindOf(SmBSplineSurface_TYPE)) return "nurbs";
    return "other";
}

std::string ClassifyCurveType(const SmCurve* curve, bool isClosed) {
    if (curve == nullptr) return "other";
    if (curve->IsKindOf(SmLine_TYPE)) return "line";
    if (curve->IsKindOf(SmCircle_TYPE)) return isClosed ? "circle" : "arc";
    if (curve->IsKindOf(SmEllipse_TYPE)) return "ellipse";
    if (curve->IsKindOf(SmBSplineCurve_TYPE)) return "nurbs";
    return "other";
}

double Dist3(const Vec3& a, const Vec3& b) {
    const double dx = a[0] - b[0];
    const double dy = a[1] - b[1];
    const double dz = a[2] - b[2];
    return std::sqrt(dx * dx + dy * dy + dz * dz);
}

}  // namespace

double GetFaceOutwardNormalSign(const SmFace* face) {
    if (face == nullptr) return 1.0;
    SmFaceuse* fu1 = nullptr;
    SmFaceuse* fu2 = nullptr;
    face->GetFaceuses(fu1, fu2);
    if (fu1 != nullptr && fu1->GetRegion() != nullptr && fu1->GetRegion()->IsInfiniteRegion()) {
        return (fu1->GetOrientation() == SM_OT_SAME) ? 1.0 : -1.0;
    }
    if (fu2 != nullptr && fu2->GetRegion() != nullptr && fu2->GetRegion()->IsInfiniteRegion()) {
        return (fu2->GetOrientation() == SM_OT_SAME) ? 1.0 : -1.0;
    }
    return 1.0;
}

bool GetBoundingBox(
    const SmBrep* brep,
    BoundingBox3& outBox,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "getBoundingBox: invalid handle", 0};
        return false;
    }
    SmPoint3d minPt;
    SmPoint3d maxPt;
    SmApiStatus status = SmApiBrepBoundingBox(brep, FALSE, minPt, maxPt);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "getBoundingBox");
        return false;
    }
    outBox = {minPt[0], minPt[1], minPt[2], maxPt[0], maxPt[1], maxPt[2]};
    return true;
}

bool ComputeMassProperties(
    SmBrep* brep,
    MassPropertiesData& outProps,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "computeMassProperties: invalid handle", 0};
        return false;
    }

    SmTArray<SmFace*> faces;
    SmTArray<SmEdge*> edges;
    SmTArray<SmVertex*> vertices;
    SmTArray<SmShell*> shells;
    brep->GetFaces(faces);
    brep->GetEdges(edges);
    brep->GetVertices(vertices);
    brep->GetShells(shells);

    outProps.faceCount = static_cast<uint32_t>(faces.GetSize());
    outProps.edgeCount = static_cast<uint32_t>(edges.GetSize());
    outProps.vertexCount = static_cast<uint32_t>(vertices.GetSize());
    outProps.shellCount = static_cast<uint32_t>(shells.GetSize());

    if (!GetBoundingBox(brep, outProps.boundingBox, outError)) {
        return false;
    }

    SmBoolean isManifold = FALSE;
    SmApiStatus manifoldStatus = SmApiBrepIsManifoldSolid(brep, isManifold);
    outProps.isManifold = (manifoldStatus == SM_SUCCESS && isManifold == TRUE);

    long solidCount = 0;
    long voidCount = 0;
    SmApiStatus censusStatus = SmApiBrepMaterialCensus(brep, solidCount, voidCount);
    outProps.isClosed = (censusStatus == SM_SUCCESS && solidCount > 0) || outProps.isManifold;

    if (outProps.isManifold) {
        double area = 0.0;
        double volume = 0.0;
        double mass = 0.0;
        SmPoint3d centroid;
        SmVector3d moments;
        SmVector3d products;
        SmApiStatus status = SmApiBrepComputeMassProperties(
            brep,
            1.0e-5,
            1.0,
            SmPoint3d(0.0, 0.0, 0.0),
            area,
            volume,
            mass,
            centroid,
            moments,
            products
        );
        if (status != SM_SUCCESS) {
            outError = MapSmStatus(status, "computeMassProperties");
            return false;
        }
        outProps.volume = std::abs(volume);
        outProps.surfaceArea = std::abs(area);
        outProps.centroid = {centroid[0], centroid[1], centroid[2]};
    } else {
        double area = 0.0;
        SmApiStatus areaStatus = SmApiBrepComputeArea(brep, 1.0e-5, area);
        if (areaStatus != SM_SUCCESS) {
            outError = MapSmStatus(areaStatus, "computeMassProperties");
            return false;
        }
        outProps.volume = 0.0;
        outProps.surfaceArea = std::abs(area);
        outProps.centroid = {
            0.5 * (outProps.boundingBox[0] + outProps.boundingBox[3]),
            0.5 * (outProps.boundingBox[1] + outProps.boundingBox[4]),
            0.5 * (outProps.boundingBox[2] + outProps.boundingBox[5]),
        };
    }
    return true;
}

bool GetFaceInfo(
    SmBrep* brep,
    uint32_t faceId,
    FaceInfoData& outInfo,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "getFaceInfo: invalid handle", 0};
        return false;
    }
    SmFace* face = FindFaceByTopologyId(brep, faceId);
    if (face == nullptr) {
        outError = {"INVALID_INPUT", "getFaceInfo: faceId not found", 0};
        return false;
    }

    outInfo.faceId = faceId;
    SmSurface* surf = face->GetSurface();
    outInfo.surfaceType = ClassifySurfaceType(surf);

    double area = 0.0;
    SmPoint3d centroid;
    SmApiStatus status = SmApiFaceComputeCentroid(face, 1.0e-5, area, centroid);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "getFaceInfo");
        return false;
    }
    outInfo.area = std::abs(area);
    outInfo.centroid = {centroid[0], centroid[1], centroid[2]};

    double sign = GetFaceOutwardNormalSign(face);
    SmVector3d normal(0.0, 0.0, 1.0);
    if (surf != nullptr) {
        SmPoint3d closest;
        SmTArray<SmPoint2d> uvs;
        double dist = 0.0;
        if (SmApiSurfaceClosestPoint(surf, centroid, closest, uvs, dist) == SM_SUCCESS &&
            uvs.GetSize() > 0) {
            SmVector3d evalNormal;
            if (surf->EvaluateNormal(uvs[0], TRUE, TRUE, evalNormal) == SM_SUCCESS) {
                normal = evalNormal * sign;
            }
        }
        double nLen = std::sqrt(normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]);
        if (nLen > 1.0e-12) {
            normal = normal * (1.0 / nLen);
        }
        outInfo.normalAtCentroid = {normal[0], normal[1], normal[2]};

        outInfo.isPlanar = (surf->IsKindOf(SmPlane_TYPE) == TRUE) || (surf->IsPlanar() == TRUE);
        if (outInfo.isPlanar) {
            outInfo.hasPlane = true;
            if (surf->IsKindOf(SmPlane_TYPE)) {
                auto* plane = static_cast<SmPlane*>(surf);
                SmPoint3d origin;
                SmVector3d planeNorm;
                plane->IsPlanar(SM_EFF_ZERO, &origin, &planeNorm);
                planeNorm = planeNorm * sign;
                outInfo.planeOrigin = {origin[0], origin[1], origin[2]};
                outInfo.planeNormal = {planeNorm[0], planeNorm[1], planeNorm[2]};
            } else {
                outInfo.planeOrigin = outInfo.centroid;
                outInfo.planeNormal = outInfo.normalAtCentroid;
            }
        }
    }

    SmTArray<SmEdge*> adjEdges;
    face->GetEdges(adjEdges);
    outInfo.adjacentEdgeIds.clear();
    outInfo.adjacentEdgeIds.reserve(adjEdges.GetSize());
    for (ULONG i = 0; i < adjEdges.GetSize(); ++i) {
        uint32_t eid = GetTopologyId(adjEdges[i]);
        if (eid != 0 &&
            std::find(outInfo.adjacentEdgeIds.begin(), outInfo.adjacentEdgeIds.end(), eid) ==
                outInfo.adjacentEdgeIds.end()) {
            outInfo.adjacentEdgeIds.push_back(eid);
        }
    }
    return true;
}

bool GetEdgeInfo(
    SmBrep* brep,
    uint32_t edgeId,
    EdgeInfoData& outInfo,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "getEdgeInfo: invalid handle", 0};
        return false;
    }
    SmEdge* edge = FindEdgeByTopologyId(brep, edgeId);
    if (edge == nullptr) {
        outError = {"INVALID_INPUT", "getEdgeInfo: edgeId not found", 0};
        return false;
    }

    outInfo.edgeId = edgeId;
    outInfo.isClosed = (edge->IsClosed() == TRUE);
    SmCurve* curve = edge->GetCurve();
    outInfo.curveType = ClassifyCurveType(curve, outInfo.isClosed);

    double length = 0.0;
    SmApiStatus status = SmApiEdgeComputeLength(edge, 1.0e-5, length);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "getEdgeInfo");
        return false;
    }
    outInfo.length = std::abs(length);

    double tMin = 0.0;
    double tMax = 1.0;
    if (SmApiEdgeParameterRange(edge, tMin, tMax) == SM_SUCCESS && curve != nullptr) {
        SmPoint3d pStart;
        SmPoint3d pEnd;
        SmPoint3d pMid;
        if (curve->EvaluatePoint(tMin, pStart) == SM_SUCCESS) {
            outInfo.startPoint = {pStart[0], pStart[1], pStart[2]};
        }
        if (curve->EvaluatePoint(tMax, pEnd) == SM_SUCCESS) {
            outInfo.endPoint = {pEnd[0], pEnd[1], pEnd[2]};
        }
        if (curve->EvaluatePoint(0.5 * (tMin + tMax), pMid) == SM_SUCCESS) {
            outInfo.midpoint = {pMid[0], pMid[1], pMid[2]};
        }
    } else {
        SmVertex* vStart = edge->GetStartVertex();
        SmVertex* vEnd = edge->GetEndVertex();
        if (vStart != nullptr) {
            SmPoint3d p;
            if (SmApiVertexGetPoint(vStart, p) == SM_SUCCESS) {
                outInfo.startPoint = {p[0], p[1], p[2]};
            }
        }
        if (vEnd != nullptr) {
            SmPoint3d p;
            if (SmApiVertexGetPoint(vEnd, p) == SM_SUCCESS) {
                outInfo.endPoint = {p[0], p[1], p[2]};
            }
        }
        outInfo.midpoint = {
            0.5 * (outInfo.startPoint[0] + outInfo.endPoint[0]),
            0.5 * (outInfo.startPoint[1] + outInfo.endPoint[1]),
            0.5 * (outInfo.startPoint[2] + outInfo.endPoint[2]),
        };
    }

    SmTArray<SmFace*> adjFaces;
    edge->GetFaces(adjFaces);
    outInfo.adjacentFaceIds.clear();
    outInfo.adjacentFaceIds.reserve(adjFaces.GetSize());
    for (ULONG i = 0; i < adjFaces.GetSize(); ++i) {
        uint32_t fid = GetTopologyId(adjFaces[i]);
        if (fid != 0 &&
            std::find(outInfo.adjacentFaceIds.begin(), outInfo.adjacentFaceIds.end(), fid) ==
                outInfo.adjacentFaceIds.end()) {
            outInfo.adjacentFaceIds.push_back(fid);
        }
    }
    return true;
}

bool ClosestPointOnCurveOp(
    const SmCurve* curve,
    const Vec3& queryPoint,
    bool clampToRange,
    double rangeMin,
    double rangeMax,
    ClosestPointData& outResult,
    MappedError& outError
) {
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "closestPointOnCurve: invalid curve handle", 0};
        return false;
    }

    SmPoint3d qPt(queryPoint[0], queryPoint[1], queryPoint[2]);
    SmPoint3d closest;
    double param = 0.0;
    double dist = 0.0;

    SmApiStatus status = SmApiCurveClosestPoint(curve, qPt, closest, param, dist);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "closestPointOnCurve");
        return false;
    }

    if (clampToRange && rangeMax >= rangeMin) {
        if (param < rangeMin || param > rangeMax) {
            SmPoint3d pMin, pMax;
            double dMin = 1.0e300;
            double dMax = 1.0e300;
            if (curve->EvaluatePoint(rangeMin, pMin) == SM_SUCCESS) {
                dMin = Dist3(queryPoint, {pMin[0], pMin[1], pMin[2]});
            }
            if (curve->EvaluatePoint(rangeMax, pMax) == SM_SUCCESS) {
                dMax = Dist3(queryPoint, {pMax[0], pMax[1], pMax[2]});
            }
            if (dMin <= dMax) {
                param = rangeMin;
                closest = pMin;
                dist = dMin;
            } else {
                param = rangeMax;
                closest = pMax;
                dist = dMax;
            }
        }
    }

    outResult.point = {closest[0], closest[1], closest[2]};
    outResult.distance = std::abs(dist);
    outResult.parameterU = param;
    outResult.hasParameterV = false;
    outResult.hasNormal = false;

    SmVector3d evalPt;
    SmVector3d deriv1;
    SmVector3d* pEvalPt = &evalPt;
    SmVector3d* pDeriv1 = &deriv1;
    SmVector3d* pDeriv2 = nullptr;
    if (SmApiEvaluateCurve(curve, param, pEvalPt, pDeriv1, pDeriv2) == SM_SUCCESS) {
        const double len = std::sqrt(deriv1[0] * deriv1[0] + deriv1[1] * deriv1[1] + deriv1[2] * deriv1[2]);
        if (len > 1.0e-12) {
            outResult.hasTangent = true;
            outResult.tangent = {deriv1[0] / len, deriv1[1] / len, deriv1[2] / len};
        }
    }
    return true;
}

bool ClosestPointOnEdgeOp(
    SmBrep* brep,
    uint32_t edgeId,
    const Vec3& queryPoint,
    ClosestPointData& outResult,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "closestPointOnCurve: invalid brep handle", 0};
        return false;
    }
    SmEdge* edge = FindEdgeByTopologyId(brep, edgeId);
    if (edge == nullptr) {
        outError = {"INVALID_INPUT", "closestPointOnCurve: edgeId not found", 0};
        return false;
    }
    SmCurve* curve = edge->GetCurve();
    if (curve == nullptr) {
        outError = {"INTERNAL_ERROR", "closestPointOnCurve: edge has no 3D curve", 0};
        return false;
    }

    double tMin = 0.0;
    double tMax = 1.0;
    bool hasRange = (SmApiEdgeParameterRange(edge, tMin, tMax) == SM_SUCCESS);
    return ClosestPointOnCurveOp(curve, queryPoint, hasRange, tMin, tMax, outResult, outError);
}

bool ClosestPointOnFaceOp(
    SmBrep* brep,
    uint32_t faceId,
    const Vec3& queryPoint,
    ClosestPointData& outResult,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "closestPointOnFace: invalid brep handle", 0};
        return false;
    }
    SmFace* face = FindFaceByTopologyId(brep, faceId);
    if (face == nullptr) {
        outError = {"INVALID_INPUT", "closestPointOnFace: faceId not found", 0};
        return false;
    }
    SmSurface* surf = face->GetSurface();
    if (surf == nullptr) {
        outError = {"INTERNAL_ERROR", "closestPointOnFace: face has no surface", 0};
        return false;
    }

    SmPoint3d qPt(queryPoint[0], queryPoint[1], queryPoint[2]);
    SmPoint3d closest;
    SmTArray<SmPoint2d> uvs;
    double dist = 0.0;

    SmApiStatus status = SmApiSurfaceClosestPoint(surf, qPt, closest, uvs, dist);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "closestPointOnFace");
        return false;
    }

    outResult.point = {closest[0], closest[1], closest[2]};
    outResult.distance = std::abs(dist);
    outResult.hasTangent = false;

    if (uvs.GetSize() > 0) {
        outResult.parameterU = uvs[0][0];
        outResult.hasParameterV = true;
        outResult.parameterV = uvs[0][1];

        SmVector3d evalNormal;
        if (surf->EvaluateNormal(uvs[0], TRUE, TRUE, evalNormal) == SM_SUCCESS) {
            const double sign = GetFaceOutwardNormalSign(face);
            evalNormal = evalNormal * sign;
            const double nLen = std::sqrt(
                evalNormal[0] * evalNormal[0] +
                evalNormal[1] * evalNormal[1] +
                evalNormal[2] * evalNormal[2]
            );
            if (nLen > 1.0e-12) {
                outResult.hasNormal = true;
                outResult.normal = {
                    evalNormal[0] / nLen,
                    evalNormal[1] / nLen,
                    evalNormal[2] / nLen,
                };
            }
        }
    }
    return true;
}

bool IntersectCurvesOp(
    SmCurve* curveA,
    SmCurve* curveB,
    double tolerance,
    std::vector<CurveIntersectionData>& outPoints,
    MappedError& outError
) {
    if (curveA == nullptr || curveB == nullptr) {
        outError = {"INVALID_HANDLE", "intersectCurves: invalid curve handle", 0};
        return false;
    }
    const double dedupTol = (tolerance > 0.0) ? tolerance : 1.0e-5;

    SmTArray<SmPoint3d> pts;
    SmTArray<double> paramsA;
    SmTArray<double> paramsB;
    SmApiStatus status = SmApiIntersectCurves(curveA, curveB, &pts, &paramsA, &paramsB);
    outPoints.clear();

    // Per SmApiIntersectors.h: no intersections returns SM_ERR with empty arrays.
    if (status != SM_SUCCESS && pts.GetSize() == 0) {
        if (status == SM_ERR) {
            return true;
        }
        outError = MapSmStatus(status, "intersectCurves");
        return false;
    }

    const ULONG count = pts.GetSize();
    outPoints.reserve(count);
    for (ULONG i = 0; i < count; ++i) {
        Vec3 pt = {pts[i][0], pts[i][1], pts[i][2]};
        double pA = (i < paramsA.GetSize()) ? paramsA[i] : 0.0;
        double pB = (i < paramsB.GetSize()) ? paramsB[i] : 0.0;

        bool duplicate = false;
        for (const auto& existing : outPoints) {
            if (Dist3(existing.point, pt) <= dedupTol) {
                duplicate = true;
                break;
            }
        }
        if (!duplicate) {
            outPoints.push_back({pt, pA, pB});
        }
    }
    return true;
}

bool IntersectCurveBrepOp(
    SmCurve* curve,
    SmBrep* brep,
    double tolerance,
    std::vector<Vec3>& outPoints,
    MappedError& outError
) {
    if (curve == nullptr || brep == nullptr) {
        outError = {"INVALID_HANDLE", "intersectCurveBrep: invalid handle", 0};
        return false;
    }
    const double dedupTol = (tolerance > 0.0) ? tolerance : 1.0e-5;

    SmTArray<SmCurve*> overlapCurves;
    SmTArray<SmPoint3d> pts;
    SmApiStatus status = SmApiIntersectCurveBrep(curve, brep, overlapCurves, pts);

    // Release caller-owned overlap curves returned by SMLib.
    for (ULONG i = 0; i < overlapCurves.GetSize(); ++i) {
        delete overlapCurves[i];
    }

    outPoints.clear();
    if (status != SM_SUCCESS && pts.GetSize() == 0) {
        if (status == SM_ERR) {
            return true;
        }
        outError = MapSmStatus(status, "intersectCurveBrep");
        return false;
    }

    outPoints.reserve(pts.GetSize());
    for (ULONG i = 0; i < pts.GetSize(); ++i) {
        Vec3 pt = {pts[i][0], pts[i][1], pts[i][2]};
        bool duplicate = false;
        for (const auto& existing : outPoints) {
            if (Dist3(existing, pt) <= dedupTol) {
                duplicate = true;
                break;
            }
        }
        if (!duplicate) {
            outPoints.push_back(pt);
        }
    }
    return true;
}

bool ClassifyPointInSolidOp(
    const SmBrep* brep,
    const Vec3& queryPoint,
    std::string& outClassification,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "classifyPointInSolid: invalid brep handle", 0};
        return false;
    }

    SmPoint3d qPt(queryPoint[0], queryPoint[1], queryPoint[2]);

    // Check boundary proximity first for reliable 'on_boundary' detection.
    SmPoint3d closest;
    double dist = 0.0;
    if (SmApiBrepClosestPoint(brep, qPt, closest, dist) == SM_SUCCESS) {
        if (std::abs(dist) <= 1.0e-5) {
            outClassification = "on_boundary";
            return true;
        }
    }

    SmPointClassification pc(SM_USE_DEFAULT);
    SmStatus st = brep->Point3DClassify(qPt, SM_USE_DEFAULT, TRUE, pc);
    if (st != SM_SUCCESS) {
        outError = MapSmStatus(st, "classifyPointInSolid");
        return false;
    }

    const SmPointClassificationType pClass = pc.GetPointClass();
    if (pClass == SM_PC_FACE || pClass == SM_PC_EDGE || pClass == SM_PC_VERTEX) {
        outClassification = "on_boundary";
        return true;
    }
    if (pClass == SM_PC_REGION) {
        auto* region = static_cast<SmRegion*>(pc.GetObject());
        if (region != nullptr && !region->IsInfiniteRegion()) {
            outClassification = "inside";
            return true;
        }
        outClassification = "outside";
        return true;
    }

    outClassification = "outside";
    return true;
}


bool GetCurveCanonicalInfoOp(
    const SmCurve* curve,
    bool hasRange,
    double rangeMin,
    double rangeMax,
    CurveCanonicalInfoData& outInfo,
    MappedError& outError
) {
    outInfo = CurveCanonicalInfoData{};
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "getCurveCanonicalInfo: invalid curve handle", 0};
        return false;
    }

    SmExtent1d natIvl = curve->GetNaturalInterval();
    double tMin = hasRange ? rangeMin : natIvl.GetMin();
    double tMax = hasRange ? rangeMax : natIvl.GetMax();
    if (!std::isfinite(tMin) || !std::isfinite(tMax) || tMax < tMin) {
        tMin = natIvl.GetMin();
        tMax = natIvl.GetMax();
    }
    SmExtent1d ivl(tMin, tMax);

    double exactLength = 0.0;
    if (curve->Length(ivl, 1.0e-6, exactLength) != SM_SUCCESS || !std::isfinite(exactLength)) {
        exactLength = curve->ApproximateLength(ivl, 64);
    }
    outInfo.length = std::abs(exactLength);
    outInfo.isClosed = (curve->IsClosed(ivl, 1.0e-5) == TRUE);

    SmPoint3d pStart, pEnd, pMid;
    if (curve->EvaluatePoint(tMin, pStart) == SM_SUCCESS) {
        outInfo.startPoint = {pStart[0], pStart[1], pStart[2]};
    }
    if (curve->EvaluatePoint(tMax, pEnd) == SM_SUCCESS) {
        outInfo.endPoint = {pEnd[0], pEnd[1], pEnd[2]};
    }
    if (curve->EvaluatePoint(0.5 * (tMin + tMax), pMid) == SM_SUCCESS) {
        outInfo.midpoint = {pMid[0], pMid[1], pMid[2]};
    }

    SmPoint3d plPt;
    SmVector3d plNorm;
    if (curve->IsPlanar(1.0e-4, &plPt, &plNorm) == TRUE) {
        outInfo.isPlanar = true;
        outInfo.hasPlane = true;
        outInfo.planeOrigin = {plPt[0], plPt[1], plPt[2]};
        double nLen = std::sqrt(plNorm[0] * plNorm[0] + plNorm[1] * plNorm[1] + plNorm[2] * plNorm[2]);
        if (nLen > 1.0e-12) {
            outInfo.planeNormal = {plNorm[0] / nLen, plNorm[1] / nLen, plNorm[2] / nLen};
        }
    }

    constexpr double kDegToRad = 3.14159265358979323846 / 180.0;

    // 1. Exact analytic SmLine or linear test
    if (curve->IsKindOf(SmLine_TYPE)) {
        outInfo.curveType = "line";
        return true;
    }

    // 2. Exact analytic SmCircle
    if (curve->IsKindOf(SmCircle_TYPE)) {
        auto* circle = static_cast<const SmCircle*>(curve);
        SmAxis2Placement pos = circle->GetPosition();
        SmPoint3d c = pos.GetOrigin();
        SmVector3d x = pos.GetXAxis();
        SmVector3d z = pos.GetZAxis();
        outInfo.curveType = outInfo.isClosed ? "circle" : "arc";
        outInfo.hasCenter = true;
        outInfo.center = {c[0], c[1], c[2]};
        outInfo.xAxis = {x[0], x[1], x[2]};
        outInfo.normal = {z[0], z[1], z[2]};
        outInfo.radius = circle->GetRadius();
        outInfo.majorRadius = outInfo.radius;
        outInfo.minorRadius = outInfo.radius;
        outInfo.startAngleRad = circle->GetStartAngleDeg() * kDegToRad;
        outInfo.endAngleRad = circle->GetEndAngleDeg() * kDegToRad;
        return true;
    }

    // 3. Exact analytic SmEllipse
    if (curve->IsKindOf(SmEllipse_TYPE)) {
        auto* ell = static_cast<const SmEllipse*>(curve);
        SmAxis2Placement pos;
        double r1 = 0.0, r2 = 0.0;
        SmExtent1d dom;
        if (ell->GetCanonical(pos, r1, r2, &dom) == SM_SUCCESS) {
            SmPoint3d c = pos.GetOrigin();
            SmVector3d x = pos.GetXAxis();
            SmVector3d z = pos.GetZAxis();
            bool isCirc = std::abs(r1 - r2) <= 1.0e-6 * std::max(1.0, std::max(r1, r2));
            outInfo.curveType = isCirc ? (outInfo.isClosed ? "circle" : "arc") : "ellipse";
            outInfo.hasCenter = true;
            outInfo.center = {c[0], c[1], c[2]};
            outInfo.xAxis = {x[0], x[1], x[2]};
            outInfo.normal = {z[0], z[1], z[2]};
            outInfo.radius = 0.5 * (r1 + r2);
            outInfo.majorRadius = std::max(r1, r2);
            outInfo.minorRadius = std::min(r1, r2);
            outInfo.startAngleRad = dom.GetMin() * kDegToRad;
            outInfo.endAngleRad = dom.GetMax() * kDegToRad;
            return true;
        }
    }

    // 4. Native SMLib arc/circle recognition on NURBS curves (e.g. SmApiCreateCircle / SmApiCreateArc / BRep edges)
    SmAxis2Placement arcFrame;
    double arcRadius = 0.0;
    double startDeg = 0.0;
    double endDeg = 0.0;
    if (curve->IsArc(16, 1.0e-4, arcFrame, arcRadius, startDeg, endDeg) == TRUE && arcRadius > 1.0e-9) {
        SmPoint3d c = arcFrame.GetOrigin();
        SmVector3d x = arcFrame.GetXAxis();
        SmVector3d z = arcFrame.GetZAxis();
        double sweepDeg = std::abs(endDeg - startDeg);
        bool fullCircle = outInfo.isClosed || sweepDeg >= 359.99;
        outInfo.curveType = fullCircle ? "circle" : "arc";
        outInfo.hasCenter = true;
        outInfo.center = {c[0], c[1], c[2]};
        outInfo.xAxis = {x[0], x[1], x[2]};
        outInfo.normal = {z[0], z[1], z[2]};
        outInfo.radius = arcRadius;
        outInfo.majorRadius = arcRadius;
        outInfo.minorRadius = arcRadius;
        outInfo.startAngleRad = startDeg * kDegToRad;
        outInfo.endAngleRad = endDeg * kDegToRad;
        return true;
    }

    // 5. Native SMLib linear recognition on degree-1 / NURBS segments
    if (curve->IsLinear(1.0e-5) == TRUE) {
        outInfo.curveType = "line";
        return true;
    }

    outInfo.curveType = ClassifyCurveType(curve, outInfo.isClosed);
    return true;
}

bool GetEdgeCanonicalInfoOp(
    SmBrep* brep,
    uint32_t edgeId,
    CurveCanonicalInfoData& outInfo,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "getCurveCanonicalInfo: invalid brep handle", 0};
        return false;
    }
    SmEdge* edge = FindEdgeByTopologyId(brep, edgeId);
    if (edge == nullptr) {
        outError = {"INVALID_INPUT", "getCurveCanonicalInfo: edgeId not found", 0, {edgeId}};
        return false;
    }
    SmCurve* curve = edge->GetCurve();
    if (curve == nullptr) {
        outError = {"DEGENERATE_GEOMETRY", "getCurveCanonicalInfo: edge has no 3D curve", 0, {edgeId}};
        return false;
    }
    double tMin = 0.0, tMax = 1.0;
    bool hasRange = (SmApiEdgeParameterRange(edge, tMin, tMax) == SM_SUCCESS);
    return GetCurveCanonicalInfoOp(curve, hasRange, tMin, tMax, outInfo, outError);
}

bool EvaluateCurveDerivativesOp(
    const SmCurve* curve,
    double t,
    bool normalized,
    bool hasRange,
    double rangeMin,
    double rangeMax,
    CurveDerivativesData& outData,
    MappedError& outError
) {
    outData = CurveDerivativesData{};
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "evaluateCurveDerivatives: invalid curve handle", 0};
        return false;
    }
    if (!std::isfinite(t)) {
        outError = {"INVALID_INPUT", "evaluateCurveDerivatives: t must be finite", 0};
        return false;
    }

    SmExtent1d natIvl = curve->GetNaturalInterval();
    double tMin = hasRange ? rangeMin : natIvl.GetMin();
    double tMax = hasRange ? rangeMax : natIvl.GetMax();
    if (!std::isfinite(tMin) || !std::isfinite(tMax) || tMax < tMin) {
        tMin = natIvl.GetMin();
        tMax = natIvl.GetMax();
    }

    double u = normalized ? (tMin + (tMax - tMin) * std::clamp(t, 0.0, 1.0))
                          : std::clamp(t, tMin, tMax);

    SmVector3d ptVal(0.0, 0.0, 0.0);
    SmVector3d d1Val(1.0, 0.0, 0.0);
    SmVector3d d2Val(0.0, 0.0, 0.0);
    SmVector3d* pPt = &ptVal;
    SmVector3d* pD1 = &d1Val;
    SmVector3d* pD2 = &d2Val;
    SmApiStatus status = SmApiEvaluateCurve(curve, u, pPt, pD1, pD2);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "evaluateCurveDerivatives");
        return false;
    }

    outData.parameter = u;
    outData.point = {ptVal[0], ptVal[1], ptVal[2]};
    outData.firstDerivative = {d1Val[0], d1Val[1], d1Val[2]};
    outData.secondDerivative = {d2Val[0], d2Val[1], d2Val[2]};

    double d1Len = std::sqrt(d1Val[0] * d1Val[0] + d1Val[1] * d1Val[1] + d1Val[2] * d1Val[2]);
    if (d1Len > 1.0e-12) {
        outData.tangent = {d1Val[0] / d1Len, d1Val[1] / d1Len, d1Val[2] / d1Len};
        // Cross product d1 x d2
        double cx = d1Val[1] * d2Val[2] - d1Val[2] * d2Val[1];
        double cy = d1Val[2] * d2Val[0] - d1Val[0] * d2Val[2];
        double cz = d1Val[0] * d2Val[1] - d1Val[1] * d2Val[0];
        double crossLen = std::sqrt(cx * cx + cy * cy + cz * cz);
        outData.curvature = crossLen / (d1Len * d1Len * d1Len);

        // Principal normal = normalize(d2 - (d2 . T) T)
        double d2DotT = d2Val[0] * outData.tangent[0] + d2Val[1] * outData.tangent[1] + d2Val[2] * outData.tangent[2];
        double nx = d2Val[0] - d2DotT * outData.tangent[0];
        double ny = d2Val[1] - d2DotT * outData.tangent[1];
        double nz = d2Val[2] - d2DotT * outData.tangent[2];
        double nLen = std::sqrt(nx * nx + ny * ny + nz * nz);
        if (nLen > 1.0e-12) {
            outData.normal = {nx / nLen, ny / nLen, nz / nLen};
        }
    }
    return true;
}

bool EvaluateEdgeDerivativesOp(
    SmBrep* brep,
    uint32_t edgeId,
    double t,
    bool normalized,
    CurveDerivativesData& outData,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "evaluateCurveDerivatives: invalid brep handle", 0};
        return false;
    }
    SmEdge* edge = FindEdgeByTopologyId(brep, edgeId);
    if (edge == nullptr) {
        outError = {"INVALID_INPUT", "evaluateCurveDerivatives: edgeId not found", 0, {edgeId}};
        return false;
    }
    SmCurve* curve = edge->GetCurve();
    if (curve == nullptr) {
        outError = {"DEGENERATE_GEOMETRY", "evaluateCurveDerivatives: edge has no 3D curve", 0, {edgeId}};
        return false;
    }
    double tMin = 0.0, tMax = 1.0;
    bool hasRange = (SmApiEdgeParameterRange(edge, tMin, tMax) == SM_SUCCESS);
    return EvaluateCurveDerivativesOp(curve, t, normalized, hasRange, tMin, tMax, outData, outError);
}


bool GetCurveBoundingBox(
    const SmCurve* curve,
    BoundingBox3& outBox,
    MappedError& outError
) {
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "getCurveBoundingBox: invalid curve handle", 0};
        return false;
    }
    SampledCurveData sampled;
    if (!SampleCurveOp(curve, 0.02, sampled, outError) || sampled.positions.size() < 3) {
        outError = {"INTERNAL_ERROR", "getCurveBoundingBox: failed to sample curve", 0};
        return false;
    }
    double minX = sampled.positions[0], maxX = sampled.positions[0];
    double minY = sampled.positions[1], maxY = sampled.positions[1];
    double minZ = sampled.positions[2], maxZ = sampled.positions[2];
    for (size_t i = 3; i + 2 < sampled.positions.size(); i += 3) {
        double x = sampled.positions[i];
        double y = sampled.positions[i + 1];
        double z = sampled.positions[i + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
    }
    outBox = {minX, minY, minZ, maxX, maxY, maxZ};
    return true;
}

bool IntersectLinesOp(
    const Vec3& originA,
    const Vec3& dirA,
    const Vec3& originB,
    const Vec3& dirB,
    double tolerance,
    bool& outHasHit,
    LineIntersectionData& outHit,
    MappedError& outError
) {
    outHasHit = false;
    const double lenA = std::sqrt(dirA[0]*dirA[0] + dirA[1]*dirA[1] + dirA[2]*dirA[2]);
    const double lenB = std::sqrt(dirB[0]*dirB[0] + dirB[1]*dirB[1] + dirB[2]*dirB[2]);
    if (lenA < 1.0e-12 || lenB < 1.0e-12) {
        outError = {"INVALID_INPUT", "intersectLines: direction vector must be non-zero", 0};
        return false;
    }
    const Vec3 d1 = {dirA[0]/lenA, dirA[1]/lenA, dirA[2]/lenA};
    const Vec3 d2 = {dirB[0]/lenB, dirB[1]/lenB, dirB[2]/lenB};
    const Vec3 w = {originA[0] - originB[0], originA[1] - originB[1], originA[2] - originB[2]};
    const double b = d1[0]*d2[0] + d1[1]*d2[1] + d1[2]*d2[2];
    const double denom = 1.0 - b * b;
    if (denom < 1.0e-10) {
        return true; // parallel or collinear
    }
    const double d = d1[0]*w[0] + d1[1]*w[1] + d1[2]*w[2];
    const double e = d2[0]*w[0] + d2[1]*w[1] + d2[2]*w[2];
    const double tA = (b * e - d) / denom;
    const double tB = (e - b * d) / denom;
    const Vec3 pA = {originA[0] + d1[0]*tA, originA[1] + d1[1]*tA, originA[2] + d1[2]*tA};
    const Vec3 pB = {originB[0] + d2[0]*tB, originB[1] + d2[1]*tB, originB[2] + d2[2]*tB};
    const double tol = tolerance > 0.0 ? tolerance : 1.0e-3;
    if (Dist3(pA, pB) > tol) {
        return true; // skew lines
    }
    outHasHit = true;
    outHit.point = {0.5 * (pA[0] + pB[0]), 0.5 * (pA[1] + pB[1]), 0.5 * (pA[2] + pB[2])};
    outHit.tA = tA;
    outHit.tB = tB;
    return true;
}

bool IntersectLineCurveOp(
    const Vec3& origin,
    const Vec3& direction,
    SmCurve* curve,
    double tolerance,
    std::vector<LineCurveIntersectionData>& outHits,
    MappedError& outError
) {
    outHits.clear();
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "intersectLineCurve: invalid curve handle", 0};
        return false;
    }
    const double len = std::sqrt(direction[0]*direction[0] + direction[1]*direction[1] + direction[2]*direction[2]);
    if (len < 1.0e-12) {
        outError = {"INVALID_INPUT", "intersectLineCurve: direction must be non-zero", 0};
        return false;
    }
    const Vec3 dir = {direction[0]/len, direction[1]/len, direction[2]/len};
    BoundingBox3 box;
    double extent = 1000.0;
    Vec3 center = origin;
    if (GetCurveBoundingBox(curve, box, outError)) {
        center = {0.5*(box[0]+box[3]), 0.5*(box[1]+box[4]), 0.5*(box[2]+box[5])};
        const double dx = box[3] - box[0], dy = box[4] - box[1], dz = box[5] - box[2];
        const double diag = std::sqrt(dx*dx + dy*dy + dz*dz);
        extent = std::max(diag * 2.0 + Dist3(origin, center) + 10.0, 100.0);
    }
    const double tCenter = (center[0]-origin[0])*dir[0] + (center[1]-origin[1])*dir[1] + (center[2]-origin[2])*dir[2];
    const Vec3 pStart = {origin[0] + dir[0]*(tCenter - extent), origin[1] + dir[1]*(tCenter - extent), origin[2] + dir[2]*(tCenter - extent)};
    const Vec3 pEnd   = {origin[0] + dir[0]*(tCenter + extent), origin[1] + dir[1]*(tCenter + extent), origin[2] + dir[2]*(tCenter + extent)};

    SmCurve* segCurve = nullptr;
    if (!CreateLineCurve(pStart, pEnd, segCurve, outError)) {
        return false;
    }
    ScopedCurve segGuard(segCurve);
    std::vector<CurveIntersectionData> rawHits;
    const double tol = tolerance > 0.0 ? tolerance : 1.0e-3;
    if (!IntersectCurvesOp(segCurve, curve, tol, rawHits, outError)) {
        return false;
    }
    for (const auto& h : rawHits) {
        const double tLine = (h.point[0]-origin[0])*dir[0] + (h.point[1]-origin[1])*dir[1] + (h.point[2]-origin[2])*dir[2];
        outHits.push_back({h.point, tLine, h.paramB});
    }
    return true;
}

bool IntersectPlanesOp(
    const Vec3& originA,
    const Vec3& normalA,
    const Vec3& originB,
    const Vec3& normalB,
    double tolerance,
    bool& outHasHit,
    PlaneIntersectionData& outLine,
    MappedError& outError
) {
    outHasHit = false;
    const double lenA = std::sqrt(normalA[0]*normalA[0] + normalA[1]*normalA[1] + normalA[2]*normalA[2]);
    const double lenB = std::sqrt(normalB[0]*normalB[0] + normalB[1]*normalB[1] + normalB[2]*normalB[2]);
    if (lenA < 1.0e-12 || lenB < 1.0e-12) {
        outError = {"INVALID_INPUT", "intersectPlanes: normal vector must be non-zero", 0};
        return false;
    }
    const Vec3 n1 = {normalA[0]/lenA, normalA[1]/lenA, normalA[2]/lenA};
    const Vec3 n2 = {normalB[0]/lenB, normalB[1]/lenB, normalB[2]/lenB};
    const Vec3 dir = {
        n1[1]*n2[2] - n1[2]*n2[1],
        n1[2]*n2[0] - n1[0]*n2[2],
        n1[0]*n2[1] - n1[1]*n2[0]
    };
    const double dirLen = std::sqrt(dir[0]*dir[0] + dir[1]*dir[1] + dir[2]*dir[2]);
    const double tol = tolerance > 0.0 ? tolerance : 1.0e-8;
    if (dirLen < tol) {
        return true; // parallel planes
    }
    const double d1 = n1[0]*originA[0] + n1[1]*originA[1] + n1[2]*originA[2];
    const double d2 = n2[0]*originB[0] + n2[1]*originB[1] + n2[2]*originB[2];
    const double n1DotN2 = n1[0]*n2[0] + n1[1]*n2[1] + n1[2]*n2[2];
    const double denom = 1.0 - n1DotN2 * n1DotN2;
    if (std::abs(denom) < 1.0e-12) {
        return true;
    }
    const double c1 = (d1 - d2 * n1DotN2) / denom;
    const double c2 = (d2 - d1 * n1DotN2) / denom;
    outHasHit = true;
    outLine.origin = {c1*n1[0] + c2*n2[0], c1*n1[1] + c2*n2[1], c1*n1[2] + c2*n2[2]};
    outLine.direction = {dir[0]/dirLen, dir[1]/dirLen, dir[2]/dirLen};
    return true;
}

bool ClassifyBrepAgainstPlaneOp(
    const SmBrep* brep,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    double tolerance,
    std::string& outClass,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "classifyBrepAgainstPlane: invalid brep handle", 0};
        return false;
    }
    const double len = std::sqrt(planeNormal[0]*planeNormal[0] + planeNormal[1]*planeNormal[1] + planeNormal[2]*planeNormal[2]);
    if (len < 1.0e-12) {
        outError = {"INVALID_INPUT", "classifyBrepAgainstPlane: planeNormal must be non-zero", 0};
        return false;
    }
    const Vec3 n = {planeNormal[0]/len, planeNormal[1]/len, planeNormal[2]/len};
    BoundingBox3 box;
    if (!GetBoundingBox(brep, box, outError)) {
        return false;
    }
    double minD = 1.0e300, maxD = -1.0e300;
    const double xs[2] = {box[0], box[3]};
    const double ys[2] = {box[1], box[4]};
    const double zs[2] = {box[2], box[5]};
    for (int ix = 0; ix < 2; ++ix) {
        for (int iy = 0; iy < 2; ++iy) {
            for (int iz = 0; iz < 2; ++iz) {
                const double d = (xs[ix] - planeOrigin[0])*n[0]
                               + (ys[iy] - planeOrigin[1])*n[1]
                               + (zs[iz] - planeOrigin[2])*n[2];
                if (d < minD) minD = d;
                if (d > maxD) maxD = d;
            }
        }
    }
    const double tol = tolerance > 0.0 ? tolerance : 1.0e-4;
    if (minD >= -tol) {
        outClass = "front";
    } else if (maxD <= tol) {
        outClass = "back";
    } else {
        outClass = "spanning";
    }
    return true;
}

bool GetCombinedBoundingBoxOp(
    const std::vector<const SmBrep*>& breps,
    const std::vector<const SmCurve*>& curves,
    BoundingBox3& outBox,
    Vec3& outCenter,
    Vec3& outSize,
    MappedError& outError
) {
    if (breps.empty() && curves.empty()) {
        outError = {"INVALID_INPUT", "getCombinedBoundingBox: at least one handle required", 0};
        return false;
    }
    bool initialized = false;
    BoundingBox3 acc = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
    auto mergeBox = [&](const BoundingBox3& b) {
        if (!initialized) {
            acc = b;
            initialized = true;
        } else {
            acc[0] = std::min(acc[0], b[0]);
            acc[1] = std::min(acc[1], b[1]);
            acc[2] = std::min(acc[2], b[2]);
            acc[3] = std::max(acc[3], b[3]);
            acc[4] = std::max(acc[4], b[4]);
            acc[5] = std::max(acc[5], b[5]);
        }
    };
    for (const SmBrep* b : breps) {
        BoundingBox3 box;
        if (GetBoundingBox(b, box, outError)) mergeBox(box);
    }
    for (const SmCurve* c : curves) {
        BoundingBox3 box;
        if (GetCurveBoundingBox(c, box, outError)) mergeBox(box);
    }
    if (!initialized) {
        outError = {"INTERNAL_ERROR", "getCombinedBoundingBox: failed to compute bounding box", 0};
        return false;
    }
    outBox = acc;
    outCenter = {0.5*(acc[0]+acc[3]), 0.5*(acc[1]+acc[4]), 0.5*(acc[2]+acc[5])};
    outSize = {acc[3]-acc[0], acc[4]-acc[1], acc[5]-acc[2]};
    return true;
}

}  // namespace crane::smlib
