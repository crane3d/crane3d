#pragma once

#include "common.h"

#include <cstddef>
#include <cstdint>
#include <vector>

class SmBrep;
class SmCurve;
class SmSurface;

namespace crane::smlib {

struct HandleStats {
    size_t activeBrepCount = 0;
    size_t activeCurveCount = 0;
    size_t activeSurfaceCount = 0;
    uint64_t totalAllocated = 0;
    uint64_t totalDisposed = 0;
};

class HandleTable {
public:
    static HandleTable& Instance();

    KernelHandle InsertBrep(SmBrep* brep);
    KernelHandle InsertCurve(SmCurve* curve);
    KernelHandle InsertSurface(SmSurface* surface);

    SmBrep* GetBrep(const KernelHandle& h) const;
    SmCurve* GetCurve(const KernelHandle& h) const;
    SmSurface* GetSurface(const KernelHandle& h) const;

    bool Dispose(const KernelHandle& h);
    void DisposeAll();
    HandleStats GetStats() const;

private:
    HandleTable() = default;
    ~HandleTable();

    HandleTable(const HandleTable&) = delete;
    HandleTable& operator=(const HandleTable&) = delete;

    KernelHandle InsertRaw(HandleKind kind, void* ptr);

    struct Slot {
        uint32_t generation = 1;
        HandleKind kind = HandleKind::Brep;
        void* ptr = nullptr;
        bool occupied = false;
    };

    std::vector<Slot> slots_;
    std::vector<uint32_t> freeList_;
    HandleStats stats_;
};

}  // namespace crane::smlib
