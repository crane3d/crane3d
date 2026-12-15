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


bool CreateBoxFromCornersBrep(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3,
    const Vec3& p4,
    SmBrep*& outBrep,
    MappedError& outError
);

bool CreateCylinderFromPointsBrep(
    const Vec3& baseCenter,
    const Vec3& radiusPoint,
    const Vec3& heightPoint,
    SmBrep*& outBrep,
    MappedError& outError
);

std::array<double, 16> MakeTranslationMat4(const Vec3& delta);
std::array<double, 16> MakeRotationAxisMat4(const Vec3& pivot, const Vec3& axis, double angleRad);
std::array<double, 16> MakeScaleMat4(const Vec3& pivot, const Vec3& scale);
std::array<double, 16> MakePlaceMat4(
    const Vec3& fromOrigin,
    const Vec3& fromX,
    const Vec3& fromZ,
    const Vec3& toOrigin,
    const Vec3& toX,
    const Vec3& toZ,
    double scale,
    bool flip,
    double offset,
    double angleRad
);

}  // namespace crane::smlib
