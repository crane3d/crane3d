#include "ops_queries.h"

#include "topology_id.h"

#include <SmApiQueries.h>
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
#include <SmRegion.h>
#include <SmShell.h>
#include <SmSphere.h>
#include <SmSurface.h>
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

}  // namespace crane::smlib
