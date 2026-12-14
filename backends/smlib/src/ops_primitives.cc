#include "ops_primitives.h"

#include "ownership_guard.h"
#include "topology_id.h"

#include <SmApiGeneral.h>
#include <SmApiPrimitives.h>
#include <SmApiQueries.h>
#include <SmAxis2Placement.h>
#include <SmBrep.h>
#include <SmVector3d.h>

#include <algorithm>
#include <cmath>

namespace crane::smlib {

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kEpsilon = 1.0e-12;

bool IsFiniteVec3(const Vec3& v) {
    return std::isfinite(v[0]) && std::isfinite(v[1]) && std::isfinite(v[2]);
}

bool AlignZAxisToDirection(
    SmBrep* brep,
    const Vec3& pivot,
    const Vec3& axis,
    const std::string& opName,
    MappedError& outError
) {
    if (!IsFiniteVec3(axis)) {
        outError = {"INVALID_INPUT", opName + ": axis must be finite", 0};
        return false;
    }
    double len = std::sqrt(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]);
    if (len < kEpsilon) {
        outError = {"INVALID_INPUT", opName + ": axis must be non-zero", 0};
        return false;
    }
    double dx = axis[0] / len;
    double dy = axis[1] / len;
    double dz = axis[2] / len;

    if (dz > 1.0 - 1.0e-10) {
        return true;  // Already +Z
    }

    SmVector3d refPt(pivot[0], pivot[1], pivot[2]);
    SmVector3d rotAxis;
    double angleDeg = 0.0;
    if (dz < -1.0 + 1.0e-10) {
        rotAxis = SmVector3d(1.0, 0.0, 0.0);
        angleDeg = 180.0;
    } else {
        // cross((0, 0, 1), (dx, dy, dz)) = (-dy, dx, 0)
        rotAxis = SmVector3d(-dy, dx, 0.0);
        double clamped = std::max(-1.0, std::min(1.0, dz));
        angleDeg = std::acos(clamped) * (180.0 / kPi);
    }

    SmApiStatus status = SmApiRotate(brep, refPt, rotAxis, angleDeg);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, opName);
        return false;
    }
    return true;
}

}  // namespace

bool CreateBoxBrep(
    const Vec3& center,
    const Vec3& size,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (!IsFiniteVec3(center) || !IsFiniteVec3(size) ||
        size[0] <= 0.0 || size[1] <= 0.0 || size[2] <= 0.0) {
        outError = {"INVALID_INPUT", "createBox: center must be finite and size components must be > 0", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmVector3d lowerLeft(
        center[0] - 0.5 * size[0],
        center[1] - 0.5 * size[1],
        center[2] - 0.5 * size[2]
    );
    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiCreateBox(lowerLeft, size[0], size[1], size[2], raw);
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createBox");
        return false;
    }
    AssignInitialTopologyIds(guard.get());
    outBrep = guard.release();
    return true;
}

bool CreateSphereBrep(
    const Vec3& center,
    double radius,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (!IsFiniteVec3(center) || !std::isfinite(radius) || radius <= 0.0) {
        outError = {"INVALID_INPUT", "createSphere: center must be finite and radius must be > 0", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiCreateSphere(SmVector3d(center[0], center[1], center[2]), radius, raw);
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createSphere");
        return false;
    }
    AssignInitialTopologyIds(guard.get());
    outBrep = guard.release();
    return true;
}

bool CreateCylinderBrep(
    const Vec3& origin,
    const Vec3& axis,
    double radius,
    double height,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (!IsFiniteVec3(origin) || !std::isfinite(radius) || !std::isfinite(height) ||
        radius <= 0.0 || height <= 0.0) {
        outError = {"INVALID_INPUT", "createCylinder: radius and height must be > 0", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiCreateCylinder(
        SmVector3d(origin[0], origin[1], origin[2]),
        radius,
        height,
        raw
    );
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createCylinder");
        return false;
    }
    if (!AlignZAxisToDirection(guard.get(), origin, axis, "createCylinder", outError)) {
        return false;
    }
    AssignInitialTopologyIds(guard.get());
    outBrep = guard.release();
    return true;
}

bool CreateConeBrep(
    const Vec3& origin,
    const Vec3& axis,
    double bottomRadius,
    double topRadius,
    double height,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (!IsFiniteVec3(origin) || !std::isfinite(bottomRadius) || !std::isfinite(topRadius) ||
        !std::isfinite(height) || bottomRadius < 0.0 || topRadius < 0.0 ||
        (bottomRadius <= 0.0 && topRadius <= 0.0) || height <= 0.0) {
        outError = {"INVALID_INPUT", "createCone: radii must be >= 0 (not both 0) and height > 0", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiCreateCone(
        SmVector3d(origin[0], origin[1], origin[2]),
        bottomRadius,
        topRadius,
        height,
        raw
    );
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createCone");
        return false;
    }
    if (!AlignZAxisToDirection(guard.get(), origin, axis, "createCone", outError)) {
        return false;
    }
    AssignInitialTopologyIds(guard.get());
    outBrep = guard.release();
    return true;
}

bool CreateTorusBrep(
    const Vec3& center,
    const Vec3& axis,
    double majorRadius,
    double minorRadius,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (!IsFiniteVec3(center) || !std::isfinite(majorRadius) || !std::isfinite(minorRadius) ||
        majorRadius <= 0.0 || minorRadius <= 0.0 || minorRadius >= majorRadius) {
        outError = {"INVALID_INPUT", "createTorus: require 0 < minorRadius < majorRadius", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiCreateTorus(
        SmVector3d(center[0], center[1], center[2]),
        majorRadius,
        minorRadius,
        raw
    );
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createTorus");
        return false;
    }
    if (!AlignZAxisToDirection(guard.get(), center, axis, "createTorus", outError)) {
        return false;
    }
    AssignInitialTopologyIds(guard.get());
    outBrep = guard.release();
    return true;
}

bool CloneBrep(
    const SmBrep* source,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "cloneHandle: source handle is invalid", 0};
        return false;
    }
    SmBrep* raw = nullptr;
    SmApiStatus status = SmApiBrepCopy(source, raw);
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "cloneHandle");
        return false;
    }
    AssignInitialTopologyIds(guard.get());
    outBrep = guard.release();
    return true;
}

bool TransformBrep(
    const SmBrep* source,
    const std::array<double, 16>& mat4,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    for (double v : mat4) {
        if (!std::isfinite(v)) {
            outError = {"INVALID_INPUT", "transformHandle: matrix contains non-finite values", 0};
            return false;
        }
    }

    SmBrep* rawCopy = nullptr;
    if (!CloneBrep(source, rawCopy, outError)) {
        return false;
    }
    ScopedBrep guard(rawCopy);

    // Extract column lengths (scale factors) from column-major 4x4 matrix.
    double sx = std::sqrt(mat4[0] * mat4[0] + mat4[1] * mat4[1] + mat4[2] * mat4[2]);
    double sy = std::sqrt(mat4[4] * mat4[4] + mat4[5] * mat4[5] + mat4[6] * mat4[6]);
    double sz = std::sqrt(mat4[8] * mat4[8] + mat4[9] * mat4[9] + mat4[10] * mat4[10]);
    if (sx < kEpsilon || sy < kEpsilon || sz < kEpsilon) {
        outError = {"INVALID_INPUT", "transformHandle: degenerate (zero-scale) matrix", 0};
        return false;
    }

    // Apply scale first in local frame if non-unit scale is present.
    if (std::abs(sx - 1.0) > 1.0e-9 || std::abs(sy - 1.0) > 1.0e-9 || std::abs(sz - 1.0) > 1.0e-9) {
        SmApiStatus scaleStatus = SmApiScale(guard.get(), SmVector3d(sx, sy, sz));
        if (scaleStatus != SM_SUCCESS) {
            outError = MapSmStatus(scaleStatus, "transformHandle");
            return false;
        }
    }

    double rigid[16] = {
        mat4[0] / sx, mat4[1] / sx, mat4[2] / sx, 0.0,
        mat4[4] / sy, mat4[5] / sy, mat4[6] / sy, 0.0,
        mat4[8] / sz, mat4[9] / sz, mat4[10] / sz, 0.0,
        mat4[12],     mat4[13],     mat4[14],     1.0,
    };

    SmAxis2Placement placement;
    placement.SetFrom4x4(rigid);
    SmApiStatus status = SmApiTransform(guard.get(), placement);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "transformHandle");
        return false;
    }

    outBrep = guard.release();
    return true;
}

}  // namespace crane::smlib
