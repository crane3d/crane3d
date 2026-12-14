#pragma once

#include <SmAttribute.h>

#include <cstdint>

class SmBrep;
class SmFace;
class SmEdge;
class SmVertex;
class SmAObject;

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

uint32_t AllocateNextTopologyId();
void AssignInitialTopologyIds(SmBrep* brep);
uint32_t GetTopologyId(const SmAObject* obj);
uint32_t GetTopologyId(const SmFace* face);
uint32_t GetTopologyId(const SmEdge* edge);
uint32_t GetTopologyId(const SmVertex* vertex);

SmFace* FindFaceByTopologyId(SmBrep* brep, uint32_t faceId);
SmEdge* FindEdgeByTopologyId(SmBrep* brep, uint32_t edgeId);

}  // namespace crane::smlib
