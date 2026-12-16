#pragma once

#include <SmBrep.h>
#include <SmCurve.h>
#include <SmPoly.h>
#include <SmSurface.h>

#include <memory>

namespace crane::smlib {

struct PolyBrepDeleter {
    void operator()(SmPolyBrep* p) const noexcept {
        if (p != nullptr) {
            p->SetOKBackPtrs(FALSE);
            delete p;
        }
    }
};

using ScopedBrep = std::unique_ptr<SmBrep>;
using ScopedPolyBrep = std::unique_ptr<SmPolyBrep, PolyBrepDeleter>;
using ScopedCurve = std::unique_ptr<SmCurve>;
using ScopedSurface = std::unique_ptr<SmSurface>;

}  // namespace crane::smlib
