#include "handle_table.h"

#include <SmBrep.h>
#include <SmCurve.h>
#include <SmSurface.h>

namespace crane::smlib {

HandleTable& HandleTable::Instance() {
    static HandleTable instance;
    return instance;
}

HandleTable::~HandleTable() {
    DisposeAll();
}

KernelHandle HandleTable::InsertRaw(HandleKind kind, void* ptr) {
    uint32_t index = 0;
    if (!freeList_.empty()) {
        index = freeList_.back();
        freeList_.pop_back();
    } else {
        index = static_cast<uint32_t>(slots_.size());
        slots_.emplace_back();
    }

    Slot& slot = slots_[index];
    slot.kind = kind;
    slot.ptr = ptr;
    slot.occupied = true;

    stats_.totalAllocated++;
    switch (kind) {
        case HandleKind::Brep:
            stats_.activeBrepCount++;
            break;
        case HandleKind::Curve:
            stats_.activeCurveCount++;
            break;
        case HandleKind::Surface:
            stats_.activeSurfaceCount++;
            break;
    }

    KernelHandle handle;
    handle.index = index;
    handle.generation = slot.generation;
    handle.kind = kind;
    return handle;
}

KernelHandle HandleTable::InsertBrep(SmBrep* brep) {
    return InsertRaw(HandleKind::Brep, brep);
}

KernelHandle HandleTable::InsertCurve(SmCurve* curve) {
    return InsertRaw(HandleKind::Curve, curve);
}

KernelHandle HandleTable::InsertSurface(SmSurface* surface) {
    return InsertRaw(HandleKind::Surface, surface);
}

SmBrep* HandleTable::GetBrep(const KernelHandle& h) const {
    if (h.index >= slots_.size()) return nullptr;
    const Slot& slot = slots_[h.index];
    if (!slot.occupied || slot.generation != h.generation || slot.kind != HandleKind::Brep) {
        return nullptr;
    }
    return static_cast<SmBrep*>(slot.ptr);
}

SmCurve* HandleTable::GetCurve(const KernelHandle& h) const {
    if (h.index >= slots_.size()) return nullptr;
    const Slot& slot = slots_[h.index];
    if (!slot.occupied || slot.generation != h.generation || slot.kind != HandleKind::Curve) {
        return nullptr;
    }
    return static_cast<SmCurve*>(slot.ptr);
}

SmSurface* HandleTable::GetSurface(const KernelHandle& h) const {
    if (h.index >= slots_.size()) return nullptr;
    const Slot& slot = slots_[h.index];
    if (!slot.occupied || slot.generation != h.generation || slot.kind != HandleKind::Surface) {
        return nullptr;
    }
    return static_cast<SmSurface*>(slot.ptr);
}

bool HandleTable::Dispose(const KernelHandle& h) {
    if (h.index >= slots_.size()) return false;
    Slot& slot = slots_[h.index];
    if (!slot.occupied || slot.generation != h.generation) {
        return false;
    }

    void* ptr = slot.ptr;
    HandleKind kind = slot.kind;
    slot.ptr = nullptr;
    slot.occupied = false;
    slot.generation++;
    if (slot.generation == 0) {
        slot.generation = 1;
    }
    freeList_.push_back(h.index);

    switch (kind) {
        case HandleKind::Brep:
            delete static_cast<SmBrep*>(ptr);
            if (stats_.activeBrepCount > 0) stats_.activeBrepCount--;
            break;
        case HandleKind::Curve:
            delete static_cast<SmCurve*>(ptr);
            if (stats_.activeCurveCount > 0) stats_.activeCurveCount--;
            break;
        case HandleKind::Surface:
            delete static_cast<SmSurface*>(ptr);
            if (stats_.activeSurfaceCount > 0) stats_.activeSurfaceCount--;
            break;
    }
    stats_.totalDisposed++;
    return true;
}

void HandleTable::DisposeAll() {
    for (uint32_t i = 0; i < static_cast<uint32_t>(slots_.size()); ++i) {
        if (slots_[i].occupied) {
            KernelHandle h{i, slots_[i].generation, slots_[i].kind};
            Dispose(h);
        }
    }
}

HandleStats HandleTable::GetStats() const {
    return stats_;
}

}  // namespace crane::smlib
