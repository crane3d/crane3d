#include "tessellator.h"

#include "ops_queries.h"
#include "ownership_guard.h"
#include "topology_id.h"

#include <SmApiBrep.h>
#include <SmApiQueries.h>
#include <SmApiTessellationParams.h>
#include <SmBrep.h>
#include <SmEdge.h>
#include <SmFace.h>
#include <SmPoly.h>
#include <SmSurface.h>
#include <SmVertex.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <unordered_map>

namespace crane::smlib {

namespace {

constexpr double kMinTriangleArea = 1.0e-12;

double DefaultAngleForQuality(const std::string& quality) {
    if (quality == "preview") return 20.0;
    if (quality == "fine") return 3.0;
    return 8.0;  // "standard"
}

bool IsFinitePoint(const SmPoint3d& p) {
    return std::isfinite(p[0]) && std::isfinite(p[1]) && std::isfinite(p[2]);
}

bool NormalizeVec(double& x, double& y, double& z) {
    double len = std::sqrt(x * x + y * y + z * z);
    if (!std::isfinite(len) || len < 1.0e-12) return false;
    x /= len;
    y /= len;
    z /= len;
    return true;
}

bool ComputeAnalyticOutwardNormal(
    const SmFace* origFace,
    const SmPoint3d& samplePt,
    double outwardSign,
    double& nx,
    double& ny,
    double& nz
) {
    if (origFace == nullptr) return false;
    SmSurface* surf = origFace->GetSurface();
    if (surf == nullptr) return false;

    SmPoint3d closest;
    SmTArray<SmPoint2d> uvs;
    double dist = 0.0;
    if (SmApiSurfaceClosestPoint(surf, samplePt, closest, uvs, dist) != SM_SUCCESS ||
        uvs.GetSize() == 0) {
        return false;
    }

    SmVector3d surfNorm;
    if (surf->EvaluateNormal(uvs[0], TRUE, TRUE, surfNorm) != SM_SUCCESS) {
        return false;
    }
    nx = surfNorm[0] * outwardSign;
    ny = surfNorm[1] * outwardSign;
    nz = surfNorm[2] * outwardSign;
    return NormalizeVec(nx, ny, nz);
}

struct FaceAccumulator {
    FaceMeshData data;
    bool hasBounds = false;
    double outwardSign = 1.0;

    void ExpandBounds(double x, double y, double z) {
        if (!hasBounds) {
            data.boundingBox = {x, y, z, x, y, z};
            hasBounds = true;
        } else {
            data.boundingBox[0] = std::min(data.boundingBox[0], x);
            data.boundingBox[1] = std::min(data.boundingBox[1], y);
            data.boundingBox[2] = std::min(data.boundingBox[2], z);
            data.boundingBox[3] = std::max(data.boundingBox[3], x);
            data.boundingBox[4] = std::max(data.boundingBox[4], y);
            data.boundingBox[5] = std::max(data.boundingBox[5], z);
        }
    }

    void AppendVertex(double px, double py, double pz, double nx, double ny, double nz) {
        data.positions.push_back(static_cast<float>(px));
        data.positions.push_back(static_cast<float>(py));
        data.positions.push_back(static_cast<float>(pz));
        data.normals.push_back(static_cast<float>(nx));
        data.normals.push_back(static_cast<float>(ny));
        data.normals.push_back(static_cast<float>(nz));
        ExpandBounds(px, py, pz);
    }
};

}  // namespace

bool TessellateBrep(
    SmBrep* brep,
    const TessellationConfig& config,
    TessellationResult& outResult,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "tessellate: invalid handle", 0};
        return false;
    }

    AssignInitialTopologyIds(brep);

    double angleDeg = config.hasNormalAngleDegrees
        ? config.normalAngleDegrees
        : DefaultAngleForQuality(config.quality);
    if (!std::isfinite(angleDeg) || angleDeg <= 0.0) {
        outError = {"INVALID_INPUT", "tessellate: normalAngleDegrees must be > 0", 0};
        return false;
    }

    SmTessellationParams params;
    params.dCurveAngleTolDeg = angleDeg;
    params.dSurfaceAngleTolDeg = angleDeg;
    if (config.hasChordHeightTolerance && config.chordHeightTolerance > 0.0) {
        params.dChordHeightTol = config.chordHeightTolerance;
    }

    SmPolyBrep* rawPoly = nullptr;
    SmApiStatus status = SmApiTessellate(brep, rawPoly, params);
    ScopedPolyBrep polyBrep(rawPoly);
    if (status != SM_SUCCESS || !polyBrep) {
        outError = MapSmStatus(status, "tessellate", "TESSELLATION_FAILED");
        return false;
    }

    // Build face order & outward normal sign map from BRep faces.
    std::unordered_map<uint32_t, size_t> faceIdToIdx;
    std::vector<FaceAccumulator> accumulators;

    SmTArray<SmFace*> brepFaces;
    brep->GetFaces(brepFaces);
    accumulators.reserve(brepFaces.GetSize());
    for (ULONG i = 0; i < brepFaces.GetSize(); ++i) {
        uint32_t fid = GetTopologyId(brepFaces[i]);
        if (fid == 0) fid = static_cast<uint32_t>(i + 1);
        if (faceIdToIdx.find(fid) == faceIdToIdx.end()) {
            FaceAccumulator acc;
            acc.data.faceId = fid;
            acc.outwardSign = GetFaceOutwardNormalSign(brepFaces[i]);
            faceIdToIdx[fid] = accumulators.size();
            accumulators.push_back(std::move(acc));
        }
    }

    SmTArray<SmPolyFace*> polyFaces;
    polyBrep->GetPolyFaces(polyFaces);

    for (ULONG i = 0; i < polyFaces.GetSize(); ++i) {
        SmPolyFace* polyFace = polyFaces[i];
        if (polyFace == nullptr) continue;

        SmFace* origFace = polyFace->GetOriginalFace();
        uint32_t fid = origFace != nullptr ? GetTopologyId(origFace) : 0;
        if (fid == 0) fid = 1;

        auto it = faceIdToIdx.find(fid);
        if (it == faceIdToIdx.end()) {
            FaceAccumulator acc;
            acc.data.faceId = fid;
            acc.outwardSign = GetFaceOutwardNormalSign(origFace);
            faceIdToIdx[fid] = accumulators.size();
            accumulators.push_back(std::move(acc));
            it = faceIdToIdx.find(fid);
        }
        FaceAccumulator& acc = accumulators[it->second];

        SmTArray<SmPolyVertex*> polyVerts;
        polyFace->GetPolyVertices(polyVerts);
        if (polyVerts.GetSize() < 3) continue;

        // Fan triangulate polygon face (typically already a triangle).
        SmPolyVertex* pv0 = polyVerts[0];
        if (pv0 == nullptr) continue;
        SmPoint3d p0 = pv0->GetPoint();
        if (!IsFinitePoint(p0)) continue;

        for (ULONG j = 1; j + 1 < polyVerts.GetSize(); ++j) {
            SmPolyVertex* pv1 = polyVerts[j];
            SmPolyVertex* pv2 = polyVerts[j + 1];
            if (pv1 == nullptr || pv2 == nullptr) continue;

            SmPoint3d p1 = pv1->GetPoint();
            SmPoint3d p2 = pv2->GetPoint();
            if (!IsFinitePoint(p1) || !IsFinitePoint(p2)) continue;

            double e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
            double e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
            double cx = e1y * e2z - e1z * e2y;
            double cy = e1z * e2x - e1x * e2z;
            double cz = e1x * e2y - e1y * e2x;
            double crossLen = std::sqrt(cx * cx + cy * cy + cz * cz);
            double area = 0.5 * crossLen;
            if (!std::isfinite(area) || area < kMinTriangleArea) {
                continue;  // Filter degenerate pole/sliver triangles.
            }

            double triNx = cx / crossLen;
            double triNy = cy / crossLen;
            double triNz = cz / crossLen;

            // Normal-flip guard (KNOWN_ISSUES.md): compare triangle normal against
            // analytic outward face normal at triangle centroid.
            SmPoint3d centroid(
                (p0[0] + p1[0] + p2[0]) / 3.0,
                (p0[1] + p1[1] + p2[1]) / 3.0,
                (p0[2] + p1[2] + p2[2]) / 3.0
            );
            double anaNx = triNx, anaNy = triNy, anaNz = triNz;
            bool flipped = false;
            if (ComputeAnalyticOutwardNormal(origFace, centroid, acc.outwardSign, anaNx, anaNy, anaNz)) {
                double dot = triNx * anaNx + triNy * anaNy + triNz * anaNz;
                if (dot < 0.0) {
                    flipped = true;
                    triNx = -triNx;
                    triNy = -triNy;
                    triNz = -triNz;
                }
            }

            auto extractVertexNormal = [&](SmPolyVertex* pv, double& nx, double& ny, double& nz) {
                nx = 0.0;
                ny = 0.0;
                nz = 0.0;
                const auto& vFaces = pv->GetFacesRef();
                const auto& vNormals = pv->GetNormalsRef();
                ULONG nCount = vNormals.GetSize();
                ULONG fCount = vFaces.GetSize();
                bool found = false;
                for (ULONG k = 0; k < fCount && k < nCount; ++k) {
                    if (vFaces[k] == polyFace || vFaces[k] == origFace) {
                        nx = vNormals[k][0];
                        ny = vNormals[k][1];
                        nz = vNormals[k][2];
                        found = true;
                        break;
                    }
                }
                if (!found && nCount > 0) {
                    nx = vNormals[0][0];
                    ny = vNormals[0][1];
                    nz = vNormals[0][2];
                }
                if (!NormalizeVec(nx, ny, nz)) {
                    nx = triNx;
                    ny = triNy;
                    nz = triNz;
                } else if (nx * triNx + ny * triNy + nz * triNz < 0.0) {
                    nx = -nx;
                    ny = -ny;
                    nz = -nz;
                }
            };

            double n0x, n0y, n0z, n1x, n1y, n1z, n2x, n2y, n2z;
            extractVertexNormal(pv0, n0x, n0y, n0z);
            extractVertexNormal(pv1, n1x, n1y, n1z);
            extractVertexNormal(pv2, n2x, n2y, n2z);

            uint32_t baseIdx = static_cast<uint32_t>(acc.data.positions.size() / 3);
            if (!flipped) {
                acc.AppendVertex(p0[0], p0[1], p0[2], n0x, n0y, n0z);
                acc.AppendVertex(p1[0], p1[1], p1[2], n1x, n1y, n1z);
                acc.AppendVertex(p2[0], p2[1], p2[2], n2x, n2y, n2z);
            } else {
                acc.AppendVertex(p0[0], p0[1], p0[2], n0x, n0y, n0z);
                acc.AppendVertex(p2[0], p2[1], p2[2], n2x, n2y, n2z);
                acc.AppendVertex(p1[0], p1[1], p1[2], n1x, n1y, n1z);
            }
            acc.data.indices.push_back(baseIdx);
            acc.data.indices.push_back(baseIdx + 1);
            acc.data.indices.push_back(baseIdx + 2);
        }
    }

    outResult.faces.clear();
    outResult.faces.reserve(accumulators.size());
    for (auto& acc : accumulators) {
        outResult.faces.push_back(std::move(acc.data));
    }

    // Extract ordered boundary polylines per BRep edge.
    outResult.edges.clear();
    SmTArray<SmPoint3d> edgePoints;
    SmTArray<ULONG> edgeCounts;
    SmTArray<SmEdge*> sampledEdges;
    if (SmApiTessellateBoundaries(brep, angleDeg, edgePoints, edgeCounts, sampledEdges) == SM_SUCCESS) {
        ULONG offset = 0;
        outResult.edges.reserve(sampledEdges.GetSize());
        for (ULONG i = 0; i < sampledEdges.GetSize(); ++i) {
            ULONG count = (i < edgeCounts.GetSize()) ? edgeCounts[i] : 0;
            SmEdge* edge = sampledEdges[i];
            EdgePolylineData chunk;
            chunk.edgeId = edge != nullptr ? GetTopologyId(edge) : static_cast<uint32_t>(i + 1);
            if (edge != nullptr) {
                chunk.startVertexId = GetTopologyId(edge->GetStartVertex());
                chunk.endVertexId = GetTopologyId(edge->GetEndVertex());
            }
            chunk.positions.reserve(count * 3);
            for (ULONG k = 0; k < count && (offset + k) < edgePoints.GetSize(); ++k) {
                const SmPoint3d& pt = edgePoints[offset + k];
                if (IsFinitePoint(pt)) {
                    chunk.positions.push_back(static_cast<float>(pt[0]));
                    chunk.positions.push_back(static_cast<float>(pt[1]));
                    chunk.positions.push_back(static_cast<float>(pt[2]));
                }
            }
            offset += count;
            outResult.edges.push_back(std::move(chunk));
        }
    }

    // Extract BRep vertices.
    outResult.vertices.clear();
    SmTArray<SmVertex*> brepVerts;
    brep->GetVertices(brepVerts);
    outResult.vertices.reserve(brepVerts.GetSize());
    for (ULONG i = 0; i < brepVerts.GetSize(); ++i) {
        SmVertex* v = brepVerts[i];
        if (v == nullptr) continue;
        SmPoint3d pt;
        if (SmApiVertexGetPoint(v, pt) == SM_SUCCESS && IsFinitePoint(pt)) {
            VertexPointData vp;
            vp.vertexId = GetTopologyId(v);
            vp.position = {pt[0], pt[1], pt[2]};
            outResult.vertices.push_back(vp);
        }
    }

    return true;
}

#ifdef CRANE_SMLIB_NAPI

Napi::Object TessellationResultToNapi(Napi::Env env, const TessellationResult& result) {
    Napi::Object meshObj = Napi::Object::New(env);

    Napi::Array facesArr = Napi::Array::New(env, result.faces.size());
    for (size_t i = 0; i < result.faces.size(); ++i) {
        const auto& f = result.faces[i];
        Napi::Object fObj = Napi::Object::New(env);
        fObj.Set("faceId", Napi::Number::New(env, f.faceId));

        auto posBuf = CreateManagedBuffer(env, f.positions.data(), f.positions.size() * sizeof(float));
        fObj.Set("positions", Napi::Float32Array::New(env, f.positions.size(), posBuf, 0));

        auto normBuf = CreateManagedBuffer(env, f.normals.data(), f.normals.size() * sizeof(float));
        fObj.Set("normals", Napi::Float32Array::New(env, f.normals.size(), normBuf, 0));

        auto idxBuf = CreateManagedBuffer(env, f.indices.data(), f.indices.size() * sizeof(uint32_t));
        fObj.Set("indices", Napi::Uint32Array::New(env, f.indices.size(), idxBuf, 0));

        fObj.Set("boundingBox", BoundingBoxToNapi(env, f.boundingBox));
        facesArr.Set(static_cast<uint32_t>(i), fObj);
    }
    meshObj.Set("faces", facesArr);

    Napi::Array edgesArr = Napi::Array::New(env, result.edges.size());
    for (size_t i = 0; i < result.edges.size(); ++i) {
        const auto& e = result.edges[i];
        Napi::Object eObj = Napi::Object::New(env);
        eObj.Set("edgeId", Napi::Number::New(env, e.edgeId));

        auto posBuf = CreateManagedBuffer(env, e.positions.data(), e.positions.size() * sizeof(float));
        eObj.Set("positions", Napi::Float32Array::New(env, e.positions.size(), posBuf, 0));

        eObj.Set("startVertexId", Napi::Number::New(env, e.startVertexId));
        eObj.Set("endVertexId", Napi::Number::New(env, e.endVertexId));
        edgesArr.Set(static_cast<uint32_t>(i), eObj);
    }
    meshObj.Set("edges", edgesArr);

    Napi::Array vertsArr = Napi::Array::New(env, result.vertices.size());
    for (size_t i = 0; i < result.vertices.size(); ++i) {
        const auto& v = result.vertices[i];
        Napi::Object vObj = Napi::Object::New(env);
        vObj.Set("vertexId", Napi::Number::New(env, v.vertexId));
        vObj.Set("position", Vec3ToNapi(env, v.position));
        vertsArr.Set(static_cast<uint32_t>(i), vObj);
    }
    meshObj.Set("vertices", vertsArr);

    return meshObj;
}

#endif  // CRANE_SMLIB_NAPI

}  // namespace crane::smlib
