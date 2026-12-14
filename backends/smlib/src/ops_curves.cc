#include "ops_curves.h"

#include "ownership_guard.h"
#include "topology_id.h"

#include <SmApiQueries.h>
#include <SmCurveFilletExecutive.h>
#include <SmEdge.h>
#include <SmHermiteCurve.h>
#include <SmProjectedCurve.h>

#include <SmApiCurves.h>
#include <SmApiGeneral.h>
#include <SmAxis2Placement.h>
#include <SmBrep.h>
#include <SmBSplineCurve.h>
#include <SmCircle.h>
#include <SmCurve.h>
#include <SmEllipse.h>
#include <SmFace.h>
#include <SmLine.h>
#include <SmSurface.h>
#include <SmTArray.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <deque>
#include <vector>

namespace crane::smlib {

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kEps = 1.0e-12;

bool IsFiniteVec3(const Vec3& v) {
    return std::isfinite(v[0]) && std::isfinite(v[1]) && std::isfinite(v[2]);
}

double Dot(const Vec3& a, const Vec3& b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

Vec3 Cross(const Vec3& a, const Vec3& b) {
    return {
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    };
}

Vec3 Sub(const Vec3& a, const Vec3& b) {
    return {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
}

Vec3 Add(const Vec3& a, const Vec3& b) {
    return {a[0] + b[0], a[1] + b[1], a[2] + b[2]};
}

Vec3 Scale(const Vec3& v, double s) {
    return {v[0] * s, v[1] * s, v[2] * s};
}

double Length(const Vec3& v) {
    return std::sqrt(Dot(v, v));
}

bool Normalize(const Vec3& v, Vec3& out) {
    double len = Length(v);
    if (!std::isfinite(len) || len < kEps) return false;
    out = {v[0] / len, v[1] / len, v[2] / len};
    return true;
}

void BuildOrthonormalFrame(const Vec3& normalIn, const Vec3* xAxisHint, Vec3& outX, Vec3& outY, Vec3& outZ) {
    if (!Normalize(normalIn, outZ)) {
        outZ = {0.0, 0.0, 1.0};
    }
    bool gotX = false;
    if (xAxisHint != nullptr) {
        // Project xAxisHint onto plane perpendicular to outZ
        Vec3 proj = Sub(*xAxisHint, Scale(outZ, Dot(*xAxisHint, outZ)));
        gotX = Normalize(proj, outX);
    }
    if (!gotX) {
        Vec3 ref = (std::abs(outZ[2]) < 0.9) ? Vec3{0.0, 0.0, 1.0} : Vec3{1.0, 0.0, 0.0};
        Vec3 cand = Cross(ref, outZ);
        Normalize(cand, outX);
    }
    outY = Cross(outZ, outX);
    Normalize(outY, outY);
}

// Builds SmAxis2Placement mapping local XY frame (origin 0, X, Y, Z) -> world (origin, xAxis, yAxis, zAxis).
SmAxis2Placement MakePlacementFromFrame(const Vec3& origin, const Vec3& xAxis, const Vec3& yAxis, const Vec3& zAxis) {
    double mat[16] = {
        xAxis[0], xAxis[1], xAxis[2], 0.0,
        yAxis[0], yAxis[1], yAxis[2], 0.0,
        zAxis[0], zAxis[1], zAxis[2], 0.0,
        origin[0], origin[1], origin[2], 1.0,
    };
    SmAxis2Placement placement;
    placement.SetFrom4x4(mat);
    return placement;
}

// Inverse rigid placement: maps world (origin, xAxis, yAxis, zAxis) -> local XY frame.
SmAxis2Placement MakeInversePlacementFromFrame(const Vec3& origin, const Vec3& xAxis, const Vec3& yAxis, const Vec3& zAxis) {
    double tx = -Dot(xAxis, origin);
    double ty = -Dot(yAxis, origin);
    double tz = -Dot(zAxis, origin);
    double mat[16] = {
        xAxis[0], yAxis[0], zAxis[0], 0.0,
        xAxis[1], yAxis[1], zAxis[1], 0.0,
        xAxis[2], yAxis[2], zAxis[2], 0.0,
        tx,       ty,       tz,       1.0,
    };
    SmAxis2Placement placement;
    placement.SetFrom4x4(mat);
    return placement;
}

bool CreatePolylineBSpline(const std::vector<Vec3>& pts, SmCurve*& outCurve, MappedError& outError, const char* opName) {
    outCurve = nullptr;
    if (pts.size() < 2) {
        outError = {"INVALID_INPUT", std::string(opName) + ": at least 2 points required", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmTArray<SmPoint3d> ctrlPts;
    SmTArray<double> knots;
    SmTArray<ULONG> mults;

    double accum = 0.0;
    for (size_t i = 0; i < pts.size(); ++i) {
        if (!IsFiniteVec3(pts[i])) {
            outError = {"INVALID_INPUT", std::string(opName) + ": non-finite point", 0};
            return false;
        }
        ctrlPts.Add(SmPoint3d(pts[i][0], pts[i][1], pts[i][2]));
        if (i > 0) {
            double seg = Length(Sub(pts[i], pts[i - 1]));
            accum += (seg > kEps) ? seg : 1.0;
        }
        knots.Add(accum);
        mults.Add((i == 0 || i + 1 == pts.size()) ? 2UL : 1UL);
    }

    SmBSplineCurve* bspline = nullptr;
    SmApiStatus status = SmApiCreateCanonicalCurve(
        ctrlPts,
        knots,
        mults,
        nullptr,
        1UL,
        SM_CF_POLYLINE_FORM,
        bspline
    );
    if (status != SM_SUCCESS || bspline == nullptr) {
        outError = MapSmStatus(status, opName);
        return false;
    }
    outCurve = bspline;
    return true;
}

}  // namespace

bool CloneCurveAsBSpline(const SmCurve* curve, SmBSplineCurve*& outBSpline, MappedError& outError) {
    outBSpline = nullptr;
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "curve handle is invalid", 0};
        return false;
    }
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    if (curve->IsKindOf(SmBSplineCurve_TYPE)) {
        SmCurve* copied = nullptr;
        SmStatus st = curve->Copy(*ctx, copied);
        if (st != SM_SUCCESS || copied == nullptr || !copied->IsKindOf(SmBSplineCurve_TYPE)) {
            delete copied;
            outError = MapSmStatus(st, "cloneCurve");
            return false;
        }
        outBSpline = static_cast<SmBSplineCurve*>(copied);
        return true;
    }

    SmCurve* nurb = nullptr;
    SmStatus st = curve->CopyAnalyticAsNurb(*ctx, nurb);
    if (st == SM_SUCCESS && nurb != nullptr && nurb->IsKindOf(SmBSplineCurve_TYPE)) {
        outBSpline = static_cast<SmBSplineCurve*>(nurb);
        return true;
    }
    delete nurb;

    SmBSplineCurve* exact = nullptr;
    st = curve->MakeExactBSplineIfPossible(exact);
    if (st == SM_SUCCESS && exact != nullptr) {
        outBSpline = exact;
        return true;
    }
    delete exact;

    outError = MapSmStatus(st == SM_SUCCESS ? SM_ERR : st, "cloneCurveAsBSpline");
    return false;
}

bool CreateLineCurve(
    const Vec3& start,
    const Vec3& end,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(start) || !IsFiniteVec3(end)) {
        outError = {"INVALID_INPUT", "createLine: start and end must be finite", 0};
        return false;
    }
    if (Length(Sub(end, start)) < 1.0e-9) {
        outError = {"DEGENERATE_GEOMETRY", "createLine: start and end points coincide", 0};
        return false;
    }
    SmApiGetOrCreateContext();
    SmLine* line = nullptr;
    SmApiStatus status = SmApiCreateLineSegment(
        SmPoint3d(start[0], start[1], start[2]),
        SmPoint3d(end[0], end[1], end[2]),
        line
    );
    if (status != SM_SUCCESS || line == nullptr) {
        outError = MapSmStatus(status, "createLine");
        return false;
    }
    outCurve = line;
    return true;
}

bool CreateArcCurve(
    const Vec3& center,
    const Vec3& normal,
    const Vec3& start,
    double angleRad,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(center) || !IsFiniteVec3(normal) || !IsFiniteVec3(start) || !std::isfinite(angleRad)) {
        outError = {"INVALID_INPUT", "createArc: parameters must be finite", 0};
        return false;
    }
    if (std::abs(angleRad) < 1.0e-9) {
        outError = {"DEGENERATE_GEOMETRY", "createArc: angleRad must be non-zero", 0};
        return false;
    }

    Vec3 zAxis;
    if (!Normalize(normal, zAxis)) {
        outError = {"INVALID_INPUT", "createArc: normal must be non-zero", 0};
        return false;
    }
    Vec3 radial = Sub(start, center);
    // Project radial onto arc plane
    radial = Sub(radial, Scale(zAxis, Dot(radial, zAxis)));
    double radius = Length(radial);
    if (radius < 1.0e-9) {
        outError = {"DEGENERATE_GEOMETRY", "createArc: start point coincides with center", 0};
        return false;
    }

    Vec3 xAxis, yAxis, zOut;
    BuildOrthonormalFrame(zAxis, &radial, xAxis, yAxis, zOut);

    double angleDeg = angleRad * (180.0 / kPi);
    // Handle negative sweep by flipping frame Y and Z so sweep is positive in local XY
    if (angleDeg < 0.0) {
        angleDeg = -angleDeg;
        yAxis = Scale(yAxis, -1.0);
        zOut = Scale(zOut, -1.0);
    }
    if (angleDeg > 360.0) {
        angleDeg = 360.0;
    }

    SmApiGetOrCreateContext();
    SmBSplineCurve* arc = nullptr;
    SmApiStatus status = SmApiCreateArc(SmPoint3d(0.0, 0.0, 0.0), radius, 0.0, angleDeg, arc);
    ScopedCurve guard(arc);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createArc");
        return false;
    }

    SmAxis2Placement placement = MakePlacementFromFrame(center, xAxis, yAxis, zOut);
    SmStatus trStatus = guard->Transform(placement);
    if (trStatus != SM_SUCCESS) {
        outError = MapSmStatus(trStatus, "createArc");
        return false;
    }

    outCurve = guard.release();
    return true;
}

bool CreateArc3PtCurve(
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(p1) || !IsFiniteVec3(p2) || !IsFiniteVec3(p3)) {
        outError = {"INVALID_INPUT", "createArc3Pt: points must be finite", 0};
        return false;
    }

    Vec3 a = Sub(p2, p1);
    Vec3 b = Sub(p3, p1);
    Vec3 axb = Cross(a, b);
    double axbLenSq = Dot(axb, axb);
    if (axbLenSq < 1.0e-18) {
        outError = {"DEGENERATE_GEOMETRY", "createArc3Pt: points are collinear or coincident", 0};
        return false;
    }

    // Circumcenter in 3D: p1 + (|b|^2 (a x b) x a + |a|^2 b x (a x b)) / (2 |a x b|^2)
    double a2 = Dot(a, a);
    double b2 = Dot(b, b);
    Vec3 term1 = Scale(Cross(axb, a), b2);
    Vec3 term2 = Scale(Cross(b, axb), a2);
    Vec3 offset = Scale(Add(term1, term2), 1.0 / (2.0 * axbLenSq));
    Vec3 center = Add(p1, offset);

    Vec3 normal;
    Normalize(axb, normal);

    Vec3 u1, u2, u3;
    Normalize(Sub(p1, center), u1);
    Normalize(Sub(p2, center), u2);
    Normalize(Sub(p3, center), u3);

    Vec3 yAxis = Cross(normal, u1);
    double ang2 = std::atan2(Dot(u2, yAxis), Dot(u2, u1));
    double ang3 = std::atan2(Dot(u3, yAxis), Dot(u3, u1));
    if (ang2 < 0.0) ang2 += 2.0 * kPi;
    if (ang3 < 0.0) ang3 += 2.0 * kPi;

    // Ensure the arc sweeps from p1 through p2 to p3 in the chosen normal orientation
    if (ang2 > ang3) {
        normal = Scale(normal, -1.0);
        ang3 = 2.0 * kPi - ang3;
    }

    return CreateArcCurve(center, normal, p1, ang3, outCurve, outError);
}

bool CreateCircleCurve(
    const Vec3& center,
    const Vec3& normal,
    double radius,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(center) || !IsFiniteVec3(normal) || !std::isfinite(radius) || radius <= 1.0e-9) {
        outError = {"INVALID_INPUT", "createCircle: radius must be > 0 and inputs finite", 0};
        return false;
    }

    Vec3 xAxis, yAxis, zAxis;
    BuildOrthonormalFrame(normal, nullptr, xAxis, yAxis, zAxis);

    SmApiGetOrCreateContext();
    SmBSplineCurve* circle = nullptr;
    SmApiStatus status = SmApiCreateCircle(SmPoint3d(0.0, 0.0, 0.0), radius, circle);
    ScopedCurve guard(circle);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createCircle");
        return false;
    }

    SmAxis2Placement placement = MakePlacementFromFrame(center, xAxis, yAxis, zAxis);
    SmStatus trStatus = guard->Transform(placement);
    if (trStatus != SM_SUCCESS) {
        outError = MapSmStatus(trStatus, "createCircle");
        return false;
    }

    outCurve = guard.release();
    return true;
}

bool CreateEllipseCurve(
    const Vec3& center,
    const Vec3& normal,
    const Vec3& majorAxis,
    double majorRadius,
    double minorRadius,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(center) || !IsFiniteVec3(normal) || !IsFiniteVec3(majorAxis) ||
        !std::isfinite(majorRadius) || !std::isfinite(minorRadius) ||
        majorRadius <= 1.0e-9 || minorRadius <= 1.0e-9) {
        outError = {"INVALID_INPUT", "createEllipse: radii must be > 0 and inputs finite", 0};
        return false;
    }

    Vec3 xAxis, yAxis, zAxis;
    BuildOrthonormalFrame(normal, &majorAxis, xAxis, yAxis, zAxis);

    SmApiGetOrCreateContext();
    SmEllipse* ellipse = nullptr;
    SmApiStatus status = SmApiCreateEllipse(SmPoint3d(0.0, 0.0, 0.0), majorRadius, minorRadius, ellipse);
    ScopedCurve guard(ellipse);
    if (status != SM_SUCCESS || !guard) {
        outError = MapSmStatus(status, "createEllipse");
        return false;
    }

    SmAxis2Placement placement = MakePlacementFromFrame(center, xAxis, yAxis, zAxis);
    SmStatus trStatus = guard->Transform(placement);
    if (trStatus != SM_SUCCESS) {
        outError = MapSmStatus(trStatus, "createEllipse");
        return false;
    }

    outCurve = guard.release();
    return true;
}

bool CreateRectangleCurve(
    const Vec3& center,
    const Vec3& normal,
    const Vec3& xAxisHint,
    double width,
    double height,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(center) || !IsFiniteVec3(normal) || !IsFiniteVec3(xAxisHint) ||
        !std::isfinite(width) || !std::isfinite(height) || width <= 1.0e-9 || height <= 1.0e-9) {
        outError = {"INVALID_INPUT", "createRectangle: width and height must be > 0", 0};
        return false;
    }

    Vec3 xAxis, yAxis, zAxis;
    BuildOrthonormalFrame(normal, &xAxisHint, xAxis, yAxis, zAxis);

    Vec3 hx = Scale(xAxis, 0.5 * width);
    Vec3 hy = Scale(yAxis, 0.5 * height);

    Vec3 c0 = Sub(Sub(center, hx), hy);
    Vec3 c1 = Sub(Add(center, hx), hy);
    Vec3 c2 = Add(Add(center, hx), hy);
    Vec3 c3 = Add(Sub(center, hx), hy);

    return CreatePolylineBSpline({c0, c1, c2, c3, c0}, outCurve, outError, "createRectangle");
}

bool CreatePolygonCurve(
    const Vec3& center,
    const Vec3& normal,
    double radius,
    uint32_t sides,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(center) || !IsFiniteVec3(normal) || !std::isfinite(radius) || radius <= 1.0e-9 || sides < 3) {
        outError = {"INVALID_INPUT", "createPolygon: radius > 0 and sides >= 3 required", 0};
        return false;
    }

    Vec3 xAxis, yAxis, zAxis;
    BuildOrthonormalFrame(normal, nullptr, xAxis, yAxis, zAxis);

    std::vector<Vec3> pts;
    pts.reserve(sides + 1);
    for (uint32_t i = 0; i <= sides; ++i) {
        double angle = (2.0 * kPi * static_cast<double>(i % sides)) / static_cast<double>(sides);
        Vec3 pt = Add(center, Add(Scale(xAxis, radius * std::cos(angle)), Scale(yAxis, radius * std::sin(angle))));
        pts.push_back(pt);
    }

    return CreatePolylineBSpline(pts, outCurve, outError, "createPolygon");
}

bool CreateInterpolatedSplineCurve(
    const std::vector<Vec3>& points,
    bool closed,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (points.size() < 2) {
        outError = {"INVALID_INPUT", "createInterpolatedSpline: at least 2 points required", 0};
        return false;
    }
    for (const auto& p : points) {
        if (!IsFiniteVec3(p)) {
            outError = {"INVALID_INPUT", "createInterpolatedSpline: points must be finite", 0};
            return false;
        }
    }

    if (points.size() == 2) {
        return CreateLineCurve(points[0], points[1], outCurve, outError);
    }

    // Build point sequence (deduplicate consecutive coincident points).
    std::vector<Vec3> cleaned;
    cleaned.reserve(points.size() + 2);
    for (const auto& p : points) {
        if (cleaned.empty() || Length(Sub(p, cleaned.back())) > 1.0e-9) {
            cleaned.push_back(p);
        }
    }
    if (closed && cleaned.size() >= 3 && Length(Sub(cleaned.front(), cleaned.back())) > 1.0e-9) {
        cleaned.push_back(cleaned.front());
    }

    if (cleaned.size() < 2) {
        outError = {"DEGENERATE_GEOMETRY", "createInterpolatedSpline: points are coincident", 0};
        return false;
    }

    // SmApiCreateCurveInterpPoints requires >= 4 points (degree-3 cubic).
    // If exactly 3 points (open), sample symmetric quarter points of the exact quadratic parabola
    // through P0, P1, P2 so the cubic interpolant is symmetric with zero overshoot.
    bool wasThreePoints = (cleaned.size() == 3);
    if (wasThreePoints) {
        const Vec3 p0 = cleaned[0];
        const Vec3 p1 = cleaned[1];
        const Vec3 p2 = cleaned[2];
        Vec3 q1 = {
            0.375 * p0[0] + 0.75 * p1[0] - 0.125 * p2[0],
            0.375 * p0[1] + 0.75 * p1[1] - 0.125 * p2[1],
            0.375 * p0[2] + 0.75 * p1[2] - 0.125 * p2[2],
        };
        Vec3 q3 = {
            -0.125 * p0[0] + 0.75 * p1[0] + 0.375 * p2[0],
            -0.125 * p0[1] + 0.75 * p1[1] + 0.375 * p2[1],
            -0.125 * p0[2] + 0.75 * p1[2] + 0.375 * p2[2],
        };
        cleaned = {p0, q1, p1, q3, p2};
    }

    SmApiGetOrCreateContext();
    SmTArray<SmPoint3d> smPts;
    for (const auto& p : cleaned) {
        smPts.Add(SmPoint3d(p[0], p[1], p[2]));
    }

    SmCurve* spline = nullptr;
    SmApiStatus status = SmApiCreateCurveInterpPoints(
        smPts, spline, wasThreePoints ? SM_CP_UNIFORM : SM_CP_CHORDLENGTH);
    if (status != SM_SUCCESS || spline == nullptr) {
        status = SmApiCreateCurveInterpPoints(
            smPts, spline, wasThreePoints ? SM_CP_CHORDLENGTH : SM_CP_UNIFORM);
    }
    if (status != SM_SUCCESS || spline == nullptr) {
        outError = MapSmStatus(status, "createInterpolatedSpline");
        return false;
    }

    outCurve = spline;
    return true;
}

bool OffsetCurveOp(
    const SmCurve* source,
    double distance,
    const Vec3* planeNormal,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "offsetCurve: invalid curve handle", 0};
        return false;
    }
    if (!std::isfinite(distance)) {
        outError = {"INVALID_INPUT", "offsetCurve: distance must be finite", 0};
        return false;
    }

    SmBSplineCurve* workCopy = nullptr;
    if (!CloneCurveAsBSpline(source, workCopy, outError)) {
        return false;
    }
    ScopedCurve workGuard(workCopy);

    if (std::abs(distance) < 1.0e-12) {
        outCurve = workGuard.release();
        return true;
    }

    bool useCustomFrame = (planeNormal != nullptr);
    Vec3 xAxis, yAxis, zAxis;
    if (useCustomFrame) {
        BuildOrthonormalFrame(*planeNormal, nullptr, xAxis, yAxis, zAxis);
        SmAxis2Placement toLocal = MakeInversePlacementFromFrame({0.0, 0.0, 0.0}, xAxis, yAxis, zAxis);
        if (workCopy->Transform(toLocal) != SM_SUCCESS) {
            outError = {"KERNEL_ERROR", "offsetCurve: failed to align curve to offset plane", 0};
            return false;
        }
    }

    SmBSplineCurve* offsetResult = nullptr;
    SmApiStatus status = SmApiOffsetCurve(workCopy, distance, offsetResult);
    ScopedCurve resultGuard(offsetResult);
    if (status != SM_SUCCESS || !resultGuard) {
        outError = MapSmStatus(status, "offsetCurve");
        return false;
    }

    if (useCustomFrame) {
        SmAxis2Placement toWorld = MakePlacementFromFrame({0.0, 0.0, 0.0}, xAxis, yAxis, zAxis);
        if (resultGuard->Transform(toWorld) != SM_SUCCESS) {
            outError = {"KERNEL_ERROR", "offsetCurve: failed to restore world frame", 0};
            return false;
        }
    }

    outCurve = resultGuard.release();
    return true;
}

bool ProjectCurveOntoBrepOp(
    const SmCurve* sourceCurve,
    const SmBrep* targetBrep,
    const Vec3* /*direction*/,
    std::vector<SmCurve*>& outCurves,
    MappedError& outError
) {
    outCurves.clear();
    if (sourceCurve == nullptr || targetBrep == nullptr) {
        outError = {"INVALID_HANDLE", "projectCurveOntoBrep: invalid curve or brep handle", 0};
        return false;
    }

    SmBSplineCurve* bspline = nullptr;
    if (!CloneCurveAsBSpline(sourceCurve, bspline, outError)) {
        return false;
    }
    ScopedCurve bsplineGuard(bspline);

    SmTArray<SmFace*> faces;
    targetBrep->GetFaces(faces);
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        SmSurface* surf = faces[i]->GetSurface();
        if (surf == nullptr) continue;
        SmTArray<SmBSplineCurve*> curves3d;
        SmApiStatus status = SmApiProjectCurve(bspline, surf, nullptr, &curves3d);
        if (status == SM_SUCCESS) {
            for (ULONG j = 0; j < curves3d.GetSize(); ++j) {
                if (curves3d[j] != nullptr) {
                    outCurves.push_back(curves3d[j]);
                }
            }
        }
    }

    if (outCurves.empty()) {
        outError = {"GEOMETRY_FAILED", "projectCurveOntoBrep: no projection curves produced", 0};
        return false;
    }
    return true;
}

bool JoinCurvesOp(
    const std::vector<const SmCurve*>& sources,
    double tolerance,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (sources.empty()) {
        outError = {"INVALID_INPUT", "joinCurves: at least one curve handle required", 0};
        return false;
    }
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    std::vector<ScopedCurve> ownedCopies;
    ownedCopies.reserve(sources.size());
    std::vector<SmBSplineCurve*> rawSegments;
    rawSegments.reserve(sources.size());

    for (const SmCurve* c : sources) {
        SmBSplineCurve* bs = nullptr;
        if (!CloneCurveAsBSpline(c, bs, outError)) {
            return false;
        }
        ownedCopies.emplace_back(bs);
        rawSegments.push_back(bs);
    }

    if (rawSegments.size() == 1) {
        outCurve = ownedCopies[0].release();
        return true;
    }

    // Greedily order segments head-to-tail within tolerance and record orientation senses.
    double tol = (std::isfinite(tolerance) && tolerance > 0.0) ? tolerance : 1.0e-3;
    std::vector<bool> used(rawSegments.size(), false);
    SmTArray<SmBSplineCurve*> ordered;
    SmTArray<SmBoolean> senses;

    auto getEnds = [](const SmBSplineCurve* c, Vec3& s, Vec3& e) {
        SmPoint3d sp, ep;
        c->GetEnds(sp, ep);
        s = {sp[0], sp[1], sp[2]};
        e = {ep[0], ep[1], ep[2]};
    };

    std::deque<SmBSplineCurve*> chainCurves;
    std::deque<SmBoolean> chainSenses;
    chainCurves.push_back(rawSegments[0]);
    chainSenses.push_back(TRUE);
    used[0] = true;
    Vec3 curStart, curEnd;
    getEnds(rawSegments[0], curStart, curEnd);

    for (size_t step = 1; step < rawSegments.size(); ++step) {
        size_t bestIdx = rawSegments.size();
        bool bestForward = true;
        bool bestAppend = true;
        double bestDist = std::numeric_limits<double>::max();

        for (size_t i = 0; i < rawSegments.size(); ++i) {
            if (used[i]) continue;
            Vec3 s, e;
            getEnds(rawSegments[i], s, e);
            double dEndToStart = Length(Sub(s, curEnd));
            double dEndToEnd = Length(Sub(e, curEnd));
            double dStartToEnd = Length(Sub(e, curStart));
            double dStartToStart = Length(Sub(s, curStart));
            if (dEndToStart < bestDist) {
                bestDist = dEndToStart; bestIdx = i; bestForward = true; bestAppend = true;
            }
            if (dEndToEnd < bestDist) {
                bestDist = dEndToEnd; bestIdx = i; bestForward = false; bestAppend = true;
            }
            if (dStartToEnd < bestDist) {
                bestDist = dStartToEnd; bestIdx = i; bestForward = true; bestAppend = false;
            }
            if (dStartToStart < bestDist) {
                bestDist = dStartToStart; bestIdx = i; bestForward = false; bestAppend = false;
            }
        }

        if (bestIdx == rawSegments.size() || bestDist > tol) {
            outError = {"GEOMETRY_FAILED", "joinCurves: curves are not connected within tolerance", 0};
            return false;
        }

        used[bestIdx] = true;
        Vec3 s, e;
        getEnds(rawSegments[bestIdx], s, e);
        if (bestAppend) {
            chainCurves.push_back(rawSegments[bestIdx]);
            chainSenses.push_back(bestForward ? TRUE : FALSE);
            curEnd = bestForward ? e : s;
        } else {
            chainCurves.push_front(rawSegments[bestIdx]);
            chainSenses.push_front(bestForward ? TRUE : FALSE);
            curStart = bestForward ? s : e;
        }
    }

    for (size_t i = 0; i < chainCurves.size(); ++i) {
        ordered.Add(chainCurves[i]);
        senses.Add(chainSenses[i]);
    }

    SmBSplineCurve* joined = nullptr;
    SmStatus st = SmBSplineCurve::CreateByJoining(*ctx, ordered, &senses, joined);
    if (st != SM_SUCCESS || joined == nullptr) {
        outError = MapSmStatus(st, "joinCurves");
        return false;
    }

    outCurve = joined;
    return true;
}

bool SampleCurveOp(
    const SmCurve* curve,
    double chordTolerance,
    SampledCurveData& outData,
    MappedError& outError
) {
    outData = SampledCurveData{};
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "sampleCurve: invalid curve handle", 0};
        return false;
    }

    SmExtent1d ivl = curve->GetNaturalInterval();
    double tMin = ivl.GetMin();
    double tMax = ivl.GetMax();
    if (!std::isfinite(tMin) || !std::isfinite(tMax) || tMax <= tMin) {
        outError = {"DEGENERATE_GEOMETRY", "sampleCurve: invalid curve parameter domain", 0};
        return false;
    }

    double exactLength = 0.0;
    SmStatus lenStatus = curve->Length(ivl, 1.0e-7, exactLength);
    if (lenStatus != SM_SUCCESS || !std::isfinite(exactLength)) {
        exactLength = curve->ApproximateLength(ivl, 64);
    }
    outData.length = exactLength;
    outData.isClosed = (curve->IsClosed(ivl, 1.0e-6) == TRUE);

    // Choose sample count based on curve type and chordTolerance.
    ULONG numSamples = 64;
    if (curve->IsKindOf(SmLine_TYPE)) {
        numSamples = 2;
    } else {
        double tol = (std::isfinite(chordTolerance) && chordTolerance > 1.0e-6) ? chordTolerance : 0.01;
        // Estimate samples from length and tolerance, clamped to [16, 512]
        double est = std::ceil(std::max(16.0, exactLength / std::sqrt(tol * 8.0)));
        numSamples = static_cast<ULONG>(std::clamp(est, 16.0, 512.0));
        // For degree-1 polylines, sample at exact knots!
        if (curve->GetDegree() == 1) {
            SmTArray<double> knots;
            if (curve->GetKnots(knots) == SM_SUCCESS && knots.GetSize() >= 2) {
                outData.positions.reserve(knots.GetSize() * 3);
                for (ULONG i = 0; i < knots.GetSize(); ++i) {
                    SmPoint3d pt;
                    if (curve->EvaluatePoint(knots[i], pt) == SM_SUCCESS) {
                        outData.positions.push_back(static_cast<float>(pt[0]));
                        outData.positions.push_back(static_cast<float>(pt[1]));
                        outData.positions.push_back(static_cast<float>(pt[2]));
                    }
                }
                if (outData.positions.size() >= 6) {
                    return true;
                }
                outData.positions.clear();
            }
        }
    }

    outData.positions.reserve(numSamples * 3);
    for (ULONG i = 0; i < numSamples; ++i) {
        double u = (numSamples == 1) ? tMin : tMin + (tMax - tMin) * (static_cast<double>(i) / static_cast<double>(numSamples - 1));
        SmPoint3d pt;
        if (curve->EvaluatePoint(u, pt) == SM_SUCCESS) {
            outData.positions.push_back(static_cast<float>(pt[0]));
            outData.positions.push_back(static_cast<float>(pt[1]));
            outData.positions.push_back(static_cast<float>(pt[2]));
        }
    }

    if (outData.positions.size() < 6) {
        outError = {"GEOMETRY_FAILED", "sampleCurve: failed to evaluate curve points", 0};
        return false;
    }
    return true;
}

bool EvaluateCurveOp(
    const SmCurve* curve,
    double normalizedT,
    EvaluatedCurvePoint& outEval,
    MappedError& outError
) {
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "evaluateCurve: invalid curve handle", 0};
        return false;
    }
    if (!std::isfinite(normalizedT)) {
        outError = {"INVALID_INPUT", "evaluateCurve: t must be finite", 0};
        return false;
    }

    SmExtent1d ivl = curve->GetNaturalInterval();
    double clamped = std::clamp(normalizedT, 0.0, 1.0);
    double u = ivl.GetMin() + (ivl.GetMax() - ivl.GetMin()) * clamped;

    SmVector3d ptVal(0.0, 0.0, 0.0);
    SmVector3d deriv1Val(1.0, 0.0, 0.0);
    SmVector3d* pt = &ptVal;
    SmVector3d* deriv1 = &deriv1Val;
    SmVector3d* deriv2 = nullptr;
    SmApiStatus status = SmApiEvaluateCurve(curve, u, pt, deriv1, deriv2);
    if (status != SM_SUCCESS) {
        outError = MapSmStatus(status, "evaluateCurve");
        return false;
    }

    outEval.point = {ptVal[0], ptVal[1], ptVal[2]};
    Vec3 tang{deriv1Val[0], deriv1Val[1], deriv1Val[2]};
    if (!Normalize(tang, outEval.tangent)) {
        outEval.tangent = {1.0, 0.0, 0.0};
    }
    return true;
}


bool CreateSpiralCurve(
    const Vec3& origin,
    const Vec3& axis,
    const Vec3& startPoint,
    double turns,
    double height,
    double radiusEnd,
    bool hasRadiusEnd,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(origin) || !IsFiniteVec3(axis) || !IsFiniteVec3(startPoint) ||
        !std::isfinite(turns) || !std::isfinite(height) ||
        (hasRadiusEnd && (!std::isfinite(radiusEnd) || radiusEnd < 0.0))) {
        outError = {"INVALID_INPUT", "createSpiral: parameters must be finite", 0};
        return false;
    }
    if (std::abs(turns) < 1.0e-6) {
        outError = {"INVALID_INPUT", "createSpiral: turns must be non-zero", 0};
        return false;
    }
    Vec3 zAxis;
    if (!Normalize(axis, zAxis)) {
        outError = {"INVALID_INPUT", "createSpiral: axis must be non-zero", 0};
        return false;
    }
    // Project (startPoint - origin) perpendicular to zAxis to determine initial radial vector
    Vec3 rel = {startPoint[0] - origin[0], startPoint[1] - origin[1], startPoint[2] - origin[2]};
    double axialOffset = rel[0] * zAxis[0] + rel[1] * zAxis[1] + rel[2] * zAxis[2];
    Vec3 radial = {
        rel[0] - axialOffset * zAxis[0],
        rel[1] - axialOffset * zAxis[1],
        rel[2] - axialOffset * zAxis[2],
    };
    double r0 = std::sqrt(radial[0] * radial[0] + radial[1] * radial[1] + radial[2] * radial[2]);
    if (r0 < 1.0e-9) {
        outError = {"INVALID_INPUT", "createSpiral: startPoint lies on axis (zero radius)", 0};
        return false;
    }
    Vec3 xAxis = {radial[0] / r0, radial[1] / r0, radial[2] / r0};
    Vec3 yAxis = Cross(zAxis, xAxis);
    double r1 = hasRadiusEnd ? radiusEnd : r0;

    int stepsPerTurn = 32;
    int totalSteps = std::max(16, std::min(2048, static_cast<int>(std::ceil(std::abs(turns) * stepsPerTurn))));
    std::vector<Vec3> pts;
    pts.reserve(static_cast<size_t>(totalSteps) + 1);
    for (int i = 0; i <= totalSteps; ++i) {
        double u = static_cast<double>(i) / static_cast<double>(totalSteps);
        double theta = u * turns * 2.0 * kPi;
        double r = r0 + (r1 - r0) * u;
        double h = axialOffset + height * u;
        double c = std::cos(theta);
        double s = std::sin(theta);
        pts.push_back({
            origin[0] + r * (c * xAxis[0] + s * yAxis[0]) + h * zAxis[0],
            origin[1] + r * (c * xAxis[1] + s * yAxis[1]) + h * zAxis[1],
            origin[2] + r * (c * xAxis[2] + s * yAxis[2]) + h * zAxis[2],
        });
    }
    return CreateInterpolatedSplineCurve(pts, false, outCurve, outError);
}


bool TransformCurve(
    const SmCurve* source,
    const std::array<double, 16>& mat4,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "transformHandle: curve handle is invalid", 0};
        return false;
    }
    for (double v : mat4) {
        if (!std::isfinite(v)) {
            outError = {"INVALID_INPUT", "transformHandle: matrix contains non-finite values", 0};
            return false;
        }
    }

    double sx = std::sqrt(mat4[0] * mat4[0] + mat4[1] * mat4[1] + mat4[2] * mat4[2]);
    double sy = std::sqrt(mat4[4] * mat4[4] + mat4[5] * mat4[5] + mat4[6] * mat4[6]);
    double sz = std::sqrt(mat4[8] * mat4[8] + mat4[9] * mat4[9] + mat4[10] * mat4[10]);
    if (sx < kEps || sy < kEps || sz < kEps) {
        outError = {"INVALID_INPUT", "transformHandle: degenerate (zero-scale) matrix", 0};
        return false;
    }

    SmBSplineCurve* cloned = nullptr;
    if (!CloneCurveAsBSpline(source, cloned, outError)) {
        return false;
    }
    ScopedCurve guard(cloned);

    double rigid[16] = {
        mat4[0] / sx, mat4[1] / sx, mat4[2] / sx, 0.0,
        mat4[4] / sy, mat4[5] / sy, mat4[6] / sy, 0.0,
        mat4[8] / sz, mat4[9] / sz, mat4[10] / sz, 0.0,
        mat4[12],     mat4[13],     mat4[14],     1.0,
    };

    SmAxis2Placement placement;
    placement.SetFrom4x4(rigid);

    bool hasScale = std::abs(sx - 1.0) > 1.0e-9 ||
                    std::abs(sy - 1.0) > 1.0e-9 ||
                    std::abs(sz - 1.0) > 1.0e-9;
    SmVector3d scaleVec(sx, sy, sz);
    SmStatus st = cloned->Transform(placement, hasScale ? &scaleVec : nullptr);
    if (st != SM_SUCCESS) {
        outError = {"KERNEL_ERROR", "transformHandle: curve Transform failed", static_cast<int>(st)};
        return false;
    }

    outCurve = guard.release();
    return true;
}

bool MirrorCurve(
    const SmCurve* source,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (source == nullptr) {
        outError = {"INVALID_HANDLE", "mirrorHandle: curve handle is invalid", 0};
        return false;
    }
    if (!IsFiniteVec3(planeOrigin) || !IsFiniteVec3(planeNormal)) {
        outError = {"INVALID_INPUT", "mirrorHandle: plane parameters must be finite", 0};
        return false;
    }
    Vec3 nUnit;
    if (!Normalize(planeNormal, nUnit)) {
        outError = {"INVALID_INPUT", "mirrorHandle: planeNormal must be non-zero", 0};
        return false;
    }

    SmBSplineCurve* cloned = nullptr;
    if (!CloneCurveAsBSpline(source, cloned, outError)) {
        return false;
    }
    ScopedCurve guard(cloned);

    Vec3 xAxis, yAxis, zAxis;
    BuildOrthonormalFrame(nUnit, nullptr, xAxis, yAxis, zAxis);
    SmAxis2Placement toLocal = MakeInversePlacementFromFrame(planeOrigin, xAxis, yAxis, zAxis);
    SmAxis2Placement toWorld = MakePlacementFromFrame(planeOrigin, xAxis, yAxis, zAxis);
    SmAxis2Placement identity;
    SmVector3d flipZ(1.0, 1.0, -1.0);

    SmStatus st = cloned->Transform(toLocal);
    if (st == SM_SUCCESS) st = cloned->Transform(identity, &flipZ);
    if (st == SM_SUCCESS) st = cloned->Transform(toWorld);
    if (st != SM_SUCCESS) {
        outError = {"KERNEL_ERROR", "mirrorHandle: curve Mirror transform failed", static_cast<int>(st)};
        return false;
    }

    outCurve = guard.release();
    return true;
}


bool ExtractEdgeCurveOp(
    SmBrep* brep,
    uint32_t edgeId,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "extractEdgeCurve: invalid brep handle", 0};
        return false;
    }
    SmEdge* edge = FindEdgeByTopologyId(brep, edgeId);
    if (edge == nullptr) {
        outError = {"INVALID_INPUT", "extractEdgeCurve: edgeId not found", 0, {edgeId}};
        return false;
    }
    SmCurve* rawCurve = edge->GetCurve();
    if (rawCurve == nullptr) {
        outError = {"DEGENERATE_GEOMETRY", "extractEdgeCurve: edge has no 3D curve", 0, {edgeId}};
        return false;
    }

    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    SmCurve* copied = nullptr;
    SmStatus st = rawCurve->Copy(*ctx, copied);
    if (st != SM_SUCCESS || copied == nullptr) {
        SmBSplineCurve* bs = nullptr;
        if (!CloneCurveAsBSpline(rawCurve, bs, outError)) {
            return false;
        }
        copied = bs;
    }
    ScopedCurve guard(copied);

    double tMin = 0.0;
    double tMax = 0.0;
    if (SmApiEdgeParameterRange(edge, tMin, tMax) == SM_SUCCESS && tMax > tMin + 1.0e-12) {
        SmExtent1d natIvl = guard->GetNaturalInterval();
        if (tMin > natIvl.GetMin() + 1.0e-9 || tMax < natIvl.GetMax() - 1.0e-9) {
            double clampedMin = std::max(tMin, natIvl.GetMin());
            double clampedMax = std::min(tMax, natIvl.GetMax());
            if (clampedMax > clampedMin + 1.0e-12) {
                SmExtent1d trimIvl(clampedMin, clampedMax);
                guard->Trim(trimIvl);
            }
        }
    }

    outCurve = guard.release();
    return true;
}

bool TrimCurveOp(
    const SmCurve* curve,
    double tStart,
    double tEnd,
    bool normalized,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "trimCurve: invalid curve handle", 0};
        return false;
    }
    if (!std::isfinite(tStart) || !std::isfinite(tEnd)) {
        outError = {"INVALID_INPUT", "trimCurve: tStart and tEnd must be finite", 0};
        return false;
    }
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    SmBSplineCurve* bs = nullptr;
    if (!CloneCurveAsBSpline(curve, bs, outError)) {
        return false;
    }
    ScopedCurve guard(bs);

    SmExtent1d natIvl = guard->GetNaturalInterval();
    double dMin = natIvl.GetMin();
    double dMax = natIvl.GetMax();
    if (!std::isfinite(dMin) || !std::isfinite(dMax) || dMax <= dMin) {
        outError = {"DEGENERATE_GEOMETRY", "trimCurve: invalid curve parameter domain", 0};
        return false;
    }

    double u0 = normalized ? (dMin + (dMax - dMin) * std::clamp(tStart, 0.0, 1.0))
                           : std::clamp(tStart, dMin, dMax);
    double u1 = normalized ? (dMin + (dMax - dMin) * std::clamp(tEnd, 0.0, 1.0))
                           : std::clamp(tEnd, dMin, dMax);
    if (u0 > u1) std::swap(u0, u1);
    if (u1 - u0 < 1.0e-9 * std::max(1.0, dMax - dMin)) {
        outError = {"DEGENERATE_GEOMETRY", "trimCurve: trimmed interval is too small", 0};
        return false;
    }

    SmExtent1d trimIvl(u0, u1);
    SmStatus st = guard->Trim(trimIvl);
    if (st != SM_SUCCESS) {
        outError = MapSmStatus(st, "trimCurve");
        return false;
    }

    outCurve = guard.release();
    return true;
}

bool SplitCurveOp(
    const SmCurve* curve,
    double tSplit,
    bool normalized,
    SmCurve*& outFirst,
    SmCurve*& outSecond,
    MappedError& outError
) {
    outFirst = nullptr;
    outSecond = nullptr;
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "splitCurve: invalid curve handle", 0};
        return false;
    }
    if (!std::isfinite(tSplit)) {
        outError = {"INVALID_INPUT", "splitCurve: tSplit must be finite", 0};
        return false;
    }
    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    SmBSplineCurve* firstBs = nullptr;
    if (!CloneCurveAsBSpline(curve, firstBs, outError)) {
        return false;
    }
    ScopedCurve firstGuard(firstBs);

    SmExtent1d natIvl = firstGuard->GetNaturalInterval();
    double dMin = natIvl.GetMin();
    double dMax = natIvl.GetMax();
    double span = dMax - dMin;
    if (!std::isfinite(span) || span <= 1.0e-12) {
        outError = {"DEGENERATE_GEOMETRY", "splitCurve: invalid curve parameter domain", 0};
        return false;
    }

    double u = normalized ? (dMin + span * tSplit) : tSplit;
    double eps = 1.0e-7 * std::max(1.0, span);
    if (u <= dMin + eps || u >= dMax - eps) {
        outError = {"INVALID_INPUT", "splitCurve: split parameter must be strictly inside curve domain", 0};
        return false;
    }

    SmCurve* secondRaw = nullptr;
    SmStatus st = firstGuard->CreateBySplitCurve(*ctx, u, secondRaw);
    ScopedCurve secondGuard(secondRaw);
    if (st != SM_SUCCESS || !secondGuard) {
        outError = MapSmStatus(st, "splitCurve");
        return false;
    }

    outFirst = firstGuard.release();
    outSecond = secondGuard.release();
    return true;
}

bool BlendCurvesOp(
    const Vec3& p1,
    const Vec3& t1,
    const Vec3& p2,
    const Vec3& t2,
    double tension1,
    double tension2,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (!IsFiniteVec3(p1) || !IsFiniteVec3(t1) || !IsFiniteVec3(p2) || !IsFiniteVec3(t2) ||
        !std::isfinite(tension1) || !std::isfinite(tension2)) {
        outError = {"INVALID_INPUT", "blendCurves: parameters must be finite", 0};
        return false;
    }
    double chord = Length(Sub(p2, p1));
    if (chord < 1.0e-9) {
        outError = {"DEGENERATE_GEOMETRY", "blendCurves: endpoints coincide", 0};
        return false;
    }

    Vec3 u1, u2;
    if (!Normalize(t1, u1)) {
        Normalize(Sub(p2, p1), u1);
    }
    if (!Normalize(t2, u2)) {
        Normalize(Sub(p2, p1), u2);
    }

    double s1 = (tension1 > 1.0e-6 ? tension1 : 1.0) * chord;
    double s2 = (tension2 > 1.0e-6 ? tension2 : 1.0) * chord;

    SmApiGetOrCreateContext();
    SmHermiteCurve hermite(
        SmPoint3d(p1[0], p1[1], p1[2]),
        SmVector3d(u1[0] * s1, u1[1] * s1, u1[2] * s1),
        SmPoint3d(p2[0], p2[1], p2[2]),
        SmVector3d(u2[0] * s2, u2[1] * s2, u2[2] * s2),
        3UL
    );

    SmTArray<SmPoint3d> ctrlPts;
    SmStatus st = hermite.GetBSplineControlPolygon(ctrlPts);
    if (st != SM_SUCCESS || ctrlPts.GetSize() != 4) {
        outError = MapSmStatus(st, "blendCurves");
        return false;
    }

    SmTArray<double> knots;
    knots.Add(0.0);
    knots.Add(1.0);
    SmTArray<ULONG> mults;
    mults.Add(4UL);
    mults.Add(4UL);

    SmBSplineCurve* bspline = nullptr;
    SmApiStatus apiSt = SmApiCreateCanonicalCurve(
        ctrlPts,
        knots,
        mults,
        nullptr,
        3UL,
        SM_CF_UNSPECIFIED,
        bspline
    );
    if (apiSt != SM_SUCCESS || bspline == nullptr) {
        outError = MapSmStatus(apiSt, "blendCurves");
        return false;
    }

    outCurve = bspline;
    return true;
}

bool FilletCurvesOp(
    const SmCurve* curve1,
    const SmCurve* curve2,
    double radius,
    bool trim,
    bool join,
    FilletCurvesOutput& outResult,
    MappedError& outError
) {
    outResult = FilletCurvesOutput{};
    if (curve1 == nullptr || curve2 == nullptr) {
        outError = {"INVALID_HANDLE", "filletCurves: invalid curve handle", 0};
        return false;
    }
    if (!std::isfinite(radius) || radius <= 1.0e-9) {
        outError = {"INVALID_INPUT", "filletCurves: radius must be > 0", 0};
        return false;
    }

    SmApiGetOrCreateContext();
    SmBSplineCurve* bs1 = nullptr;
    SmBSplineCurve* bs2 = nullptr;
    if (!CloneCurveAsBSpline(curve1, bs1, outError)) {
        return false;
    }
    ScopedCurve g1(bs1);
    if (!CloneCurveAsBSpline(curve2, bs2, outError)) {
        return false;
    }
    ScopedCurve g2(bs2);

    SmCurveFilletExecutive exec(g1.get(), g2.get(), radius, (trim || join) ? TRUE : FALSE, join ? TRUE : FALSE);
    SmBSplineCurve* filletRaw = nullptr;
    SmStatus st = exec.DoFillet(filletRaw);
    if (st != SM_SUCCESS) {
        outError = MapSmStatus(st, "filletCurves", "FILLET_FAILED");
        return false;
    }

    if (filletRaw == nullptr) {
        filletRaw = exec.GetResult();
    }
    if (filletRaw == nullptr) {
        outError = {"FILLET_FAILED", "filletCurves: SMLib returned null fillet curve", 0};
        return false;
    }

    outResult.filletCurve = filletRaw;
    if (!join && trim) {
        outResult.trimmedCurve1 = g1.release();
        outResult.trimmedCurve2 = g2.release();
    }
    return true;
}

bool ProjectCurveToPlaneOp(
    const SmCurve* curve,
    const Vec3& planeOrigin,
    const Vec3& planeNormal,
    const Vec3* direction,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "projectCurveToPlane: invalid curve handle", 0};
        return false;
    }
    if (!IsFiniteVec3(planeOrigin) || !IsFiniteVec3(planeNormal)) {
        outError = {"INVALID_INPUT", "projectCurveToPlane: plane parameters must be finite", 0};
        return false;
    }
    Vec3 nUnit;
    if (!Normalize(planeNormal, nUnit)) {
        outError = {"INVALID_INPUT", "projectCurveToPlane: planeNormal must be non-zero", 0};
        return false;
    }

    SmContext* ctx = SmApiGetOrCreateContext();
    if (ctx == nullptr) {
        outError = {"INTERNAL_ERROR", "SmContext not initialized", 0};
        return false;
    }

    bool isOblique = false;
    Vec3 dirUnit = nUnit;
    if (direction != nullptr && IsFiniteVec3(*direction) && Normalize(*direction, dirUnit)) {
        double denom = Dot(dirUnit, nUnit);
        if (std::abs(denom) < 1.0e-9) {
            outError = {"INVALID_INPUT", "projectCurveToPlane: projection direction is parallel to plane", 0};
            return false;
        }
        isOblique = (std::abs(std::abs(denom) - 1.0) > 1.0e-6);
    }

    (void)isOblique;
    (void)ctx;

    // Affine-invariant exact NURBS control point projection onto plane along dirUnit
    // If curve is an analytic subclass (e.g. SmLine/SmCircle/SmEllipse), convert to pure NURBS first
    // so SetControlPoint modifies evaluated geometry rather than leaving analytic members stale.
    SmBSplineCurve* bs = nullptr;
    if (curve->IsAnalytic() == TRUE) {
        SmCurve* nurb = nullptr;
        SmStatus nst = curve->CopyAnalyticAsNurb(*ctx, nurb);
        if (nst == SM_SUCCESS && nurb != nullptr && nurb->IsKindOf(SmBSplineCurve_TYPE)) {
            bs = static_cast<SmBSplineCurve*>(nurb);
        } else {
            delete nurb;
        }
    }
    if (bs == nullptr) {
        if (!CloneCurveAsBSpline(curve, bs, outError)) {
            return false;
        }
    }
    ScopedCurve guard(bs);

    double denom = Dot(dirUnit, nUnit);
    if (std::abs(denom) < 1.0e-9) {
        outError = {"INVALID_INPUT", "projectCurveToPlane: projection direction is parallel to plane", 0};
        return false;
    }

    ULONG nCtrl = bs->GetNumberControlPoints();
    bool rational = (bs->IsRational() == TRUE);
    for (ULONG i = 0; i < nCtrl; ++i) {
        SmPoint3d pt;
        double weight = 1.0;
        SmStatus gst = rational
            ? bs->GetControlPoint(SM_CP_EUCLIDIAN_RATIONAL, i, pt, weight)
            : bs->GetControlPoint(SM_CP_NON_RATIONAL, i, pt, weight);
        if (gst != SM_SUCCESS) {
            outError = MapSmStatus(gst, "projectCurveToPlane");
            return false;
        }
        Vec3 p = {pt[0], pt[1], pt[2]};
        double t = Dot(Sub(planeOrigin, p), nUnit) / denom;
        Vec3 proj = Add(p, Scale(dirUnit, t));
        SmStatus sst = bs->SetControlPoint(
            rational ? SM_CP_EUCLIDIAN_RATIONAL : SM_CP_NON_RATIONAL,
            i,
            SmPoint3d(proj[0], proj[1], proj[2]),
            weight
        );
        if (sst != SM_SUCCESS) {
            outError = MapSmStatus(sst, "projectCurveToPlane");
            return false;
        }
    }

    outCurve = guard.release();
    return true;
}

bool GetCurveControlPointsOp(
    const SmCurve* curve,
    CurveControlPointsData& outData,
    MappedError& outError
) {
    outData = CurveControlPointsData{};
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "getCurveControlPoints: invalid curve handle", 0};
        return false;
    }

    SmBSplineCurve* bs = nullptr;
    if (!CloneCurveAsBSpline(curve, bs, outError)) {
        return false;
    }
    ScopedCurve guard(bs);

    ULONG nCtrl = bs->GetNumberControlPoints();
    bool rational = (bs->IsRational() == TRUE);
    outData.degree = static_cast<uint32_t>(bs->GetDegree());
    outData.isRational = rational;
    outData.isClosed = (guard->IsClosed(guard->GetNaturalInterval(), 1.0e-6) == TRUE);
    outData.points.reserve(nCtrl);
    outData.weights.reserve(nCtrl);

    for (ULONG i = 0; i < nCtrl; ++i) {
        SmPoint3d pt;
        double w = 1.0;
        SmStatus st = rational
            ? bs->GetControlPoint(SM_CP_EUCLIDIAN_RATIONAL, i, pt, w)
            : bs->GetControlPoint(SM_CP_NON_RATIONAL, i, pt, w);
        if (st != SM_SUCCESS) {
            outError = MapSmStatus(st, "getCurveControlPoints");
            return false;
        }
        outData.points.push_back({pt[0], pt[1], pt[2]});
        outData.weights.push_back(w);
    }
    return true;
}

bool EditCurveControlPointsOp(
    const SmCurve* curve,
    const std::vector<Vec3>& newPoints,
    SmCurve*& outCurve,
    MappedError& outError
) {
    outCurve = nullptr;
    if (curve == nullptr) {
        outError = {"INVALID_HANDLE", "editCurveControlPoints: invalid curve handle", 0};
        return false;
    }

    SmContext* ctx = SmApiGetOrCreateContext();
    SmBSplineCurve* bs = nullptr;
    if (ctx != nullptr && curve->IsAnalytic() == TRUE) {
        SmCurve* nurb = nullptr;
        if (curve->CopyAnalyticAsNurb(*ctx, nurb) == SM_SUCCESS && nurb != nullptr && nurb->IsKindOf(SmBSplineCurve_TYPE)) {
            bs = static_cast<SmBSplineCurve*>(nurb);
        } else {
            delete nurb;
        }
    }
    if (bs == nullptr) {
        if (!CloneCurveAsBSpline(curve, bs, outError)) {
            return false;
        }
    }
    ScopedCurve guard(bs);

    ULONG nCtrl = bs->GetNumberControlPoints();
    if (newPoints.size() != static_cast<size_t>(nCtrl)) {
        outError = {"INVALID_INPUT", "editCurveControlPoints: point count must match curve control point count", 0};
        return false;
    }

    bool rational = (bs->IsRational() == TRUE);
    for (ULONG i = 0; i < nCtrl; ++i) {
        if (!IsFiniteVec3(newPoints[i])) {
            outError = {"INVALID_INPUT", "editCurveControlPoints: non-finite control point", 0};
            return false;
        }
        double w = 1.0;
        if (rational) {
            SmPoint3d oldPt;
            bs->GetControlPoint(SM_CP_EUCLIDIAN_RATIONAL, i, oldPt, w);
        }
        SmStatus st = bs->SetControlPoint(
            rational ? SM_CP_EUCLIDIAN_RATIONAL : SM_CP_NON_RATIONAL,
            i,
            SmPoint3d(newPoints[i][0], newPoints[i][1], newPoints[i][2]),
            w
        );
        if (st != SM_SUCCESS) {
            outError = MapSmStatus(st, "editCurveControlPoints");
            return false;
        }
    }

    outCurve = guard.release();
    return true;
}

}  // namespace crane::smlib
