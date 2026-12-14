#pragma once

#include <SmApiGeneral.h>
#include <SmAttribute.h>

#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

class SmBrep;
class SmFace;
class SmEdge;
class SmVertex;
class SmAObject;
class SmTopology;
class SmTrackTopologyChanges;

namespace crane::smlib {

// Custom application attribute ID (> 10000 per SmAttribute.h guidelines).
constexpr ULONG kCraneTopologyIdAttrId = SM_AI_USER_1 + 101;

class CraneTopologyIdAttr : public SmLongAttribute {
public:
    explicit CraneTopologyIdAttr(uint32_t topoId)
        : SmLongAttribute(kCraneTopologyIdAttrId, static_cast<long>(topoId), SM_AB_COPY) {}

    ~CraneTopologyIdAttr() override = default;

    SmAttribute* MakeCopy(const SmContext& crContext) const override {
        return new (crContext) CraneTopologyIdAttr(static_cast<uint32_t>(m_lValue));
    }

    uint32_t GetTopologyId() const { return static_cast<uint32_t>(m_lValue); }
    void SetTopologyId(uint32_t id) { m_lValue = static_cast<long>(id); }
};

struct TopologyChangeRecord {
    std::vector<uint32_t> createdFaces;
    std::vector<uint32_t> createdEdges;
    std::vector<uint32_t> deletedFaces;
    std::vector<uint32_t> deletedEdges;
    std::unordered_map<uint32_t, std::vector<uint32_t>> splitFaces;
    std::unordered_map<uint32_t, std::vector<uint32_t>> splitEdges;
};

struct FaceFingerprint {
    std::string surfaceType;
    int64_t cx = 0;
    int64_t cy = 0;
    int64_t cz = 0;
    int64_t area = 0;
    uint32_t faceId = 0;
    bool matched = false;
};

struct TopologyTrackingSession {
    SmBrep* targetBrep = nullptr;
    std::unique_ptr<SmTrackTopologyChanges> tracker;
    std::unordered_map<const SmTopology*, uint32_t> preFacePtrToId;
    std::unordered_map<const SmTopology*, uint32_t> preEdgePtrToId;
    std::unordered_set<uint32_t> preFaceIds;
    std::unordered_set<uint32_t> preEdgeIds;
    std::vector<FaceFingerprint> preFaceFingerprints;

    TopologyTrackingSession();
    ~TopologyTrackingSession();
    TopologyTrackingSession(TopologyTrackingSession&&) noexcept;
    TopologyTrackingSession& operator=(TopologyTrackingSession&&) noexcept;
    TopologyTrackingSession(const TopologyTrackingSession&) = delete;
    TopologyTrackingSession& operator=(const TopologyTrackingSession&) = delete;
};

uint32_t AllocateNextTopologyId();
void SetTopologyId(SmAObject* obj, uint32_t id);
void AssignInitialTopologyIds(SmBrep* brep);

uint32_t GetTopologyId(const SmAObject* obj);
uint32_t GetTopologyId(const SmFace* face);
uint32_t GetTopologyId(const SmEdge* edge);
uint32_t GetTopologyId(const SmVertex* vertex);

SmFace* FindFaceByTopologyId(SmBrep* brep, uint32_t faceId);
SmEdge* FindEdgeByTopologyId(SmBrep* brep, uint32_t edgeId);

// Deep-copies src into dst using SmCopyBrepMap and propagates CraneTopologyIdAttr 1:1.
SmApiStatus CopyBrepWithTopologyIds(const SmBrep* src, SmBrep*& dst);

// Layer 2 + Layer 3 topology change tracking across mutating SMLib operations.
std::unique_ptr<TopologyTrackingSession> BeginTopologyTracking(SmBrep* brep);
void FinalizeTopologyTracking(
    std::unique_ptr<TopologyTrackingSession> session,
    SmBrep* result,
    TopologyChangeRecord& outRecord
);

// Snapshot / restore topology ID tables for serialization (T2.5).
struct TopologyIdTable {
    std::vector<uint32_t> faceIds;
    std::vector<uint32_t> edgeIds;
    std::vector<uint32_t> vertexIds;
};

TopologyIdTable ExportTopologyIdTable(const SmBrep* brep);
void ApplyTopologyIdTable(SmBrep* brep, const TopologyIdTable& table);

}  // namespace crane::smlib
