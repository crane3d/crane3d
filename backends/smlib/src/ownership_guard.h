#pragma once

#include <SmBrep.h>
#include <SmCurve.h>
#include <SmPoly.h>
#include <SmSurface.h>

#include <memory>

namespace crane::smlib {

using ScopedBrep = std::unique_ptr<SmBrep>;
using ScopedPolyBrep = std::unique_ptr<SmPolyBrep>;
using ScopedCurve = std::unique_ptr<SmCurve>;
using ScopedSurface = std::unique_ptr<SmSurface>;

}  // namespace crane::smlib
