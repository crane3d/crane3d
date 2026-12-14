#pragma once

#include "common.h"
#include "error_mapper.h"

#include <array>

class SmBrep;

namespace crane::smlib {

bool CreateBoxBrep(
    const Vec3& center,
    const Vec3& size,
    SmBrep*& outBrep,
    MappedError& outError
);

bool CreateSphereBrep(
    const Vec3& center,
    double radius,
    SmBrep*& outBrep,
    MappedError& outError
);

bool CreateCylinderBrep(
    const Vec3& origin,
    const Vec3& axis,
    double radius,
    double height,
    SmBrep*& outBrep,
    MappedError& outError
);

bool CreateConeBrep(
    const Vec3& origin,
    const Vec3& axis,
    double bottomRadius,
    double topRadius,
    double height,
    SmBrep*& outBrep,
    MappedError& outError
);

bool CreateTorusBrep(
    const Vec3& center,
    const Vec3& axis,
    double majorRadius,
    double minorRadius,
    SmBrep*& outBrep,
    MappedError& outError
);

bool CloneBrep(
    const SmBrep* source,
    SmBrep*& outBrep,
    MappedError& outError
);

// Column-major 4x4 matrix (THREE.Matrix4.elements). Clones source first (CoW).
bool TransformBrep(
    const SmBrep* source,
    const std::array<double, 16>& mat4,
    SmBrep*& outBrep,
    MappedError& outError
);

}  // namespace crane::smlib
