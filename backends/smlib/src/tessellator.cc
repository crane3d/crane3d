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
#include <cstdint>
#include <queue>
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

struct QuantizedVertexKey {
    int64_t x, y, z;
    bool operator==(const QuantizedVertexKey& o) const {
        return x == o.x && y == o.y && z == o.z;
    }
    bool operator<(const QuantizedVertexKey& o) const {
        if (x != o.x) return x < o.x;
        if (y != o.y) return y < o.y;
        return z < o.z;
    }
};

inline QuantizedVertexKey QuantizePoint(const SmPoint3d& p) {
    constexpr double kScale = 1.0e5;
    return {
        static_cast<int64_t>(std::llround(p[0] * kScale)),
        static_cast<int64_t>(std::llround(p[1] * kScale)),
        static_cast<int64_t>(std::llround(p[2] * kScale)),
    };
}

struct UndirectedEdgeKey {
    QuantizedVertexKey a, b;
    bool operator==(const UndirectedEdgeKey& o) const {
        return a == o.a && b == o.b;
    }
};

struct UndirectedEdgeKeyHash {
    size_t operator()(const UndirectedEdgeKey& k) const noexcept {
        auto h1 = std::hash<int64_t>{}(k.a.x) ^ (std::hash<int64_t>{}(k.a.y) * 2654435761u) ^ (std::hash<int64_t>{}(k.a.z) * 40503u);
        auto h2 = std::hash<int64_t>{}(k.b.x) ^ (std::hash<int64_t>{}(k.b.y) * 2654435761u) ^ (std::hash<int64_t>{}(k.b.z) * 40503u);
        return h1 ^ (h2 + 0x9e3779b97f4a7c15ULL + (h1 << 6) + (h1 >> 2));
    }
};

struct RawTri {
    SmPoint3d p0, p1, p2;
    double n0[3], n1[3], n2[3];
    double triN[3];
    double anaVote;  // area-weighted dot(triN, analyticOutwardNormal)
};

struct FaceAccumulator {
    FaceMeshData data;
    bool hasBounds = false;
    double outwardSign = 1.0;
    std::vector<RawTri> rawTris;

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

    // Enforce consistent winding per connected component of the face, then orient
    // the entire component using the area-weighted analytic outward normal vote.
    // This prevents individual triangles on thin curved NURBS surfaces (e.g. wings)
    // from being flipped when 3D closest-point snaps to the opposite side of the surface.
    void FinalizeTriangles() {
        const size_t n = rawTris.size();
        if (n == 0) return;

        struct EdgeRef {
            size_t triIdx;
            bool forward;  // true if directed edge goes from minKey -> maxKey
        };

        std::unordered_map<UndirectedEdgeKey, std::vector<EdgeRef>, UndirectedEdgeKeyHash> edgeMap;
        edgeMap.reserve(n * 2);

        for (size_t i = 0; i < n; ++i) {
            QuantizedVertexKey vk[3] = {
                QuantizePoint(rawTris[i].p0),
                QuantizePoint(rawTris[i].p1),
                QuantizePoint(rawTris[i].p2),
            };
            for (int e = 0; e < 3; ++e) {
                const auto& u = vk[e];
                const auto& v = vk[(e + 1) % 3];
                if (u == v) continue;
                bool fwd = (u < v);
                UndirectedEdgeKey key = fwd ? UndirectedEdgeKey{u, v} : UndirectedEdgeKey{v, u};
                edgeMap[key].push_back({i, fwd});
            }
        }

        std::vector<std::vector<std::pair<size_t, bool>>> adj(n);
        for (const auto& kv : edgeMap) {
            const auto& refs = kv.second;
            if (refs.size() != 2) continue;  // manifold shared edge only
            size_t t0 = refs[0].triIdx;
            size_t t1 = refs[1].triIdx;
            if (t0 == t1) continue;
            // Consistent winding means opposite edge directions (fwd0 != fwd1).
            bool needFlipRelative = (refs[0].forward == refs[1].forward);
            adj[t0].push_back({t1, needFlipRelative});
            adj[t1].push_back({t0, needFlipRelative});
        }

        std::vector<uint8_t> visited(n, 0);
        std::vector<uint8_t> finalFlip(n, 0);
        std::vector<size_t> comp;
        std::queue<size_t> q;

        for (size_t start = 0; start < n; ++start) {
            if (visited[start]) continue;
            comp.clear();
            visited[start] = 1;
            finalFlip[start] = 0;
            q.push(start);

            double totalVote = 0.0;
            while (!q.empty()) {
                size_t cur = q.front();
                q.pop();
                comp.push_back(cur);
                totalVote += finalFlip[cur] ? -rawTris[cur].anaVote : rawTris[cur].anaVote;

                for (const auto& [nb, needFlipRel] : adj[cur]) {
                    if (!visited[nb]) {
                        visited[nb] = 1;
                        finalFlip[nb] = needFlipRel ? (1 - finalFlip[cur]) : finalFlip[cur];
                        q.push(nb);
                    }
                }
            }

            if (totalVote < 0.0) {
                for (size_t idx : comp) {
                    finalFlip[idx] = 1 - finalFlip[idx];
                }
            }
        }

        data.positions.reserve(n * 9);
        data.normals.reserve(n * 9);
        data.indices.reserve(n * 3);

        for (size_t i = 0; i < n; ++i) {
            const RawTri& t = rawTris[i];
            bool flipped = (finalFlip[i] != 0);
            double fNx = flipped ? -t.triN[0] : t.triN[0];
            double fNy = flipped ? -t.triN[1] : t.triN[1];
            double fNz = flipped ? -t.triN[2] : t.triN[2];

            auto alignNormal = [&](const double inN[3], double& ox, double& oy, double& oz) {
                ox = inN[0]; oy = inN[1]; oz = inN[2];
                if (!NormalizeVec(ox, oy, oz)) {
                    ox = fNx; oy = fNy; oz = fNz;
                } else if (ox * fNx + oy * fNy + oz * fNz < 0.0) {
                    ox = -ox; oy = -oy; oz = -oz;
                }
            };

            double n0x, n0y, n0z, n1x, n1y, n1z, n2x, n2y, n2z;
            alignNormal(t.n0, n0x, n0y, n0z);
            alignNormal(t.n1, n1x, n1y, n1z);
            alignNormal(t.n2, n2x, n2y, n2z);

            uint32_t baseIdx = static_cast<uint32_t>(data.positions.size() / 3);
            if (!flipped) {
                AppendVertex(t.p0[0], t.p0[1], t.p0[2], n0x, n0y, n0z);
                AppendVertex(t.p1[0], t.p1[1], t.p1[2], n1x, n1y, n1z);
                AppendVertex(t.p2[0], t.p2[1], t.p2[2], n2x, n2y, n2z);
            } else {
                AppendVertex(t.p0[0], t.p0[1], t.p0[2], n0x, n0y, n0z);
                AppendVertex(t.p2[0], t.p2[1], t.p2[2], n2x, n2y, n2z);
                AppendVertex(t.p1[0], t.p1[1], t.p1[2], n1x, n1y, n1z);
            }
            data.indices.push_back(baseIdx);
            data.indices.push_back(baseIdx + 1);
            data.indices.push_back(baseIdx + 2);
        }
        rawTris.clear();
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

            // Accumulate area-weighted analytic outward normal vote at the face level
            // instead of flipping individual triangles via 3D closest-point.
            SmPoint3d centroid(
                (p0[0] + p1[0] + p2[0]) / 3.0,
                (p0[1] + p1[1] + p2[1]) / 3.0,
                (p0[2] + p1[2] + p2[2]) / 3.0
            );
            double anaNx = triNx, anaNy = triNy, anaNz = triNz;
            double anaVote = 0.0;
            if (ComputeAnalyticOutwardNormal(origFace, centroid, acc.outwardSign, anaNx, anaNy, anaNz)) {
                anaVote = (triNx * anaNx + triNy * anaNy + triNz * anaNz) * area;
            }

            auto extractRawVertexNormal = [&](SmPolyVertex* pv, double outN[3]) {
                outN[0] = 0.0;
                outN[1] = 0.0;
                outN[2] = 0.0;
                const auto& vFaces = pv->GetFacesRef();
                const auto& vNormals = pv->GetNormalsRef();
                ULONG nCount = vNormals.GetSize();
                ULONG fCount = vFaces.GetSize();
                bool found = false;
                for (ULONG k = 0; k < fCount && k < nCount; ++k) {
                    if (vFaces[k] == polyFace || vFaces[k] == origFace) {
                        outN[0] = vNormals[k][0];
                        outN[1] = vNormals[k][1];
                        outN[2] = vNormals[k][2];
                        found = true;
                        break;
                    }
                }
                if (!found && nCount > 0) {
                    outN[0] = vNormals[0][0];
                    outN[1] = vNormals[0][1];
                    outN[2] = vNormals[0][2];
                }
            };

            RawTri rt;
            rt.p0 = p0;
            rt.p1 = p1;
            rt.p2 = p2;
            rt.triN[0] = triNx;
            rt.triN[1] = triNy;
            rt.triN[2] = triNz;
            rt.anaVote = anaVote;
            extractRawVertexNormal(pv0, rt.n0);
            extractRawVertexNormal(pv1, rt.n1);
            extractRawVertexNormal(pv2, rt.n2);
            acc.rawTris.push_back(rt);
        }
    }

    outResult.faces.clear();
    outResult.faces.reserve(accumulators.size());
    for (auto& acc : accumulators) {
        acc.FinalizeTriangles();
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
