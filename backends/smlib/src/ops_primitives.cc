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
    SmApiStatus status = CopyBrepWithTopologyIds(source, raw);
    ScopedBrep guard(raw);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "cloneHandle");
        return false;
    }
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


namespace {

double VecLen(const Vec3& v) {
    return std::sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]);
}

Vec3 VecSub(const Vec3& a, const Vec3& b) {
    return {a[0]-b[0], a[1]-b[1], a[2]-b[2]};
}

Vec3 VecAdd(const Vec3& a, const Vec3& b) {
    return {a[0]+b[0], a[1]+b[1], a[2]+b[2]};
}

Vec3 VecScale(const Vec3& v, double s) {
    return {v[0]*s, v[1]*s, v[2]*s};
}

double VecDot(const Vec3& a, const Vec3& b) {
    return a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
}

Vec3 VecCross(const Vec3& a, const Vec3& b) {
    return {
        a[1]*b[2] - a[2]*b[1],
        a[2]*b[0] - a[0]*b[2],
        a[0]*b[1] - a[1]*b[0]
    };
}

Vec3 VecNorm(const Vec3& v, const Vec3& fallback = {0.0, 0.0, 1.0}) {
    const double l = VecLen(v);
    if (l < 1.0e-12) return fallback;
    return {v[0]/l, v[1]/l, v[2]/l};
}

std::array<double, 16> MulMat4(const std::array<double, 16>& a, const std::array<double, 16>& b) {
    std::array<double, 16> r{};
    for (int col = 0; col < 4; ++col) {
        for (int row = 0; row < 4; ++row) {
            double s = 0.0;
            for (int k = 0; k < 4; ++k) {
                s += a[k * 4 + row] * b[col * 4 + k];
            }
            r[col * 4 + row] = s;
        }
    }
    return r;
}

}  // namespace

std::array<double, 16> MakeTranslationMat4(const Vec3& d) {
    return {
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        d[0], d[1], d[2], 1.0
    };
}

std::array<double, 16> MakeRotationAxisMat4(const Vec3& pivot, const Vec3& axis, double angleRad) {
    const Vec3 a = VecNorm(axis, {0.0, 0.0, 1.0});
    const double c = std::cos(angleRad);
    const double s = std::sin(angleRad);
    const double t = 1.0 - c;
    const double x = a[0], y = a[1], z = a[2];
    const std::array<double, 16> rot = {
        t*x*x + c,   t*x*y + s*z, t*x*z - s*y, 0.0,
        t*x*y - s*z, t*y*y + c,   t*y*z + s*x, 0.0,
        t*x*z + s*y, t*y*z - s*x, t*z*z + c,   0.0,
        0.0,         0.0,         0.0,         1.0
    };
    const auto tNeg = MakeTranslationMat4({-pivot[0], -pivot[1], -pivot[2]});
    const auto tPos = MakeTranslationMat4(pivot);
    return MulMat4(MulMat4(tPos, rot), tNeg);
}

std::array<double, 16> MakeScaleMat4(const Vec3& pivot, const Vec3& scale) {
    const std::array<double, 16> sc = {
        scale[0], 0.0,      0.0,      0.0,
        0.0,      scale[1], 0.0,      0.0,
        0.0,      0.0,      scale[2], 0.0,
        0.0,      0.0,      0.0,      1.0
    };
    const auto tNeg = MakeTranslationMat4({-pivot[0], -pivot[1], -pivot[2]});
    const auto tPos = MakeTranslationMat4(pivot);
    return MulMat4(MulMat4(tPos, sc), tNeg);
}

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
) {
    const Vec3 fz = VecNorm(fromZ, {0.0, 0.0, 1.0});
    Vec3 fx = VecSub(fromX, VecScale(fz, VecDot(fromX, fz)));
    if (VecLen(fx) < 1.0e-10) {
        const Vec3 ref = std::abs(fz[0]) < 0.9 ? Vec3{1.0, 0.0, 0.0} : Vec3{0.0, 1.0, 0.0};
        fx = VecCross(ref, fz);
    }
    fx = VecNorm(fx, {1.0, 0.0, 0.0});
    const Vec3 fy = VecNorm(VecCross(fz, fx), {0.0, 1.0, 0.0});

    const Vec3 tz = VecNorm(toZ, {0.0, 0.0, 1.0});
    Vec3 tx = VecSub(toX, VecScale(tz, VecDot(toX, tz)));
    if (VecLen(tx) < 1.0e-10) {
        const Vec3 ref = std::abs(tz[0]) < 0.9 ? Vec3{1.0, 0.0, 0.0} : Vec3{0.0, 1.0, 0.0};
        tx = VecCross(ref, tz);
    }
    tx = VecNorm(tx, {1.0, 0.0, 0.0});
    const Vec3 ty = VecNorm(VecCross(tz, tx), {0.0, 1.0, 0.0});

    // Inverse of From basis (transpose since orthonormal)
    const std::array<double, 16> invFromBasis = {
        fx[0], fy[0], fz[0], 0.0,
        fx[1], fy[1], fz[1], 0.0,
        fx[2], fy[2], fz[2], 0.0,
        0.0,   0.0,   0.0,   1.0
    };
    const std::array<double, 16> toBasis = {
        tx[0], tx[1], tx[2], 0.0,
        ty[0], ty[1], ty[2], 0.0,
        tz[0], tz[1], tz[2], 0.0,
        0.0,   0.0,   0.0,   1.0
    };

    auto m = MakeTranslationMat4({-fromOrigin[0], -fromOrigin[1], -fromOrigin[2]});
    m = MulMat4(invFromBasis, m);
    if (flip) {
        // 180 deg around local X
        const std::array<double, 16> flipM = {
            1.0,  0.0,  0.0, 0.0,
            0.0, -1.0,  0.0, 0.0,
            0.0,  0.0, -1.0, 0.0,
            0.0,  0.0,  0.0, 1.0
        };
        m = MulMat4(flipM, m);
    }
    if (std::abs(angleRad) > 1.0e-12) {
        m = MulMat4(MakeRotationAxisMat4({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, angleRad), m);
    }
    if (std::abs(scale - 1.0) > 1.0e-12 && scale > 1.0e-6) {
        m = MulMat4(MakeScaleMat4({0.0, 0.0, 0.0}, {scale, scale, scale}), m);
    }
    if (std::abs(offset) > 1.0e-12) {
        m = MulMat4(MakeTranslationMat4({0.0, 0.0, offset}), m);
    }
    m = MulMat4(toBasis, m);
    m = MulMat4(MakeTranslationMat4(toOrigin), m);
    return m;
}

bool CreateBoxFromCornersBrep(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3,
    const Vec3& p4,
    SmBrep*& outBrep,
    MappedError& outError
) {
    if (!IsFiniteVec3(p1) || !IsFiniteVec3(p2) || !IsFiniteVec3(p3) || !IsFiniteVec3(p4)) {
        outError = {"INVALID_INPUT", "createBoxFromCorners: non-finite corner", 0};
        return false;
    }
    const Vec3 u = VecSub(p2, p1);
    const Vec3 v = VecSub(p3, p2);
    const Vec3 w = VecSub(p4, p3);
    const double width = VecLen(u);
    const double length = VecLen(v);
    const double height = VecLen(w);
    if (width < 1.0e-5 || length < 1.0e-5 || height < 1.0e-5) {
        outError = {"INVALID_INPUT", "createBoxFromCorners: box dimensions must be > 0", 0};
        return false;
    }
    const Vec3 center = VecAdd(p1, VecScale(VecAdd(VecAdd(u, v), w), 0.5));
    const Vec3 ex = VecScale(u, 1.0 / width);
    const Vec3 ey = VecScale(v, 1.0 / length);
    const Vec3 ezRaw = VecScale(w, 1.0 / height);

    auto isAxisAligned = [](const Vec3& a) {
        const double ax = std::abs(a[0]), ay = std::abs(a[1]), az = std::abs(a[2]);
        const double eps = 1.0e-6;
        return (std::abs(ax - 1.0) < eps && ay < eps && az < eps) ||
               (ax < eps && std::abs(ay - 1.0) < eps && az < eps) ||
               (ax < eps && ay < eps && std::abs(az - 1.0) < eps);
    };

    if (isAxisAligned(ex) && isAxisAligned(ey) && isAxisAligned(ezRaw)) {
        const double sx = std::abs(u[0]) + std::abs(v[0]) + std::abs(w[0]);
        const double sy = std::abs(u[1]) + std::abs(v[1]) + std::abs(w[1]);
        const double sz = std::abs(u[2]) + std::abs(v[2]) + std::abs(w[2]);
        return CreateBoxBrep(center, {sx, sy, sz}, outBrep, outError);
    }

    SmBrep* rawBox = nullptr;
    if (!CreateBoxBrep({0.0, 0.0, 0.0}, {width, length, height}, rawBox, outError)) {
        return false;
    }
    ScopedBrep rawGuard(rawBox);
    const Vec3 rightZ = VecCross(ex, ey);
    const Vec3 ez = VecDot(rightZ, ezRaw) < 0.0 ? VecScale(ezRaw, -1.0) : ezRaw;
    const std::array<double, 16> mat = {
        ex[0], ex[1], ex[2], 0.0,
        ey[0], ey[1], ey[2], 0.0,
        ez[0], ez[1], ez[2], 0.0,
        center[0], center[1], center[2], 1.0
    };
    return TransformBrep(rawBox, mat, outBrep, outError);
}

bool CreateCylinderFromPointsBrep(
    const Vec3& baseCenter,
    const Vec3& radiusPoint,
    const Vec3& heightPoint,
    SmBrep*& outBrep,
    MappedError& outError
) {
    if (!IsFiniteVec3(baseCenter) || !IsFiniteVec3(radiusPoint) || !IsFiniteVec3(heightPoint)) {
        outError = {"INVALID_INPUT", "createCylinderFromPoints: non-finite input", 0};
        return false;
    }
    const Vec3 axisVec = VecSub(heightPoint, baseCenter);
    const double height = VecLen(axisVec);
    const double radius = VecLen(VecSub(radiusPoint, baseCenter));
    if (height < 1.0e-6 || radius < 1.0e-6) {
        outError = {"INVALID_INPUT", "createCylinderFromPoints: radius and height must be > 0", 0};
        return false;
    }
    const Vec3 axis = VecScale(axisVec, 1.0 / height);
    return CreateCylinderBrep(baseCenter, axis, radius, height, outBrep, outError);
}

}  // namespace crane::smlib
