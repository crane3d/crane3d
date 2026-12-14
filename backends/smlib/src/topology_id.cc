#include "topology_id.h"

#include <SmApiGeneral.h>
#include <SmApiQueries.h>
#include <SmBrep.h>
#include <SmBSplineSurface.h>
#include <SmCone.h>
#include <SmCopyBrepMap.h>
#include <SmCylinder.h>
#include <SmEdge.h>
#include <SmFace.h>
#include <SmPlane.h>
#include <SmSphere.h>
#include <SmSurface.h>
#include <SmTorus.h>
#include <SmTrackTopologyChanges.h>
#include <SmVertex.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <functional>

namespace crane::smlib {

namespace {

std::atomic<uint32_t> gNextTopologyId{1};

std::string ClassifySurfaceTypeForFingerprint(const SmSurface* surf) {
    if (surf == nullptr) return "other";
    if (surf->IsKindOf(SmPlane_TYPE)) return "plane";
    if (surf->IsKindOf(SmCylinder_TYPE)) return "cylinder";
    if (surf->IsKindOf(SmCone_TYPE)) return "cone";
    if (surf->IsKindOf(SmSphere_TYPE)) return "sphere";
    if (surf->IsKindOf(SmTorus_TYPE)) return "torus";
    if (surf->IsKindOf(SmBSplineSurface_TYPE)) return "nurbs";
    return "other";
}

bool ComputeFaceFingerprint(const SmFace* face, FaceFingerprint& out) {
    if (face == nullptr) return false;
    SmSurface* surf = face->GetSurface();
    out.surfaceType = ClassifySurfaceTypeForFingerprint(surf);

    SmPoint3d minPt(0.0, 0.0, 0.0);
    SmPoint3d maxPt(0.0, 0.0, 0.0);
    if (SmApiFaceBoundingBox(face, FALSE, minPt, maxPt) == SM_SUCCESS) {
        double cx = 0.5 * (minPt[0] + maxPt[0]);
        double cy = 0.5 * (minPt[1] + maxPt[1]);
        double cz = 0.5 * (minPt[2] + maxPt[2]);
        out.cx = static_cast<int64_t>(std::llround(cx * 1000.0));
        out.cy = static_cast<int64_t>(std::llround(cy * 1000.0));
        out.cz = static_cast<int64_t>(std::llround(cz * 1000.0));
    }

    double area = 0.0;
    if (SmApiFaceComputeArea(face, 1.0e-4, area) == SM_SUCCESS && std::isfinite(area)) {
        out.area = static_cast<int64_t>(std::llround(area * 1000.0));
    }
    out.faceId = GetTopologyId(face);
    out.matched = false;
    return true;
}

bool FingerprintsMatch(const FaceFingerprint& a, const FaceFingerprint& b) {
    return a.surfaceType == b.surfaceType &&
           std::llabs(a.cx - b.cx) <= 2 &&
           std::llabs(a.cy - b.cy) <= 2 &&
           std::llabs(a.cz - b.cz) <= 2 &&
           std::llabs(a.area - b.area) <= 5;
}

void EnsureTopologyId(SmAObject* obj, const SmContext& ctx) {
    if (obj == nullptr) return;
    if (obj->FindAttribute(kCraneTopologyIdAttrId) != nullptr) {
        return;
    }
    uint32_t id = AllocateNextTopologyId();
    auto* attr = new (ctx) CraneTopologyIdAttr(id);
    obj->AddAttribute(attr);
}

void AdvanceNextTopologyIdPast(uint32_t usedId) {
    uint32_t cur = gNextTopologyId.load(std::memory_order_relaxed);
    while (cur <= usedId) {
        if (gNextTopologyId.compare_exchange_weak(cur, usedId + 1, std::memory_order_relaxed)) {
            break;
        }
    }
}

}  // namespace

TopologyTrackingSession::TopologyTrackingSession() = default;
TopologyTrackingSession::~TopologyTrackingSession() = default;
TopologyTrackingSession::TopologyTrackingSession(TopologyTrackingSession&&) noexcept = default;
TopologyTrackingSession& TopologyTrackingSession::operator=(TopologyTrackingSession&&) noexcept = default;

uint32_t AllocateNextTopologyId() {
    uint32_t id = gNextTopologyId.fetch_add(1, std::memory_order_relaxed);
    if (id == 0) {
        id = gNextTopologyId.fetch_add(1, std::memory_order_relaxed);
    }
    return id;
}

void SetTopologyId(SmAObject* obj, uint32_t id) {
    if (obj == nullptr || id == 0) return;
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) return;
    AdvanceNextTopologyIdPast(id);
    SmAttribute* existing = obj->FindAttribute(kCraneTopologyIdAttrId);
    if (existing != nullptr) {
        auto* longAttr = static_cast<SmLongAttribute*>(existing);
        longAttr->SetValue(static_cast<long>(id));
        return;
    }
    auto* attr = new (*ctx) CraneTopologyIdAttr(id);
    obj->AddAttribute(attr);
}

void AssignInitialTopologyIds(SmBrep* brep) {
    if (brep == nullptr) return;
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) return;

    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        EnsureTopologyId(faces[i], *ctx);
    }

    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        EnsureTopologyId(edges[i], *ctx);
    }

    SmTArray<SmVertex*> vertices;
    brep->GetVertices(vertices);
    for (ULONG i = 0; i < vertices.GetSize(); ++i) {
        EnsureTopologyId(vertices[i], *ctx);
    }
}

uint32_t GetTopologyId(const SmAObject* obj) {
    if (obj == nullptr) return 0;
    SmAttribute* attr = obj->FindAttribute(kCraneTopologyIdAttrId);
    if (attr == nullptr) return 0;
    auto* longAttr = static_cast<SmLongAttribute*>(attr);
    return static_cast<uint32_t>(longAttr->GetValue());
}

uint32_t GetTopologyId(const SmFace* face) {
    return GetTopologyId(static_cast<const SmAObject*>(face));
}

uint32_t GetTopologyId(const SmEdge* edge) {
    return GetTopologyId(static_cast<const SmAObject*>(edge));
}

uint32_t GetTopologyId(const SmVertex* vertex) {
    return GetTopologyId(static_cast<const SmAObject*>(vertex));
}

SmFace* FindFaceByTopologyId(SmBrep* brep, uint32_t faceId) {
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

SmEdge* FindEdgeByTopologyId(SmBrep* brep, uint32_t edgeId) {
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

SmApiStatus CopyBrepWithTopologyIds(const SmBrep* src, SmBrep*& dst) {
    dst = nullptr;
    if (src == nullptr) {
        return SM_ERR_INVALID_INPUT;
    }
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        return SM_ERR;
    }

    SmCopyBrepMap copyToOrigMap;
    SmBrep* copied = new (*ctx) SmBrep(*src, &copyToOrigMap, nullptr, TRUE, FALSE);
    if (copied == nullptr) {
        return SM_ERR;
    }
    SmStatus copyStatus = copied->GetCopyStatus();
    if (copyStatus != SM_SUCCESS) {
        delete copied;
        return copyStatus;
    }

    auto propagate = [&](SmTopology* copyTopo) {
        if (copyTopo == nullptr) return;
        SmTopology* origTopo = copyToOrigMap.GetAt(copyTopo);
        uint32_t origId = (origTopo != nullptr) ? GetTopologyId(static_cast<const SmAObject*>(origTopo)) : 0;
        if (origId != 0) {
            SetTopologyId(copyTopo, origId);
        } else {
            EnsureTopologyId(copyTopo, *ctx);
        }
    };

    SmTArray<SmFace*> faces;
    copied->GetFaces(faces);
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        propagate(faces[i]);
    }

    SmTArray<SmEdge*> edges;
    copied->GetEdges(edges);
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        propagate(edges[i]);
    }

    SmTArray<SmVertex*> vertices;
    copied->GetVertices(vertices);
    for (ULONG i = 0; i < vertices.GetSize(); ++i) {
        propagate(vertices[i]);
    }

    dst = copied;
    return SM_SUCCESS;
}

std::unique_ptr<TopologyTrackingSession> BeginTopologyTracking(SmBrep* brep) {
    auto session = std::make_unique<TopologyTrackingSession>();
    session->targetBrep = brep;
    if (brep == nullptr) {
        return session;
    }

    AssignInitialTopologyIds(brep);

    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    session->preFaceFingerprints.reserve(faces.GetSize());
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        SmFace* f = faces[i];
        uint32_t fid = GetTopologyId(f);
        if (fid != 0) {
            session->preFacePtrToId[f] = fid;
            session->preFaceIds.insert(fid);
            FaceFingerprint fp;
            if (ComputeFaceFingerprint(f, fp)) {
                session->preFaceFingerprints.push_back(std::move(fp));
            }
        }
    }

    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        SmEdge* e = edges[i];
        uint32_t eid = GetTopologyId(e);
        if (eid != 0) {
            session->preEdgePtrToId[e] = eid;
            session->preEdgeIds.insert(eid);
        }
    }

    session->tracker = std::make_unique<SmTrackTopologyChanges>(brep, TRUE);
    return session;
}

void FinalizeTopologyTracking(
    std::unique_ptr<TopologyTrackingSession> session,
    SmBrep* result,
    TopologyChangeRecord& outRecord
) {
    outRecord = TopologyChangeRecord{};
    if (session && session->tracker && session->tracker->IsTracking()) {
        session->tracker->StopTracking();
    }
    if (result == nullptr) {
        return;
    }

    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        return;
    }

    // Collect live faces and edges in result.
    SmTArray<SmFace*> liveFacesArr;
    SmTArray<SmEdge*> liveEdgesArr;
    SmTArray<SmVertex*> liveVertsArr;
    result->GetFaces(liveFacesArr);
    result->GetEdges(liveEdgesArr);
    result->GetVertices(liveVertsArr);

    std::unordered_set<const SmTopology*> liveFaceSet;
    std::unordered_set<const SmTopology*> liveEdgeSet;
    for (ULONG i = 0; i < liveFacesArr.GetSize(); ++i) liveFaceSet.insert(liveFacesArr[i]);
    for (ULONG i = 0; i < liveEdgesArr.GetSize(); ++i) liveEdgeSet.insert(liveEdgesArr[i]);

    // Map split events from SmTrackTopologyChanges.
    std::unordered_map<const SmTopology*, uint32_t> splitChildToOrigFace;
    std::unordered_map<const SmTopology*, uint32_t> splitChildToOrigEdge;

    if (session && session->tracker) {
        SmTArray<SmNotifyEvent>* events = session->tracker->GetNotifyEvents();
        if (events != nullptr) {
            for (ULONG i = 0; i < events->GetSize(); ++i) {
                const SmNotifyEvent& ev = (*events)[i];
                if (ev.m_eAction == SM_NO_SPLIT_IN_BREP && ev.m_pData1 != nullptr) {
                    const auto* orig = static_cast<const SmTopology*>(ev.m_pData1);
                    const auto* c1 = static_cast<const SmTopology*>(ev.m_pData2);
                    const auto* c2 = static_cast<const SmTopology*>(ev.m_pData3);

                    // Check face split lineage
                    uint32_t origFaceId = 0;
                    auto itF = session->preFacePtrToId.find(orig);
                    if (itF != session->preFacePtrToId.end()) {
                        origFaceId = itF->second;
                    } else {
                        auto itSF = splitChildToOrigFace.find(orig);
                        if (itSF != splitChildToOrigFace.end()) {
                            origFaceId = itSF->second;
                        }
                    }
                    if (origFaceId != 0) {
                        if (c1 != nullptr) splitChildToOrigFace[c1] = origFaceId;
                        if (c2 != nullptr) splitChildToOrigFace[c2] = origFaceId;
                    }

                    // Check edge split lineage
                    uint32_t origEdgeId = 0;
                    auto itE = session->preEdgePtrToId.find(orig);
                    if (itE != session->preEdgePtrToId.end()) {
                        origEdgeId = itE->second;
                    } else {
                        auto itSE = splitChildToOrigEdge.find(orig);
                        if (itSE != splitChildToOrigEdge.end()) {
                            origEdgeId = itSE->second;
                        }
                    }
                    if (origEdgeId != 0) {
                        if (c1 != nullptr) splitChildToOrigEdge[c1] = origEdgeId;
                        if (c2 != nullptr) splitChildToOrigEdge[c2] = origEdgeId;
                    }
                }
            }
        }
    }

    // Reconcile live faces.
    std::unordered_set<uint32_t> seenFaceIds;
    std::unordered_map<uint32_t, std::vector<SmFace*>> duplicateFaceGroups;

    for (ULONG i = 0; i < liveFacesArr.GetSize(); ++i) {
        SmFace* f = liveFacesArr[i];
        uint32_t fid = GetTopologyId(f);
        auto splitIt = splitChildToOrigFace.find(f);

        if (splitIt != splitChildToOrigFace.end()) {
            uint32_t origId = splitIt->second;
            if (fid == 0 || fid == origId || seenFaceIds.count(fid)) {
                fid = AllocateNextTopologyId();
                SetTopologyId(f, fid);
            }
            seenFaceIds.insert(fid);
            outRecord.splitFaces[origId].push_back(fid);
            continue;
        }

        if (fid != 0) {
            if (seenFaceIds.count(fid)) {
                // Duplicate ID on two live faces (e.g. from implicit split): allocate new ID and record split.
                uint32_t origId = fid;
                uint32_t newId = AllocateNextTopologyId();
                SetTopologyId(f, newId);
                seenFaceIds.insert(newId);
                auto& vec = outRecord.splitFaces[origId];
                if (std::find(vec.begin(), vec.end(), origId) == vec.end()) {
                    vec.push_back(origId);
                }
                vec.push_back(newId);
            } else {
                seenFaceIds.insert(fid);
                if (session && session->preFaceIds.count(fid) == 0) {
                    outRecord.createdFaces.push_back(fid);
                }
            }
            continue;
        }

        // Layer 3: Geometric fingerprint fallback for faces missing CraneTopologyIdAttr.
        uint32_t matchedId = 0;
        if (session && !session->preFaceFingerprints.empty()) {
            FaceFingerprint fp;
            if (ComputeFaceFingerprint(f, fp)) {
                for (auto& preFp : session->preFaceFingerprints) {
                    if (!preFp.matched && preFp.faceId != 0 &&
                        seenFaceIds.count(preFp.faceId) == 0 &&
                        FingerprintsMatch(fp, preFp)) {
                        preFp.matched = true;
                        matchedId = preFp.faceId;
                        break;
                    }
                }
            }
        }

        if (matchedId != 0) {
            SetTopologyId(f, matchedId);
            seenFaceIds.insert(matchedId);
        } else {
            uint32_t newId = AllocateNextTopologyId();
            SetTopologyId(f, newId);
            seenFaceIds.insert(newId);
            outRecord.createdFaces.push_back(newId);
        }
    }

    // Reconcile live edges.
    std::unordered_set<uint32_t> seenEdgeIds;
    for (ULONG i = 0; i < liveEdgesArr.GetSize(); ++i) {
        SmEdge* e = liveEdgesArr[i];
        uint32_t eid = GetTopologyId(e);
        auto splitIt = splitChildToOrigEdge.find(e);

        if (splitIt != splitChildToOrigEdge.end()) {
            uint32_t origId = splitIt->second;
            if (eid == 0 || eid == origId || seenEdgeIds.count(eid)) {
                eid = AllocateNextTopologyId();
                SetTopologyId(e, eid);
            }
            seenEdgeIds.insert(eid);
            outRecord.splitEdges[origId].push_back(eid);
            continue;
        }

        if (eid != 0) {
            if (seenEdgeIds.count(eid)) {
                uint32_t origId = eid;
                uint32_t newId = AllocateNextTopologyId();
                SetTopologyId(e, newId);
                seenEdgeIds.insert(newId);
                auto& vec = outRecord.splitEdges[origId];
                if (std::find(vec.begin(), vec.end(), origId) == vec.end()) {
                    vec.push_back(origId);
                }
                vec.push_back(newId);
            } else {
                seenEdgeIds.insert(eid);
                if (session && session->preEdgeIds.count(eid) == 0) {
                    outRecord.createdEdges.push_back(eid);
                }
            }
            continue;
        }

        uint32_t newId = AllocateNextTopologyId();
        SetTopologyId(e, newId);
        seenEdgeIds.insert(newId);
        outRecord.createdEdges.push_back(newId);
    }

    // Ensure all live vertices have IDs.
    for (ULONG i = 0; i < liveVertsArr.GetSize(); ++i) {
        EnsureTopologyId(liveVertsArr[i], *ctx);
    }

    // Compute deleted faces and edges.
    if (session) {
        for (uint32_t preFid : session->preFaceIds) {
            if (seenFaceIds.count(preFid) == 0) {
                outRecord.deletedFaces.push_back(preFid);
            }
        }
        for (uint32_t preEid : session->preEdgeIds) {
            if (seenEdgeIds.count(preEid) == 0) {
                outRecord.deletedEdges.push_back(preEid);
            }
        }
    }
}

TopologyIdTable ExportTopologyIdTable(const SmBrep* brep) {
    TopologyIdTable table;
    if (brep == nullptr) return table;

    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    table.faceIds.reserve(faces.GetSize());
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        table.faceIds.push_back(GetTopologyId(faces[i]));
    }

    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    table.edgeIds.reserve(edges.GetSize());
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        table.edgeIds.push_back(GetTopologyId(edges[i]));
    }

    SmTArray<SmVertex*> vertices;
    brep->GetVertices(vertices);
    table.vertexIds.reserve(vertices.GetSize());
    for (ULONG i = 0; i < vertices.GetSize(); ++i) {
        table.vertexIds.push_back(GetTopologyId(vertices[i]));
    }
    return table;
}

void ApplyTopologyIdTable(SmBrep* brep, const TopologyIdTable& table) {
    if (brep == nullptr) return;

    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        if (i < table.faceIds.size() && table.faceIds[i] != 0) {
            SetTopologyId(faces[i], table.faceIds[i]);
        }
    }

    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        if (i < table.edgeIds.size() && table.edgeIds[i] != 0) {
            SetTopologyId(edges[i], table.edgeIds[i]);
        }
    }

    SmTArray<SmVertex*> vertices;
    brep->GetVertices(vertices);
    for (ULONG i = 0; i < vertices.GetSize(); ++i) {
        if (i < table.vertexIds.size() && table.vertexIds[i] != 0) {
            SetTopologyId(vertices[i], table.vertexIds[i]);
        }
    }

    AssignInitialTopologyIds(brep);
}

}  // namespace crane::smlib
