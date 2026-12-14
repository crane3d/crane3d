#include "topology_id.h"

#include <SmApiGeneral.h>
#include <SmBrep.h>
#include <SmEdge.h>
#include <SmFace.h>
#include <SmVertex.h>

#include <atomic>

namespace crane::smlib {

namespace {

std::atomic<uint32_t> gNextTopologyId{1};

void EnsureTopologyId(SmAObject* obj, const SmContext& ctx) {
    if (obj == nullptr) return;
    if (obj->FindAttribute(kCraneTopologyIdAttrId) != nullptr) {
        return;
    }
    uint32_t id = AllocateNextTopologyId();
    auto* attr = new (ctx) CraneTopologyIdAttr(id);
    obj->AddAttribute(attr);
}

}  // namespace

uint32_t AllocateNextTopologyId() {
    uint32_t id = gNextTopologyId.fetch_add(1, std::memory_order_relaxed);
    if (id == 0) {
        id = gNextTopologyId.fetch_add(1, std::memory_order_relaxed);
    }
    return id;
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

}  // namespace crane::smlib
