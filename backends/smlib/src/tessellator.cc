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
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace crane::smlib {

namespace {

constexpr double kMinTriangleArea = 1.0e-12;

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

double ComputeBrepDiagonal(SmBrep* brep) {
    SmExtent3d bbox;
    brep->CalculateBoundingBox(bbox);
    if (bbox.IsInit()) return 1.0;
    double diag = bbox.GetSize().Length();
    if (!std::isfinite(diag) || diag <= 1.0e-9 || diag >= 1.0e15) {
        return 1.0;
    }
    return diag;
}

SmTessellationParams BuildTessellationParams(
    const TessellationConfig& config,
    double bboxDiag
) {
    SmTessellationParams params;

    if (config.quality == "preview") {
        params.dChordHeightTol = std::max(1.0e-4, 0.002 * bboxDiag);
        params.dCurveAngleTolDeg = 25.0;
        params.dSurfaceAngleTolDeg = 30.0;
        params.dMaxEdgeLength = 0.0;
        params.dMaxAspectRatio = 0.0;
    } else if (config.quality == "fine") {
        params.dChordHeightTol = std::max(1.0e-6, 0.0001 * bboxDiag);
        params.dCurveAngleTolDeg = 5.0;
        params.dSurfaceAngleTolDeg = 8.0;
        params.dMaxEdgeLength = 0.0;
        params.dMaxAspectRatio = 0.0;
    } else {
        // "standard"
        params.dChordHeightTol = std::max(1.0e-5, 0.0005 * bboxDiag);
        params.dCurveAngleTolDeg = 12.0;
        params.dSurfaceAngleTolDeg = 15.0;
        params.dMaxEdgeLength = 0.0;
        params.dMaxAspectRatio = 0.0;
    }

    if (config.hasNormalAngleDegrees) {
        params.dCurveAngleTolDeg = config.normalAngleDegrees;
        params.dSurfaceAngleTolDeg = config.normalAngleDegrees;
    }
    if (config.hasChordHeightTolerance) {
        params.dChordHeightTol = config.chordHeightTolerance;
    }
    if (config.hasMaxEdgeLength) {
        params.dMaxEdgeLength = config.maxEdgeLength;
    }
    if (config.hasMaxAspectRatio) {
        params.dMaxAspectRatio = config.maxAspectRatio;
    }

    return params;
}

// Extract exact face-varying vertex normal from SmPolyVertex using official
// SMLib convention (matching SmuTessellate.cpp & SmPyPolyBrep.cpp):
// match crFaces[k] against origFace (or polyFace if stored directly), without
// blindly falling back to vNormals[0] across sharp edges.
bool ExtractFaceVaryingNormal(
    SmPolyVertex* pv,
    const SmFace* origFace,
    const SmPolyFace* polyFace,
    double outN[3]
) {
    if (pv == nullptr) return false;
    const auto& vFaces = pv->GetFacesRef();
    const auto& vNormals = pv->GetNormalsRef();
    const ULONG count = std::min(vFaces.GetSize(), vNormals.GetSize());

    if (origFace != nullptr) {
        const auto* target = static_cast<const SmTopology*>(origFace);
        for (ULONG k = 0; k < count; ++k) {
            if (vFaces[k] == target) {
                double nx = vNormals[k][0];
                double ny = vNormals[k][1];
                double nz = vNormals[k][2];
                if (NormalizeVec(nx, ny, nz)) {
                    outN[0] = nx;
                    outN[1] = ny;
                    outN[2] = nz;
                    return true;
                }
            }
        }
    }

    if (polyFace != nullptr) {
        const auto* target = static_cast<const SmTopology*>(polyFace);
        for (ULONG k = 0; k < count; ++k) {
            if (vFaces[k] == target) {
                double nx = vNormals[k][0];
                double ny = vNormals[k][1];
                double nz = vNormals[k][2];
                if (NormalizeVec(nx, ny, nz)) {
                    outN[0] = nx;
                    outN[1] = ny;
                    outN[2] = nz;
                    return true;
                }
            }
        }
    }

    return false;
}

// Compute Newell polygon normal for 2D projection during ear-clipping.
bool ComputeNewellNormal(const std::vector<SmPoint3d>& pts, double outN[3]) {
    const size_t n = pts.size();
    if (n < 3) return false;
    double nx = 0.0, ny = 0.0, nz = 0.0;
    for (size_t i = 0; i < n; ++i) {
        const SmPoint3d& a = pts[i];
        const SmPoint3d& b = pts[(i + 1) % n];
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    if (!NormalizeVec(nx, ny, nz)) return false;
    outN[0] = nx;
    outN[1] = ny;
    outN[2] = nz;
    return true;
}

// Ear-clipping triangulation for n-gon (n > 3) projected onto its Newell plane.
// Preserves original loop winding and handles concave polygons safely.
void TriangulatePolygonLoop(
    const std::vector<SmPoint3d>& pts,
    std::vector<std::array<size_t, 3>>& outTris
) {
    outTris.clear();
    const size_t n = pts.size();
    if (n < 3) return;
    if (n == 3) {
        outTris.push_back({0, 1, 2});
        return;
    }

    double normal[3];
    if (!ComputeNewellNormal(pts, normal)) {
        // Degenerate polygon: fall back to fan.
        for (size_t j = 1; j + 1 < n; ++j) {
            outTris.push_back({0, j, j + 1});
        }
        return;
    }

    // Build orthonormal 2D basis (uAxis, vAxis) perpendicular to normal.
    double ux = 0.0, uy = 0.0, uz = 0.0;
    if (std::abs(normal[0]) <= std::abs(normal[1]) && std::abs(normal[0]) <= std::abs(normal[2])) {
        ux = 0.0; uy = -normal[2]; uz = normal[1];
    } else if (std::abs(normal[1]) <= std::abs(normal[2])) {
        ux = -normal[2]; uy = 0.0; uz = normal[0];
    } else {
        ux = -normal[1]; uy = normal[0]; uz = 0.0;
    }
    NormalizeVec(ux, uy, uz);
    double vx = normal[1] * uz - normal[2] * uy;
    double vy = normal[2] * ux - normal[0] * uz;
    double vz = normal[0] * uy - normal[1] * ux;

    std::vector<double> px(n), py(n);
    const SmPoint3d& origin = pts[0];
    for (size_t i = 0; i < n; ++i) {
        double dx = pts[i][0] - origin[0];
        double dy = pts[i][1] - origin[1];
        double dz = pts[i][2] - origin[2];
        px[i] = dx * ux + dy * uy + dz * uz;
        py[i] = dx * vx + dy * vy + dz * vz;
    }

    auto cross2d = [&](size_t a, size_t b, size_t c) -> double {
        return (px[b] - px[a]) * (py[c] - py[a]) - (py[b] - py[a]) * (px[c] - px[a]);
    };

    auto pointInTri2d = [&](size_t p, size_t a, size_t b, size_t c) -> bool {
        double c1 = cross2d(a, b, p);
        double c2 = cross2d(b, c, p);
        double c3 = cross2d(c, a, p);
        constexpr double kEps = -1.0e-12;
        return (c1 >= kEps && c2 >= kEps && c3 >= kEps);
    };

    // Newell normal aligns with positive 2D signed area.
    double signedArea2 = 0.0;
    for (size_t i = 0; i < n; ++i) {
        size_t j = (i + 1) % n;
        signedArea2 += px[i] * py[j] - px[j] * py[i];
    }
    const double orientSign = (signedArea2 >= 0.0) ? 1.0 : -1.0;

    std::vector<size_t> remaining(n);
    for (size_t i = 0; i < n; ++i) remaining[i] = i;

    size_t guard = n * n;
    while (remaining.size() > 3 && guard-- > 0) {
        bool earFound = false;
        const size_t m = remaining.size();
        for (size_t i = 0; i < m; ++i) {
            size_t prev = remaining[(i + m - 1) % m];
            size_t curr = remaining[i];
            size_t next = remaining[(i + 1) % m];

            double area2 = cross2d(prev, curr, next) * orientSign;
            if (area2 <= 1.0e-14) continue;  // Reflex or collinear

            bool containsOther = false;
            for (size_t k = 0; k < m; ++k) {
                size_t testIdx = remaining[k];
                if (testIdx == prev || testIdx == curr || testIdx == next) continue;
                if (orientSign > 0.0
                        ? pointInTri2d(testIdx, prev, curr, next)
                        : pointInTri2d(testIdx, prev, next, curr)) {
                    containsOther = true;
                    break;
                }
            }
            if (!containsOther) {
                outTris.push_back({prev, curr, next});
                remaining.erase(remaining.begin() + static_cast<std::ptrdiff_t>(i));
                earFound = true;
                break;
            }
        }
        if (!earFound) break;
    }

    if (remaining.size() == 3) {
        outTris.push_back({remaining[0], remaining[1], remaining[2]});
    } else if (remaining.size() > 3) {
        // Fallback fan for any residual degenerate polygon.
        for (size_t j = 1; j + 1 < remaining.size(); ++j) {
            outTris.push_back({remaining[0], remaining[j], remaining[j + 1]});
        }
    }
}

struct FaceAccumulator {
    FaceMeshData data;
    bool hasBounds = false;
    std::unordered_map<const SmPolyVertex*, uint32_t> vertIndexMap;

    // Area-weighted vote comparing triangle geometric normal against SMLib's
    // exact face-varying vertex normals on this face.
    double windingVote = 0.0;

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

    uint32_t GetOrAddVertex(
        const SmPolyVertex* pv,
        const SmPoint3d& pt,
        const double norm[3]
    ) {
        auto it = vertIndexMap.find(pv);
        if (it != vertIndexMap.end()) {
            return it->second;
        }
        uint32_t idx = static_cast<uint32_t>(data.positions.size() / 3);
        data.positions.push_back(static_cast<float>(pt[0]));
        data.positions.push_back(static_cast<float>(pt[1]));
        data.positions.push_back(static_cast<float>(pt[2]));
        data.normals.push_back(static_cast<float>(norm[0]));
        data.normals.push_back(static_cast<float>(norm[1]));
        data.normals.push_back(static_cast<float>(norm[2]));
        ExpandBounds(pt[0], pt[1], pt[2]);
        vertIndexMap.emplace(pv, idx);
        return idx;
    }

    void FinalizeWinding() {
        // Only flip the entire face consistently if its geometric winding clearly
        // opposes SMLib's outward face-varying normals.
        if (windingVote < 0.0) {
            for (size_t i = 0; i + 2 < data.indices.size(); i += 3) {
                std::swap(data.indices[i + 1], data.indices[i + 2]);
            }
        }
    }
};

struct PolyVertexPairHash {
    size_t operator()(const std::pair<const SmPolyVertex*, const SmPolyVertex*>& p) const noexcept {
        auto h1 = std::hash<const void*>{}(p.first);
        auto h2 = std::hash<const void*>{}(p.second);
        return h1 ^ (h2 + 0x9e3779b97f4a7c15ULL + (h1 << 6) + (h1 >> 2));
    }
};

double DistSq(const SmPoint3d& a, const SmPoint3d& b) {
    double dx = a[0] - b[0];
    double dy = a[1] - b[1];
    double dz = a[2] - b[2];
    return dx * dx + dy * dy + dz * dz;
}

// Extract watertight edge polylines directly from SmPolyBrep so boundary
// wireframes share exact vertices with face triangles.
void ExtractWatertightEdges(
    SmBrep* brep,
    SmPolyBrep* polyBrep,
    double fallbackAngleDeg,
    std::vector<EdgePolylineData>& outEdges
) {
    outEdges.clear();

    // 1. Collect unique undirected SmPolyEdge segments grouped by original SmEdge*.
    using UndirectedSeg = std::pair<const SmPolyVertex*, const SmPolyVertex*>;
    struct EdgeSegBucket {
        std::unordered_set<UndirectedSeg, PolyVertexPairHash> seen;
        std::vector<std::pair<const SmPolyVertex*, const SmPolyVertex*>> segs;
    };

    SmTArray<SmEdge*> brepEdges;
    brep->GetEdges(brepEdges);

    // Map unique unordered (SmFace*, SmFace*) pairs to their shared SmEdge*
    // so PolyEdges whose m_pOriginalEdgeuse was cleared during SMLib mesh
    // subdivision/stitching can still be matched to their exact B-Rep edge.
    using FacePair = std::pair<const SmFace*, const SmFace*>;
    struct FacePairHash {
        size_t operator()(const FacePair& fp) const noexcept {
            size_t h1 = std::hash<const void*>{}(fp.first);
            size_t h2 = std::hash<const void*>{}(fp.second);
            return h1 ^ (h2 * 0x9e3779b97f4a7c15ULL + 0x9e3779b9 + (h1 << 6) + (h1 >> 2));
        }
    };
    std::unordered_map<FacePair, SmEdge*, FacePairHash> facePairToUniqueEdge;
    for (ULONG i = 0; i < brepEdges.GetSize(); ++i) {
        SmEdge* e = brepEdges[i];
        if (e == nullptr) continue;
        SmTArray<SmFace*> adjFaces;
        e->GetFaces(adjFaces);
        const SmFace* f0 = nullptr;
        const SmFace* f1 = nullptr;
        for (ULONG j = 0; j < adjFaces.GetSize(); ++j) {
            const SmFace* f = adjFaces[j];
            if (f == nullptr) continue;
            if (f0 == nullptr) {
                f0 = f;
            } else if (f != f0) {
                f1 = f;
                break;
            }
        }
        if (f0 != nullptr && f1 != nullptr) {
            FacePair key = (f0 < f1) ? FacePair{f0, f1} : FacePair{f1, f0};
            auto it = facePairToUniqueEdge.find(key);
            if (it == facePairToUniqueEdge.end()) {
                facePairToUniqueEdge.emplace(key, e);
            } else {
                // Ambiguous (multiple edges share the same two faces) -> mark null.
                it->second = nullptr;
            }
        }
    }

    std::unordered_map<const SmEdge*, EdgeSegBucket> edgeBuckets;

    if (polyBrep != nullptr) {
        SmTArray<SmPolyEdge*> polyEdges;
        polyBrep->GetPolyEdges(polyEdges);
        for (ULONG i = 0; i < polyEdges.GetSize(); ++i) {
            SmPolyEdge* pe = polyEdges[i];
            if (pe == nullptr) continue;
            // NOTE: Never dereference pe->GetOriginalEdgeuse()!
            // SmBrep::ConvertToPolyBrep tessellates an internal cloned CopyBrep
            // and only remaps SmPolyFace::m_pOriginalFace and SmPolyVertex::m_vFaces
            // back to the caller's SmBrep before deleting CopyBrep.
            // SmPolyEdge::m_pOriginalEdgeuse remains a dangling pointer into the
            // freed CopyBrep (heap-use-after-free / 0xC0000005 on Windows).
            // Always resolve the original SmEdge* via the remapped SmPolyFace->GetOriginalFace().
            SmEdge* origEdge = nullptr;
            {
                SmTArray<SmPolyEdge*> radials;
                pe->GetAllRadials(radials);
                const SmFace* f0 = nullptr;
                const SmFace* f1 = nullptr;
                for (ULONG r = 0; r < radials.GetSize(); ++r) {
                    SmPolyEdge* re = radials[r];
                    if (re == nullptr) continue;
                    SmPolyLoop* pl = re->GetPolyLoop();
                    if (pl == nullptr) continue;
                    SmPolyFace* pf = pl->GetPolyFace();
                    if (pf == nullptr) continue;
                    const SmFace* of = pf->GetOriginalFace();
                    if (of == nullptr) continue;
                    if (f0 == nullptr) {
                        f0 = of;
                    } else if (of != f0) {
                        f1 = of;
                        break;
                    }
                }
                if (f0 != nullptr && f1 != nullptr) {
                    FacePair key = (f0 < f1) ? FacePair{f0, f1} : FacePair{f1, f0};
                    auto it = facePairToUniqueEdge.find(key);
                    if (it != facePairToUniqueEdge.end() && it->second != nullptr) {
                        origEdge = it->second;
                    }
                }
            }
            if (origEdge == nullptr) continue;

            const SmPolyVertex* v0 = pe->GetStartPolyVertex();
            const SmPolyVertex* v1 = pe->GetEndPolyVertex();
            if (v0 == nullptr || v1 == nullptr || v0 == v1) continue;

            UndirectedSeg key = (v0 < v1) ? UndirectedSeg{v0, v1} : UndirectedSeg{v1, v0};
            auto& bucket = edgeBuckets[origEdge];
            if (bucket.seen.insert(key).second) {
                bucket.segs.emplace_back(v0, v1);
            }
        }
    }

    // 2. Chain segments per B-Rep edge in topological order.
    std::unordered_map<const SmEdge*, EdgePolylineData> fallbackMap;
    bool fallbackComputed = false;

    auto ensureFallback = [&]() {
        if (fallbackComputed) return;
        fallbackComputed = true;
        SmTArray<SmPoint3d> edgePoints;
        SmTArray<ULONG> edgeCounts;
        SmTArray<SmEdge*> sampledEdges;
        if (SmApiTessellateBoundaries(brep, fallbackAngleDeg, edgePoints, edgeCounts, sampledEdges) != SM_SUCCESS) {
            return;
        }
        ULONG offset = 0;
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
            if (edge != nullptr) {
                fallbackMap.emplace(edge, std::move(chunk));
            }
        }
    };

    outEdges.reserve(brepEdges.GetSize());
    for (ULONG i = 0; i < brepEdges.GetSize(); ++i) {
        SmEdge* edge = brepEdges[i];
        if (edge == nullptr) continue;

        EdgePolylineData chunk;
        chunk.edgeId = GetTopologyId(edge);
        if (chunk.edgeId == 0) chunk.edgeId = static_cast<uint32_t>(i + 1);
        SmVertex* sv = edge->GetStartVertex();
        SmVertex* ev = edge->GetEndVertex();
        chunk.startVertexId = GetTopologyId(sv);
        chunk.endVertexId = GetTopologyId(ev);

        auto bucketIt = edgeBuckets.find(edge);
        if (bucketIt != edgeBuckets.end() && !bucketIt->second.segs.empty()) {
            const auto& segs = bucketIt->second.segs;

            // Build vertex -> incident segment indices adjacency list.
            std::unordered_map<const SmPolyVertex*, std::vector<size_t>> adj;
            adj.reserve(segs.size() + 1);
            for (size_t s = 0; s < segs.size(); ++s) {
                adj[segs[s].first].push_back(s);
                adj[segs[s].second].push_back(s);
            }

            // Pick start vertex: prefer degree-1 endpoint closest to edge's start vertex.
            SmPoint3d startPt(0.0, 0.0, 0.0);
            bool hasStartPt = (sv != nullptr && SmApiVertexGetPoint(sv, startPt) == SM_SUCCESS && IsFinitePoint(startPt));

            const SmPolyVertex* startPolyVert = nullptr;
            double bestDist = std::numeric_limits<double>::infinity();
            for (const auto& kv : adj) {
                if (kv.second.size() == 1) {
                    if (hasStartPt) {
                        double d = DistSq(kv.first->GetPoint(), startPt);
                        if (d < bestDist) {
                            bestDist = d;
                            startPolyVert = kv.first;
                        }
                    } else if (startPolyVert == nullptr) {
                        startPolyVert = kv.first;
                    }
                }
            }
            if (startPolyVert == nullptr) {
                // Closed edge loop (all vertices have degree 2): pick closest to start vertex or first.
                for (const auto& kv : adj) {
                    if (hasStartPt) {
                        double d = DistSq(kv.first->GetPoint(), startPt);
                        if (d < bestDist) {
                            bestDist = d;
                            startPolyVert = kv.first;
                        }
                    } else {
                        startPolyVert = kv.first;
                        break;
                    }
                }
            }

            // Walk chained segments starting from startPolyVert.
            std::vector<uint8_t> used(segs.size(), 0);
            std::vector<const SmPolyVertex*> chain;
            chain.reserve(segs.size() + 1);
            if (startPolyVert != nullptr) {
                const SmPolyVertex* cur = startPolyVert;
                chain.push_back(cur);
                while (true) {
                    auto adjIt = adj.find(cur);
                    if (adjIt == adj.end()) break;
                    bool advanced = false;
                    for (size_t segIdx : adjIt->second) {
                        if (used[segIdx]) continue;
                        used[segIdx] = 1;
                        const auto& sg = segs[segIdx];
                        cur = (sg.first == cur) ? sg.second : sg.first;
                        chain.push_back(cur);
                        advanced = true;
                        break;
                    }
                    if (!advanced) break;
                }
            }

            if (chain.size() >= 2) {
                chunk.positions.reserve(chain.size() * 3);
                for (const SmPolyVertex* pv : chain) {
                    const SmPoint3d& pt = pv->GetPoint();
                    if (IsFinitePoint(pt)) {
                        chunk.positions.push_back(static_cast<float>(pt[0]));
                        chunk.positions.push_back(static_cast<float>(pt[1]));
                        chunk.positions.push_back(static_cast<float>(pt[2]));
                    }
                }
            }
        }

        // Fallback to SmApiTessellateBoundaries if this edge was not present in PolyBrep
        // (e.g. standalone wire edge or a face omitted during partial tessellation).
        if (chunk.positions.size() < 6) {
            ensureFallback();
            auto fbIt = fallbackMap.find(edge);
            if (fbIt != fallbackMap.end() && fbIt->second.positions.size() >= 6) {
                chunk.positions = fbIt->second.positions;
            }
        }

        outEdges.push_back(std::move(chunk));
    }
}

}  // namespace

bool TessellateBrep(
    SmBrep* brep,
    const TessellationConfig& config,
    TessellationResult& outResult,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "tessellate: invalid handle", 0, {}};
        return false;
    }

    AssignInitialTopologyIds(brep);

    if (config.hasNormalAngleDegrees &&
        (!std::isfinite(config.normalAngleDegrees) || config.normalAngleDegrees <= 0.0)) {
        outError = {"INVALID_INPUT", "tessellate: normalAngleDegrees must be > 0", 0, {}};
        return false;
    }
    if (config.hasChordHeightTolerance &&
        (!std::isfinite(config.chordHeightTolerance) || config.chordHeightTolerance < 0.0)) {
        outError = {"INVALID_INPUT", "tessellate: chordHeightTolerance must be >= 0", 0, {}};
        return false;
    }
    if (config.hasMaxEdgeLength && !std::isfinite(config.maxEdgeLength)) {
        outError = {"INVALID_INPUT", "tessellate: maxEdgeLength must be finite", 0, {}};
        return false;
    }
    if (config.hasMaxAspectRatio &&
        (!std::isfinite(config.maxAspectRatio) || config.maxAspectRatio < 0.0)) {
        outError = {"INVALID_INPUT", "tessellate: maxAspectRatio must be >= 0", 0, {}};
        return false;
    }

    const double bboxDiag = ComputeBrepDiagonal(brep);
    SmTessellationParams params = BuildTessellationParams(config, bboxDiag);

    SmTArray<SmFace*> brepFaces;
    brep->GetFaces(brepFaces);

    // Empty B-Rep (e.g. a boolean subtract that consumed the entire target, or an empty
    // intersection) or wire-only B-Rep has zero faces; SmApiTessellate returns SM_ERR (1001)
    // on zero-face B-Reps. Return empty faces cleanly and still extract any edges/vertices.
    if (brepFaces.GetSize() == 0) {
        outResult.faces.clear();
        ExtractWatertightEdges(brep, nullptr, params.dCurveAngleTolDeg, outResult.edges);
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

    SmPolyBrep* rawPoly = nullptr;
    SmTArray<SmTessellationFailure> failures;
    SmTessellationReport report;

    // 1) Primary pass: require complete watertight tessellation.
    SmApiStatus status = SmApiTessellate(brep, rawPoly, params, FALSE, &failures, &report);

    // 2) Resilience fallback: allow partial output when a single degenerate face fails.
    if (status != SM_SUCCESS || rawPoly == nullptr) {
        failures.RemoveAll();
        report = SmTessellationReport();
        status = SmApiTessellate(brep, rawPoly, params, TRUE, &failures, &report);
    }

    // 3) Secondary fallback: relax optional edge/aspect caps if they triggered failure.
    if ((status != SM_SUCCESS || rawPoly == nullptr) &&
        (params.dMaxAspectRatio > 0.0 || params.dMaxEdgeLength != 0.0)) {
        SmTessellationParams relaxed = params;
        relaxed.dMaxAspectRatio = 0.0;
        relaxed.dMaxEdgeLength = 0.0;
        failures.RemoveAll();
        report = SmTessellationReport();
        status = SmApiTessellate(brep, rawPoly, relaxed, TRUE, &failures, &report);
    }

    // 4) Angle-only fallback: disable chord-height cap (can fail on sliver boolean faces at coarse preview tol).
    if (status != SM_SUCCESS || rawPoly == nullptr) {
        SmTessellationParams angleOnly;
        angleOnly.dChordHeightTol = 0.0;
        angleOnly.dCurveAngleTolDeg = 15.0;
        angleOnly.dSurfaceAngleTolDeg = 15.0;
        angleOnly.dMaxEdgeLength = 0.0;
        angleOnly.dMaxAspectRatio = 0.0;
        failures.RemoveAll();
        report = SmTessellationReport();
        status = SmApiTessellate(brep, rawPoly, angleOnly, TRUE, &failures, &report);
    }

    // 5) SMLib default parameters fallback.
    if (status != SM_SUCCESS || rawPoly == nullptr) {
        SmTessellationParams defaults;
        failures.RemoveAll();
        report = SmTessellationReport();
        status = SmApiTessellate(brep, rawPoly, defaults, TRUE, &failures, &report);
    }

    ScopedPolyBrep polyBrep(rawPoly);
    if (status != SM_SUCCESS || !polyBrep) {
        outError = MapSmStatus(status, "tessellate", "TESSELLATION_FAILED");
        return false;
    }

    // Build face accumulator table ordered by B-Rep faces.
    std::unordered_map<uint32_t, size_t> faceIdToIdx;
    std::vector<FaceAccumulator> accumulators;
    accumulators.reserve(brepFaces.GetSize());
    for (ULONG i = 0; i < brepFaces.GetSize(); ++i) {
        uint32_t fid = GetTopologyId(brepFaces[i]);
        if (fid == 0) fid = static_cast<uint32_t>(i + 1);
        if (faceIdToIdx.find(fid) == faceIdToIdx.end()) {
            FaceAccumulator acc;
            acc.data.faceId = fid;
            faceIdToIdx[fid] = accumulators.size();
            accumulators.push_back(std::move(acc));
        }
    }

    SmTArray<SmPolyFace*> polyFaces;
    polyBrep->GetPolyFaces(polyFaces);

    SmTArray<SmPolyEdge*> loopEdges;
    std::vector<SmPolyVertex*> loopVerts;
    std::vector<SmPoint3d> loopPts;
    std::vector<std::array<size_t, 3>> polyTris;

    for (ULONG i = 0; i < polyFaces.GetSize(); ++i) {
        SmPolyFace* polyFace = polyFaces[i];
        if (polyFace == nullptr) continue;

        SmPolyLoop* outerLoop = polyFace->GetOuterPolyLoop();
        if (outerLoop == nullptr) continue;

        loopEdges.RemoveAll();
        outerLoop->GetPolyEdges(loopEdges);
        const ULONG nEdges = loopEdges.GetSize();
        if (nEdges < 3) continue;

        loopVerts.clear();
        loopPts.clear();
        loopVerts.reserve(nEdges);
        loopPts.reserve(nEdges);

        bool hasInvalidPt = false;
        for (ULONG j = 0; j < nEdges; ++j) {
            SmPolyEdge* pe = loopEdges[j];
            if (pe == nullptr) {
                hasInvalidPt = true;
                break;
            }
            SmPolyVertex* pv = pe->GetStartPolyVertex();
            if (pv == nullptr) {
                hasInvalidPt = true;
                break;
            }
            const SmPoint3d& pt = pv->GetPoint();
            if (!IsFinitePoint(pt)) {
                hasInvalidPt = true;
                break;
            }
            if (!loopVerts.empty() && loopVerts.back() == pv) continue;
            loopVerts.push_back(pv);
            loopPts.push_back(pt);
        }
        if (hasInvalidPt) continue;
        if (loopVerts.size() > 1 && loopVerts.front() == loopVerts.back()) {
            loopVerts.pop_back();
            loopPts.pop_back();
        }
        if (loopVerts.size() < 3) continue;

        SmFace* origFace = polyFace->GetOriginalFace();
        uint32_t fid = origFace != nullptr ? GetTopologyId(origFace) : 0;
        if (fid == 0) fid = 1;

        auto it = faceIdToIdx.find(fid);
        if (it == faceIdToIdx.end()) {
            FaceAccumulator acc;
            acc.data.faceId = fid;
            faceIdToIdx[fid] = accumulators.size();
            accumulators.push_back(std::move(acc));
            it = faceIdToIdx.find(fid);
        }
        FaceAccumulator& acc = accumulators[it->second];

        // Fallback polygon normal from SmPolyFace if a vertex lacks an exact face-varying normal.
        double polyFallbackN[3] = {0.0, 0.0, 1.0};
        SmVector3d pfNorm = polyFace->GetNormal(TRUE, FALSE);
        double pfnx = pfNorm[0], pfny = pfNorm[1], pfnz = pfNorm[2];
        bool hasPolyFallbackN = NormalizeVec(pfnx, pfny, pfnz);
        if (hasPolyFallbackN) {
            polyFallbackN[0] = pfnx;
            polyFallbackN[1] = pfny;
            polyFallbackN[2] = pfnz;
        }

        TriangulatePolygonLoop(loopPts, polyTris);

        for (const auto& tri : polyTris) {
            SmPolyVertex* pv0 = loopVerts[tri[0]];
            SmPolyVertex* pv1 = loopVerts[tri[1]];
            SmPolyVertex* pv2 = loopVerts[tri[2]];
            const SmPoint3d& p0 = loopPts[tri[0]];
            const SmPoint3d& p1 = loopPts[tri[1]];
            const SmPoint3d& p2 = loopPts[tri[2]];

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

            double n0[3], n1[3], n2[3];
            bool ok0 = ExtractFaceVaryingNormal(pv0, origFace, polyFace, n0);
            bool ok1 = ExtractFaceVaryingNormal(pv1, origFace, polyFace, n1);
            bool ok2 = ExtractFaceVaryingNormal(pv2, origFace, polyFace, n2);

            if (!ok0) {
                if (hasPolyFallbackN) {
                    n0[0] = polyFallbackN[0]; n0[1] = polyFallbackN[1]; n0[2] = polyFallbackN[2];
                } else {
                    n0[0] = triNx; n0[1] = triNy; n0[2] = triNz;
                }
            }
            if (!ok1) {
                if (hasPolyFallbackN) {
                    n1[0] = polyFallbackN[0]; n1[1] = polyFallbackN[1]; n1[2] = polyFallbackN[2];
                } else {
                    n1[0] = triNx; n1[1] = triNy; n1[2] = triNz;
                }
            }
            if (!ok2) {
                if (hasPolyFallbackN) {
                    n2[0] = polyFallbackN[0]; n2[1] = polyFallbackN[1]; n2[2] = polyFallbackN[2];
                } else {
                    n2[0] = triNx; n2[1] = triNy; n2[2] = triNz;
                }
            }

            if (ok0 || ok1 || ok2) {
                double avgNx = (ok0 ? n0[0] : 0.0) + (ok1 ? n1[0] : 0.0) + (ok2 ? n2[0] : 0.0);
                double avgNy = (ok0 ? n0[1] : 0.0) + (ok1 ? n1[1] : 0.0) + (ok2 ? n2[1] : 0.0);
                double avgNz = (ok0 ? n0[2] : 0.0) + (ok1 ? n1[2] : 0.0) + (ok2 ? n2[2] : 0.0);
                if (NormalizeVec(avgNx, avgNy, avgNz)) {
                    acc.windingVote += (triNx * avgNx + triNy * avgNy + triNz * avgNz) * area;
                }
            }

            uint32_t idx0 = acc.GetOrAddVertex(pv0, p0, n0);
            uint32_t idx1 = acc.GetOrAddVertex(pv1, p1, n1);
            uint32_t idx2 = acc.GetOrAddVertex(pv2, p2, n2);

            acc.data.indices.push_back(idx0);
            acc.data.indices.push_back(idx1);
            acc.data.indices.push_back(idx2);
        }
    }

    outResult.faces.clear();
    outResult.faces.reserve(accumulators.size());
    for (auto& acc : accumulators) {
        acc.FinalizeWinding();
        outResult.faces.push_back(std::move(acc.data));
    }

    // Extract watertight boundary polylines directly from SmPolyBrep.
    ExtractWatertightEdges(brep, polyBrep.get(), params.dCurveAngleTolDeg, outResult.edges);

    // Extract B-Rep vertices.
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
