#include "handle_table.h"
#include "crash_diagnostics.h"
#include "ops_curves.h"
#include "ops_io.h"
#include "ops_primitives.h"
#include "ops_queries.h"
#include "ops_solids.h"
#include "tessellator.h"
#include "topology_id.h"

#include <SmApiGeneral.h>
#include <SmBrep.h>
#include <SmCurve.h>
#include <SmEdge.h>
#include <SmFace.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <set>
#include <string>
#include <vector>

namespace {

using namespace crane::smlib;

constexpr double kPi = 3.14159265358979323846;

int gChecks = 0;
int gFailures = 0;

void Check(bool cond, const char* msg) {
    ++gChecks;
    if (!cond) {
        std::cerr << "[unit_tests] FAIL: " << msg << std::endl;
        ++gFailures;
    }
}

bool Near(double a, double b, double tol = 1.0e-3) {
    return std::abs(a - b) <= tol;
}

double ComputeSignedVolume(const TessellationResult& mesh) {
    double vol = 0.0;
    for (const auto& f : mesh.faces) {
        for (size_t i = 0; i + 2 < f.indices.size(); i += 3) {
            uint32_t i0 = f.indices[i] * 3;
            uint32_t i1 = f.indices[i + 1] * 3;
            uint32_t i2 = f.indices[i + 2] * 3;
            double x0 = f.positions[i0], y0 = f.positions[i0 + 1], z0 = f.positions[i0 + 2];
            double x1 = f.positions[i1], y1 = f.positions[i1 + 1], z1 = f.positions[i1 + 2];
            double x2 = f.positions[i2], y2 = f.positions[i2 + 1], z2 = f.positions[i2 + 2];
            double cx = y1 * z2 - z1 * y2;
            double cy = z1 * x2 - x1 * z2;
            double cz = x1 * y2 - y1 * x2;
            vol += (x0 * cx + y0 * cy + z0 * cz) / 6.0;
        }
    }
    return vol;
}

std::set<uint32_t> CollectFaceIds(const SmBrep* brep) {
    std::set<uint32_t> ids;
    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        ids.insert(GetTopologyId(faces[i]));
    }
    return ids;
}

std::set<uint32_t> CollectEdgeIds(const SmBrep* brep) {
    std::set<uint32_t> ids;
    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    for (ULONG i = 0; i < edges.GetSize(); ++i) {
        ids.insert(GetTopologyId(edges[i]));
    }
    return ids;
}

uint32_t FindTopFaceId(SmBrep* brep) {
    SmTArray<SmFace*> faces;
    brep->GetFaces(faces);
    uint32_t bestId = 0;
    double bestZ = -1.0e30;
    MappedError err;
    for (ULONG i = 0; i < faces.GetSize(); ++i) {
        uint32_t fid = GetTopologyId(faces[i]);
        FaceInfoData info;
        if (GetFaceInfo(brep, fid, info, err) && info.normalAtCentroid[2] > 0.9 && info.centroid[2] > bestZ) {
            bestZ = info.centroid[2];
            bestId = fid;
        }
    }
    return bestId;
}

uint32_t FindFirstEdgeId(const SmBrep* brep) {
    SmTArray<SmEdge*> edges;
    brep->GetEdges(edges);
    return edges.GetSize() > 0 ? GetTopologyId(edges[0]) : 0;
}

// ============================================================================
// Suite 1: Primitives, Transforms & HandleTable Lifecycle
// ============================================================================
void TestPrimitivesAndLifecycle() {
    std::cout << "[unit_tests] Running TestPrimitivesAndLifecycle..." << std::endl;
    MappedError err;

    // 1. Box + HandleTable + Tessellation + FaceInfo/EdgeInfo + Clone + Transform + Fingerprint
    SmBrep* box = nullptr;
    Check(CreateBoxBrep({0, 0, 0}, {10, 20, 30}, box, err), "CreateBoxBrep succeeded");
    KernelHandle hBox = HandleTable::Instance().InsertBrep(box);
    Check(HandleTable::Instance().GetBrep(hBox) == box, "GetBrep returns valid pointer");
    Check(HandleTable::Instance().GetStats().activeBrepCount == 1, "activeBrepCount == 1");

    MassPropertiesData props;
    Check(ComputeMassProperties(box, props, err), "ComputeMassProperties(box) succeeded");
    Check(Near(props.volume, 6000.0, 1.0e-2), "Box volume == 6000");
    Check(Near(props.surfaceArea, 2200.0, 1.0e-2), "Box surfaceArea == 2200");
    Check(props.faceCount == 6 && props.edgeCount == 12 && props.vertexCount == 8, "Box topology counts");
    Check(props.isClosed && props.isManifold, "Box is closed manifold");

    // Invalid box size error mapping
    SmBrep* badBox = nullptr;
    Check(!CreateBoxBrep({0, 0, 0}, {0, 10, 10}, badBox, err) && badBox == nullptr, "Zero-size box rejected");
    Check(!CreateBoxBrep({0, 0, 0}, {-5, 10, 10}, badBox, err) && badBox == nullptr, "Negative-size box rejected");

    TessellationConfig cfg;
    cfg.quality = "standard";
    TessellationResult mesh;
    Check(TessellateBrep(box, cfg, mesh, err), "TessellateBrep succeeded");
    Check(mesh.faces.size() == 6 && mesh.edges.size() == 12 && mesh.vertices.size() == 8, "Tessellation counts");
    double signedVol = ComputeSignedVolume(mesh);
    Check(signedVol > 0.0 && Near(signedVol, 6000.0, 60.0), "Mesh signed volume matches 6000");

    FaceInfoData fInfo;
    Check(GetFaceInfo(box, mesh.faces[0].faceId, fInfo, err), "GetFaceInfo succeeded");
    Check(fInfo.isPlanar && fInfo.surfaceType == "plane" && fInfo.adjacentEdgeIds.size() == 4, "Box face info");

    EdgeInfoData eInfo;
    Check(GetEdgeInfo(box, mesh.edges[0].edgeId, eInfo, err), "GetEdgeInfo succeeded");
    Check(eInfo.curveType == "line" && eInfo.adjacentFaceIds.size() == 2, "Box edge info");

    // CloneBrep preserves all 6 faceIds 1:1
    std::set<uint32_t> origFaceIds = CollectFaceIds(box);
    Check(origFaceIds.size() == 6 && origFaceIds.count(0) == 0, "Original box has 6 non-zero faceIds");

    SmBrep* cloned = nullptr;
    Check(CloneBrep(box, cloned, err), "CloneBrep succeeded");
    KernelHandle hCloned = HandleTable::Instance().InsertBrep(cloned);
    Check(CollectFaceIds(cloned) == origFaceIds, "CloneBrep preserves all 6 faceIds");

    // TransformBrep: translation + rotation + non-uniform scale (CoW)
    auto tMat = MakeTranslationMat4({100, 0, 0});
    SmBrep* moved = nullptr;
    Check(TransformBrep(box, tMat, moved, err), "TransformBrep(translate) succeeded");
    KernelHandle hMoved = HandleTable::Instance().InsertBrep(moved);
    Check(CollectFaceIds(moved) == origFaceIds, "TransformBrep(translate) preserves all 6 faceIds");
    MassPropertiesData origProps, movedProps;
    Check(ComputeMassProperties(box, origProps, err) && ComputeMassProperties(moved, movedProps, err), "CoW props");
    Check(Near(origProps.centroid[0], 0.0, 1.0e-4) && Near(movedProps.centroid[0], 100.0, 1.0e-4), "Translate CoW");

    auto rMat = MakeRotationAxisMat4({0, 0, 0}, {0, 0, 1}, kPi / 2.0);
    SmBrep* rotated = nullptr;
    Check(TransformBrep(box, rMat, rotated, err), "TransformBrep(rotate) succeeded");
    KernelHandle hRotated = HandleTable::Instance().InsertBrep(rotated);
    MassPropertiesData rotProps;
    Check(ComputeMassProperties(rotated, rotProps, err) && Near(rotProps.volume, 6000.0, 1.0e-2), "Rotate preserves volume");
    Check(Near(rotProps.boundingBox[3] - rotProps.boundingBox[0], 20.0, 1.0e-2), "Rotate 90deg swaps X/Y extents");

    auto sMat = MakeScaleMat4({0, 0, 0}, {2.0, 1.0, 0.5});
    SmBrep* scaled = nullptr;
    Check(TransformBrep(box, sMat, scaled, err), "TransformBrep(non-uniform scale) succeeded");
    KernelHandle hScaled = HandleTable::Instance().InsertBrep(scaled);
    MassPropertiesData scaleProps;
    Check(ComputeMassProperties(scaled, scaleProps, err) && Near(scaleProps.volume, 6000.0, 1.0e-1), "Scale (2,1,0.5) preserves volume");
    Check(Near(scaleProps.boundingBox[3] - scaleProps.boundingBox[0], 20.0, 1.0e-2), "Scale X doubled to 20");

    auto pMat = MakePlaceMat4({0, 0, 0}, {1, 0, 0}, {0, 0, 1}, {10, 20, 30}, {1, 0, 0}, {0, 0, 1}, 1.0, false, 0.0, 0.0);
    SmBrep* placed = nullptr;
    Check(TransformBrep(box, pMat, placed, err), "TransformBrep(MakePlaceMat4) succeeded");
    KernelHandle hPlaced = HandleTable::Instance().InsertBrep(placed);
    MassPropertiesData placedProps;
    Check(ComputeMassProperties(placed, placedProps, err) && Near(placedProps.centroid[0], 10.0, 1.0e-2), "Place centroid X==10");

    // Fingerprint fallback test
    auto session = BeginTopologyTracking(cloned);
    SmTArray<SmFace*> clonedFaces;
    cloned->GetFaces(clonedFaces);
    uint32_t strippedId = GetTopologyId(clonedFaces[0]);
    if (SmAttribute* attr = clonedFaces[0]->FindAttribute(kCraneTopologyIdAttrId)) {
        clonedFaces[0]->RemoveAttribute(attr);
    }
    Check(GetTopologyId(clonedFaces[0]) == 0, "Attribute stripped before fallback");
    TopologyChangeRecord record;
    FinalizeTopologyTracking(std::move(session), cloned, record);
    Check(GetTopologyId(clonedFaces[0]) == strippedId, "Fingerprint fallback restored stripped faceId");

    // 2. BoxFromCorners
    SmBrep* cornerBox = nullptr;
    Check(CreateBoxFromCornersBrep({0, 0, 0}, {4, 0, 0}, {4, 5, 0}, {4, 5, 6}, cornerBox, err), "CreateBoxFromCornersBrep succeeded");
    KernelHandle hCornerBox = HandleTable::Instance().InsertBrep(cornerBox);
    MassPropertiesData cbProps;
    Check(ComputeMassProperties(cornerBox, cbProps, err) && Near(cbProps.volume, 120.0, 1.0e-1), "BoxFromCorners volume == 120");

    // 3. Sphere
    SmBrep* sphere = nullptr;
    Check(CreateSphereBrep({5, -3, 2}, 4.0, sphere, err), "CreateSphereBrep succeeded");
    KernelHandle hSphere = HandleTable::Instance().InsertBrep(sphere);
    MassPropertiesData sphProps;
    Check(ComputeMassProperties(sphere, sphProps, err), "Sphere mass props");
    Check(Near(sphProps.volume, (4.0 / 3.0) * kPi * 64.0, 0.5), "Sphere volume == 4/3*pi*r^3");
    Check(Near(sphProps.surfaceArea, 4.0 * kPi * 16.0, 0.5), "Sphere surfaceArea == 4*pi*r^2");
    Check(Near(sphProps.centroid[0], 5.0, 1.0e-2) && Near(sphProps.centroid[1], -3.0, 1.0e-2), "Sphere centroid");
    SmBrep* badSphere = nullptr;
    Check(!CreateSphereBrep({0, 0, 0}, -1.0, badSphere, err) && badSphere == nullptr, "Negative radius sphere rejected");

    // 4. Cylinder (Z-axis + tilted axis + FromPoints)
    SmBrep* cyl = nullptr;
    Check(CreateCylinderBrep({0, 0, 0}, {0, 0, 1}, 3.0, 10.0, cyl, err), "CreateCylinderBrep succeeded");
    KernelHandle hCyl = HandleTable::Instance().InsertBrep(cyl);
    MassPropertiesData cylProps;
    Check(ComputeMassProperties(cyl, cylProps, err), "Cylinder mass props");
    Check(Near(cylProps.volume, kPi * 9.0 * 10.0, 0.5), "Cylinder volume == pi*r^2*h");
    Check(Near(cylProps.surfaceArea, 2.0 * kPi * 3.0 * (3.0 + 10.0), 0.5), "Cylinder surfaceArea");
    Check(cylProps.faceCount == 3 && cylProps.isClosed, "Cylinder has 3 faces and is closed");

    SmBrep* tiltedCyl = nullptr;
    Check(CreateCylinderBrep({0, 0, 0}, {1, 1, 0}, 2.0, 5.0, tiltedCyl, err), "Tilted cylinder succeeded");
    KernelHandle hTiltedCyl = HandleTable::Instance().InsertBrep(tiltedCyl);
    MassPropertiesData tcProps;
    Check(ComputeMassProperties(tiltedCyl, tcProps, err) && Near(tcProps.volume, kPi * 4.0 * 5.0, 0.5), "Tilted cylinder volume");

    SmBrep* ptsCyl = nullptr;
    Check(CreateCylinderFromPointsBrep({0, 0, 0}, {3, 0, 0}, {0, 0, 8}, ptsCyl, err), "CreateCylinderFromPointsBrep succeeded");
    KernelHandle hPtsCyl = HandleTable::Instance().InsertBrep(ptsCyl);
    MassPropertiesData pcProps;
    Check(ComputeMassProperties(ptsCyl, pcProps, err) && Near(pcProps.volume, kPi * 9.0 * 8.0, 0.5), "CylinderFromPoints volume");

    SmBrep* badCyl = nullptr;
    Check(!CreateCylinderBrep({0, 0, 0}, {0, 0, 1}, 0.0, 5.0, badCyl, err) && badCyl == nullptr, "Zero radius cylinder rejected");

    // 5. Cone (pointed + frustum)
    SmBrep* cone = nullptr;
    Check(CreateConeBrep({0, 0, 0}, {0, 0, 1}, 3.0, 0.0, 9.0, cone, err), "Pointed cone succeeded");
    KernelHandle hCone = HandleTable::Instance().InsertBrep(cone);
    MassPropertiesData coneProps;
    Check(ComputeMassProperties(cone, coneProps, err) && Near(coneProps.volume, (1.0 / 3.0) * kPi * 9.0 * 9.0, 0.5), "Pointed cone volume");

    SmBrep* frustum = nullptr;
    Check(CreateConeBrep({0, 0, 0}, {0, 0, 1}, 4.0, 2.0, 6.0, frustum, err), "Frustum cone succeeded");
    KernelHandle hFrustum = HandleTable::Instance().InsertBrep(frustum);
    MassPropertiesData frProps;
    double expectedFrustumVol = (1.0 / 3.0) * kPi * 6.0 * (16.0 + 8.0 + 4.0);
    Check(ComputeMassProperties(frustum, frProps, err) && Near(frProps.volume, expectedFrustumVol, 0.5), "Frustum volume");

    // 6. Torus + error boundary
    SmBrep* torus = nullptr;
    Check(CreateTorusBrep({0, 0, 0}, {0, 0, 1}, 10.0, 2.0, torus, err), "CreateTorusBrep succeeded");
    KernelHandle hTorus = HandleTable::Instance().InsertBrep(torus);
    MassPropertiesData torProps;
    Check(ComputeMassProperties(torus, torProps, err), "Torus mass props");
    Check(Near(torProps.volume, 2.0 * kPi * kPi * 10.0 * 4.0, 2.0), "Torus volume == 2*pi^2*R*r^2");
    Check(Near(torProps.surfaceArea, 4.0 * kPi * kPi * 10.0 * 2.0, 2.0), "Torus surfaceArea == 4*pi^2*R*r");
    SmBrep* badTorus = nullptr;
    Check(!CreateTorusBrep({0, 0, 0}, {0, 0, 1}, 3.0, 4.0, badTorus, err) && badTorus == nullptr, "minor>=major torus rejected");

    // 7. Generational handle safety + zero-leak check
    Check(HandleTable::Instance().Dispose(hBox), "Dispose(hBox) returns true");
    Check(!HandleTable::Instance().Dispose(hBox), "Second Dispose(hBox) returns false");
    Check(HandleTable::Instance().GetBrep(hBox) == nullptr, "Stale handle returns nullptr");
    for (KernelHandle h : {hCloned, hMoved, hRotated, hScaled, hPlaced, hCornerBox, hSphere, hCyl, hTiltedCyl, hPtsCyl, hCone, hFrustum, hTorus}) {
        Check(HandleTable::Instance().Dispose(h), "Dispose primitive handle");
    }
    auto stats = HandleTable::Instance().GetStats();
    Check(stats.activeBrepCount == 0 && stats.activeCurveCount == 0, "Zero leaks after TestPrimitivesAndLifecycle");
}

// ============================================================================
// Suite 2: Curves Creation, Modification & Operations
// ============================================================================
void TestCurves() {
    std::cout << "[unit_tests] Running TestCurves..." << std::endl;
    MappedError err;
    std::vector<KernelHandle> curveHandles;
    auto track = [&](SmCurve* c) -> KernelHandle {
        KernelHandle h = HandleTable::Instance().InsertCurve(c);
        curveHandles.push_back(h);
        return h;
    };

    // Line + degenerate line
    SmCurve* line = nullptr;
    Check(CreateLineCurve({0, 0, 0}, {3, 4, 0}, line, err), "CreateLineCurve succeeded");
    track(line);
    SampledCurveData lineSample;
    Check(SampleCurveOp(line, 0.01, lineSample, err) && Near(lineSample.length, 5.0, 1.0e-3) && !lineSample.isClosed, "Line length == 5");
    EvaluatedCurvePoint evalMid;
    Check(EvaluateCurveOp(line, 0.5, evalMid, err) && Near(evalMid.point[0], 1.5, 1.0e-3) && Near(evalMid.point[1], 2.0, 1.0e-3), "Line midpoint");
    SmCurve* badLine = nullptr;
    Check(!CreateLineCurve({1, 1, 1}, {1, 1, 1}, badLine, err) && badLine == nullptr, "Degenerate line rejected");

    // Arc + Arc3Pt + ArcCenterStartEnd + collinear error
    SmCurve* arc = nullptr;
    Check(CreateArcCurve({0, 0, 0}, {0, 0, 1}, {5, 0, 0}, kPi / 2.0, arc, err), "CreateArcCurve succeeded");
    track(arc);
    SampledCurveData arcSample;
    Check(SampleCurveOp(arc, 0.01, arcSample, err) && Near(arcSample.length, 5.0 * kPi / 2.0, 0.05), "Quarter arc length");

    SmCurve* arc3 = nullptr;
    Check(CreateArc3PtCurve({5, 0, 0}, {0, 5, 0}, {-5, 0, 0}, arc3, err), "CreateArc3PtCurve succeeded");
    track(arc3);
    SampledCurveData arc3Sample;
    Check(SampleCurveOp(arc3, 0.01, arc3Sample, err) && Near(arc3Sample.length, 5.0 * kPi, 0.1), "Semicircle arc3pt length");
    SmCurve* badArc3 = nullptr;
    Check(!CreateArc3PtCurve({0, 0, 0}, {1, 0, 0}, {2, 0, 0}, badArc3, err) && badArc3 == nullptr, "Collinear Arc3Pt rejected");

    SmCurve* arcCse = nullptr;
    Vec3 zNorm{0, 0, 1};
    Check(CreateArcCenterStartEndCurve({0, 0, 0}, {4, 0, 0}, {0, 4, 0}, &zNorm, arcCse, err), "CreateArcCenterStartEndCurve succeeded");
    track(arcCse);

    // Circle + Circle3Pt + Circle2Pt
    SmCurve* circle = nullptr;
    Check(CreateCircleCurve({0, 0, 0}, {0, 1, 0}, 6.0, circle, err), "CreateCircleCurve(Y-normal) succeeded");
    track(circle);
    SampledCurveData circSample;
    Check(SampleCurveOp(circle, 0.01, circSample, err) && Near(circSample.length, 2.0 * kPi * 6.0, 0.1) && circSample.isClosed, "Circle circumference & closed");

    SmCurve* circle3 = nullptr;
    Check(CreateCircle3PtCurve({3, 0, 0}, {0, 3, 0}, {-3, 0, 0}, circle3, err), "CreateCircle3PtCurve succeeded");
    track(circle3);

    SmCurve* circle2 = nullptr;
    Check(CreateCircle2PtCurve({-2, 0, 0}, {2, 0, 0}, {0, 0, 1}, circle2, err), "CreateCircle2PtCurve succeeded");
    track(circle2);

    // Ellipse + EllipseFromPoints
    SmCurve* ellipse = nullptr;
    Check(CreateEllipseCurve({0, 0, 0}, {0, 0, 1}, {1, 0, 0}, 6.0, 3.0, ellipse, err), "CreateEllipseCurve succeeded");
    track(ellipse);
    SampledCurveData ellSample;
    Check(SampleCurveOp(ellipse, 0.01, ellSample, err) && ellSample.isClosed && ellSample.positions.size() >= 12, "Ellipse sampled & closed");
    // Verify ellipse equation on sampled point
    double ex = ellSample.positions[0], ey = ellSample.positions[1];
    Check(Near((ex * ex) / 36.0 + (ey * ey) / 9.0, 1.0, 1.0e-2), "Ellipse point satisfies x^2/a^2 + y^2/b^2 == 1");

    SmCurve* ellPts = nullptr;
    Check(CreateEllipseFromPointsCurve({0, 0, 0}, {5, 0, 0}, {0, 2, 0}, ellPts, err), "CreateEllipseFromPointsCurve succeeded");
    track(ellPts);

    // Rectangle + Rectangle3Pt + RectangleFromCorners
    SmCurve* rect = nullptr;
    Check(CreateRectangleCurve({0, 0, 0}, {0, 0, 1}, {1, 0, 0}, 10.0, 4.0, rect, err), "CreateRectangleCurve succeeded");
    track(rect);
    SampledCurveData rectSample;
    Check(SampleCurveOp(rect, 0.01, rectSample, err) && Near(rectSample.length, 28.0, 0.05) && rectSample.isClosed, "Rectangle perimeter == 28");

    SmCurve* rect3 = nullptr;
    Check(CreateRectangle3PtCurve({0, 0, 0}, {6, 0, 0}, {6, 4, 0}, rect3, err), "CreateRectangle3PtCurve succeeded");
    track(rect3);

    SmCurve* rectCorners = nullptr;
    Check(CreateRectangleFromCornersCurve({0, 0, 0}, {5, 3, 0}, {0, 0, 1}, nullptr, rectCorners, err), "CreateRectangleFromCornersCurve succeeded");
    track(rectCorners);

    // Polygon + PolygonFromCenterPoint + invalid sides
    SmCurve* poly = nullptr;
    Check(CreatePolygonCurve({0, 0, 0}, {0, 0, 1}, 5.0, 6, poly, err), "CreatePolygonCurve(6) succeeded");
    track(poly);
    SampledCurveData polySample;
    Check(SampleCurveOp(poly, 0.01, polySample, err) && Near(polySample.length, 30.0, 0.1) && polySample.isClosed, "Hexagon perimeter == 30");
    SmCurve* badPoly = nullptr;
    Check(!CreatePolygonCurve({0, 0, 0}, {0, 0, 1}, 5.0, 2, badPoly, err) && badPoly == nullptr, "Polygon sides < 3 rejected");

    SmCurve* polyPt = nullptr;
    Check(CreatePolygonFromCenterPointCurve({0, 0, 0}, {5, 0, 0}, {0, 0, 1}, 4, true, polyPt, err), "CreatePolygonFromCenterPointCurve succeeded");
    track(polyPt);

    // InterpolatedSpline (open & closed)
    SmCurve* openSpline = nullptr;
    Check(CreateInterpolatedSplineCurve({{0, 0, 0}, {2, 3, 0}, {5, 1, 0}, {8, 4, 0}}, false, openSpline, err), "Open spline succeeded");
    track(openSpline);
    EvaluatedCurvePoint spStart, spEnd;
    Check(EvaluateCurveOp(openSpline, 0.0, spStart, err) && Near(spStart.point[0], 0.0, 1.0e-2), "Spline starts at p0");
    Check(EvaluateCurveOp(openSpline, 1.0, spEnd, err) && Near(spEnd.point[0], 8.0, 1.0e-2), "Spline ends at p3");

    SmCurve* closedSpline = nullptr;
    Check(CreateInterpolatedSplineCurve({{0, 0, 0}, {4, 0, 0}, {4, 4, 0}, {0, 4, 0}}, true, closedSpline, err), "Closed spline succeeded");
    track(closedSpline);
    SampledCurveData csSample;
    Check(SampleCurveOp(closedSpline, 0.05, csSample, err) && csSample.isClosed, "Closed spline is closed");

    // Spiral + SpiralFromPoints
    SmCurve* spiral = nullptr;
    Check(CreateSpiralCurve({0, 0, 0}, {0, 0, 1}, {2, 0, 0}, 2.0, 10.0, 4.0, true, spiral, err), "Tapered spiral succeeded");
    track(spiral);
    EvaluatedCurvePoint spEndEval;
    Check(EvaluateCurveOp(spiral, 1.0, spEndEval, err) && Near(spEndEval.point[2], 10.0, 0.1), "Spiral reaches height 10");

    SmCurve* spiralPts = nullptr;
    Check(CreateSpiralFromPointsCurve({0, 0, 0}, {0, 0, 6}, {2, 0, 0}, 1.5, 0.0, spiralPts, err), "CreateSpiralFromPointsCurve succeeded");
    track(spiralPts);

    // OffsetCurve + TransformCurve + MirrorCurve + ProjectCurveToPlane
    SmCurve* xyCircle = nullptr;
    Check(CreateCircleCurve({0, 0, 0}, {0, 0, 1}, 5.0, xyCircle, err), "XY circle for offset");
    track(xyCircle);
    SmCurve* offCircle = nullptr;
    Check(OffsetCurveOp(xyCircle, 2.0, &zNorm, offCircle, err), "OffsetCurveOp succeeded");
    track(offCircle);
    SampledCurveData offSample;
    Check(SampleCurveOp(offCircle, 0.01, offSample, err) && (Near(offSample.length, 2.0 * kPi * 7.0, 0.2) || Near(offSample.length, 2.0 * kPi * 3.0, 0.2)), "Offset circle radius changed by 2");

    SmCurve* movedCurve = nullptr;
    Check(TransformCurve(line, MakeTranslationMat4({10, 0, 0}), movedCurve, err), "TransformCurve succeeded");
    track(movedCurve);
    EvaluatedCurvePoint mcEval;
    Check(EvaluateCurveOp(movedCurve, 0.0, mcEval, err) && Near(mcEval.point[0], 10.0, 1.0e-3), "TransformCurve moved start to X=10");

    SmCurve* mirroredCurve = nullptr;
    Check(MirrorCurve(line, {0, 0, 0}, {1, 0, 0}, mirroredCurve, err), "MirrorCurve succeeded");
    track(mirroredCurve);
    EvaluatedCurvePoint mirEval;
    Check(EvaluateCurveOp(mirroredCurve, 1.0, mirEval, err) && Near(mirEval.point[0], -3.0, 1.0e-3), "MirrorCurve flipped X to -3");

    SmCurve* slantLine = nullptr;
    Check(CreateLineCurve({0, 0, 5}, {4, 0, 9}, slantLine, err), "Slant line for projection");
    track(slantLine);
    SmCurve* projPlaneCurve = nullptr;
    Check(ProjectCurveToPlaneOp(slantLine, {0, 0, 0}, {0, 0, 1}, nullptr, projPlaneCurve, err), "ProjectCurveToPlaneOp succeeded");
    track(projPlaneCurve);
    EvaluatedCurvePoint ppEval;
    Check(EvaluateCurveOp(projPlaneCurve, 0.5, ppEval, err) && Near(ppEval.point[2], 0.0, 1.0e-3), "Projected curve lies on Z=0");

    // ProjectCurveOntoBrepOp
    SmBrep* projBox = nullptr;
    Check(CreateBoxBrep({0, 0, 0}, {10, 10, 2}, projBox, err), "Box for curve projection");
    KernelHandle hProjBox = HandleTable::Instance().InsertBrep(projBox);
    SmCurve* topLine = nullptr;
    Check(CreateLineCurve({-2, 0, 5}, {2, 0, 5}, topLine, err), "Line above box");
    track(topLine);
    Vec3 downDir{0, 0, -1};
    std::vector<SmCurve*> projBrepCurves;
    Check(ProjectCurveOntoBrepOp(topLine, projBox, &downDir, projBrepCurves, err) && !projBrepCurves.empty(), "ProjectCurveOntoBrepOp succeeded");
    for (SmCurve* c : projBrepCurves) track(c);

    // JoinCurvesOp (success + gap error)
    SmCurve* seg1 = nullptr;
    SmCurve* seg2 = nullptr;
    SmCurve* segFar = nullptr;
    Check(CreateLineCurve({0, 0, 0}, {5, 0, 0}, seg1, err), "seg1");
    Check(CreateLineCurve({5, 0, 0}, {5, 5, 0}, seg2, err), "seg2");
    Check(CreateLineCurve({20, 0, 0}, {25, 0, 0}, segFar, err), "segFar");
    track(seg1); track(seg2); track(segFar);
    SmCurve* joined = nullptr;
    Check(JoinCurvesOp({seg1, seg2}, 1.0e-3, joined, err), "JoinCurvesOp touching succeeded");
    track(joined);
    SampledCurveData joinSample;
    Check(SampleCurveOp(joined, 0.01, joinSample, err) && Near(joinSample.length, 10.0, 0.05), "Joined length == 10");
    SmCurve* badJoin = nullptr;
    Check(!JoinCurvesOp({seg1, segFar}, 1.0e-3, badJoin, err) && badJoin == nullptr, "JoinCurvesOp gap rejected");

    // ExtractEdgeCurve, TrimCurve, SplitCurve, BlendCurves, FilletCurves
    SmCurve* edgeCurve = nullptr;
    uint32_t firstEdge = FindFirstEdgeId(projBox);
    Check(ExtractEdgeCurveOp(projBox, firstEdge, edgeCurve, err), "ExtractEdgeCurveOp succeeded");
    track(edgeCurve);

    SmCurve* trimmed = nullptr;
    Check(TrimCurveOp(line, 0.2, 0.8, true, trimmed, err), "TrimCurveOp succeeded");
    track(trimmed);
    SampledCurveData trimSample;
    Check(SampleCurveOp(trimmed, 0.01, trimSample, err) && Near(trimSample.length, 3.0, 0.05), "Trimmed length == 3");

    SmCurve* splitA = nullptr;
    SmCurve* splitB = nullptr;
    Check(SplitCurveOp(line, 0.5, true, splitA, splitB, err), "SplitCurveOp succeeded");
    track(splitA); track(splitB);

    SmCurve* blend = nullptr;
    Check(BlendCurvesOp({0, 0, 0}, {1, 0, 0}, {5, 5, 0}, {0, 1, 0}, 1.0, 1.0, blend, err), "BlendCurvesOp succeeded");
    track(blend);

    FilletCurvesOutput filletOut;
    Check(FilletCurvesOp(seg1, seg2, 1.0, true, false, filletOut, err) && filletOut.filletCurve != nullptr, "FilletCurvesOp succeeded");
    if (filletOut.filletCurve) track(filletOut.filletCurve);
    if (filletOut.trimmedCurve1) track(filletOut.trimmedCurve1);
    if (filletOut.trimmedCurve2) track(filletOut.trimmedCurve2);

    // Control points & contour corner / fillet / segment offset
    CurveControlPointsData cpData;
    Check(GetCurveControlPointsOp(openSpline, cpData, err) && cpData.points.size() >= 4, "GetCurveControlPointsOp succeeded");
    auto newPts = cpData.points;
    newPts[1][1] += 2.0;
    SmCurve* editedSpline = nullptr;
    Check(EditCurveControlPointsOp(openSpline, newPts, editedSpline, err), "EditCurveControlPointsOp succeeded");
    track(editedSpline);

    SmCurve* xformCpSpline = nullptr;
    Check(TransformCurveControlPointsOp(openSpline, {1}, MakeTranslationMat4({0, 1, 0}), xformCpSpline, err), "TransformCurveControlPointsOp succeeded");
    track(xformCpSpline);

    std::vector<ContourCornerInfoData> corners;
    Check(GetContourCornerInfoOp(rect, corners, err) && corners.size() == 4, "GetContourCornerInfoOp found 4 corners");
    SmCurve* filletedRect = nullptr;
    Check(FilletContourVerticesOp(rect, {{0, 0.5}}, filletedRect, err), "FilletContourVerticesOp succeeded");
    track(filletedRect);
    SmCurve* offsetSegRect = nullptr;
    Check(OffsetContourSegmentOp(rect, 0, 1.0, offsetSegRect, err), "OffsetContourSegmentOp succeeded");
    track(offsetSegRect);

    // Cleanup all curves & box
    Check(HandleTable::Instance().Dispose(hProjBox), "Dispose projBox");
    for (KernelHandle h : curveHandles) {
        Check(HandleTable::Instance().Dispose(h), "Dispose curve handle");
    }
    auto stats = HandleTable::Instance().GetStats();
    Check(stats.activeBrepCount == 0 && stats.activeCurveCount == 0, "Zero leaks after TestCurves");
}

// ============================================================================
// Suite 3: Solids, Booleans, Features & Direct Modeling
// ============================================================================
void TestSolids() {
    std::cout << "[unit_tests] Running TestSolids..." << std::endl;
    MappedError err;
    std::vector<KernelHandle> brepHandles;
    std::vector<KernelHandle> curveHandles;
    auto trackB = [&](SmBrep* b) -> KernelHandle {
        KernelHandle h = HandleTable::Instance().InsertBrep(b);
        brepHandles.push_back(h);
        return h;
    };
    auto trackC = [&](SmCurve* c) -> KernelHandle {
        KernelHandle h = HandleTable::Instance().InsertCurve(c);
        curveHandles.push_back(h);
        return h;
    };

    // 1. ExtrudeOp (curve capped + uncapped + bidirectional + BRep face)
    SmCurve* rect = nullptr;
    Check(CreateRectangleCurve({0, 0, 0}, {0, 0, 1}, {1, 0, 0}, 4.0, 5.0, rect, err), "Rect for extrude");
    trackC(rect);

    SolidOpResult extCapped;
    Check(ExtrudeOp(rect, nullptr, {0, 0, 1}, 6.0, 2.0, 0.0, true, extCapped, err), "ExtrudeOp bidirectional capped succeeded");
    trackB(extCapped.brep);
    MassPropertiesData extProps;
    Check(ComputeMassProperties(extCapped.brep, extProps, err) && Near(extProps.volume, 160.0, 0.5), "Bidirectional extrude volume == 4*5*8=160");

    SolidOpResult extOpen;
    Check(ExtrudeOp(rect, nullptr, {0, 0, 1}, 5.0, 0.0, 0.0, false, extOpen, err), "ExtrudeOp uncapped succeeded");
    trackB(extOpen.brep);
    MassPropertiesData extOpenProps;
    Check(ComputeMassProperties(extOpen.brep, extOpenProps, err) && !extOpenProps.isClosed, "Uncapped extrude is open");

    uint32_t topFaceId = FindTopFaceId(extCapped.brep);
    SolidOpResult faceExt;
    Check(ExtrudeOp(nullptr, extCapped.brep, {0, 0, 1}, 3.0, 0.0, 0.0, true, faceExt, err, topFaceId), "ExtrudeOp(faceId) succeeded");
    trackB(faceExt.brep);

    // 2. RevolveOp (full 2*pi + half pi)
    SmCurve* revProfile = nullptr;
    Check(CreateRectangleCurve({5, 0, 0}, {0, 1, 0}, {1, 0, 0}, 2.0, 4.0, revProfile, err), "Rect for revolve");
    trackC(revProfile);
    SolidOpResult revFull;
    Check(RevolveOp(revProfile, nullptr, {0, 0, 0}, {0, 0, 1}, 2.0 * kPi, true, revFull, err), "RevolveOp(2*pi) succeeded");
    trackB(revFull.brep);
    MassPropertiesData revProps;
    // Pappus centroid theorem: V = 2*pi * R_centroid * Area = 2*pi * 5 * (2*4) = 80*pi
    Check(ComputeMassProperties(revFull.brep, revProps, err) && Near(revProps.volume, 80.0 * kPi, 2.0), "Revolve(2*pi) volume == 80*pi");

    SolidOpResult revHalf;
    Check(RevolveOp(revProfile, nullptr, {0, 0, 0}, {0, 0, 1}, kPi, true, revHalf, err), "RevolveOp(pi) succeeded");
    trackB(revHalf.brep);
    MassPropertiesData revHalfProps;
    Check(ComputeMassProperties(revHalf.brep, revHalfProps, err) && Near(revHalfProps.volume, 40.0 * kPi, 2.0), "Revolve(pi) volume == 40*pi");

    // 3. BooleanOp (Union / Subtract / Intersect inclusion-exclusion + multi-tool + CoW)
    SmBrep* boxA = nullptr;
    SmBrep* boxB = nullptr;
    SmBrep* boxC = nullptr;
    Check(CreateBoxBrep({0, 0, 0}, {10, 10, 10}, boxA, err), "boxA");
    Check(CreateBoxBrep({5, 0, 0}, {10, 10, 10}, boxB, err), "boxB");
    Check(CreateBoxBrep({-5, 0, 0}, {10, 10, 10}, boxC, err), "boxC");
    trackB(boxA); trackB(boxB); trackB(boxC);

    SolidOpResult boolU, boolS, boolI, boolMulti;
    Check(BooleanOp(BooleanOpKind::Union, boxA, {boxB}, boolU, err), "Boolean Union succeeded");
    Check(BooleanOp(BooleanOpKind::Subtract, boxA, {boxB}, boolS, err), "Boolean Subtract succeeded");
    Check(BooleanOp(BooleanOpKind::Intersect, boxA, {boxB}, boolI, err), "Boolean Intersect succeeded");
    Check(BooleanOp(BooleanOpKind::Union, boxA, {boxB, boxC}, boolMulti, err), "Boolean multi-tool Union succeeded");
    trackB(boolU.brep); trackB(boolS.brep); trackB(boolI.brep); trackB(boolMulti.brep);

    MassPropertiesData pU, pS, pI, pMulti, pAOrig;
    Check(ComputeMassProperties(boolU.brep, pU, err) && Near(pU.volume, 1500.0, 1.0), "Union volume == 1500");
    Check(ComputeMassProperties(boolS.brep, pS, err) && Near(pS.volume, 500.0, 1.0), "Subtract volume == 500");
    Check(ComputeMassProperties(boolI.brep, pI, err) && Near(pI.volume, 500.0, 1.0), "Intersect volume == 500");
    Check(Near(pU.volume + pI.volume, 2000.0, 1.0), "Inclusion-exclusion V(A u B) + V(A n B) == V(A) + V(B)");
    Check(ComputeMassProperties(boolMulti.brep, pMulti, err) && Near(pMulti.volume, 2000.0, 1.0), "Multi-tool Union volume == 2000");
    Check(ComputeMassProperties(boxA, pAOrig, err) && Near(pAOrig.volume, 1000.0, 1.0), "Boolean CoW preserves boxA");

    // 4. CutBrepByPlaneOp, CutBrepByBrepOp, CutBrepByCurveOp
    SolidOpResult cutPlane;
    Check(CutBrepByPlaneOp(boxA, {0, 0, 0}, {1, 0, 0}, cutPlane, err), "CutBrepByPlaneOp succeeded");
    trackB(cutPlane.brep);
    MassPropertiesData cutPlaneProps;
    Check(ComputeMassProperties(cutPlane.brep, cutPlaneProps, err) && Near(cutPlaneProps.volume, 500.0, 1.0), "Plane cut half volume == 500");

    SolidOpResult cutBrep;
    Check(CutBrepByBrepOp(boxA, boxB, cutBrep, err), "CutBrepByBrepOp succeeded");
    trackB(cutBrep.brep);

    SmCurve* cutLine = nullptr;
    Check(CreateLineCurve({0, -10, 0}, {0, 10, 0}, cutLine, err), "Cut line");
    trackC(cutLine);
    std::vector<SolidOpResult> cutCurveRes;
    Vec3 zDir{0, 0, 1};
    Check(CutBrepByCurveOp(boxA, cutLine, &zDir, true, cutCurveRes, err) && cutCurveRes.size() >= 1, "CutBrepByCurveOp succeeded");
    for (auto& r : cutCurveRes) trackB(r.brep);

    // 5. ImprintBrepOp, ImprintBrepByPlaneOp, ImprintBrepByCurveOp
    SolidOpResult impBrep, impPlane, impCurve;
    Check(ImprintBrepOp(boxA, boxB, impBrep, err), "ImprintBrepOp succeeded");
    trackB(impBrep.brep);
    Check(ImprintBrepByPlaneOp(boxA, {}, {0, 0, 0}, {1, 0, 0}, impPlane, err), "ImprintBrepByPlaneOp succeeded");
    trackB(impPlane.brep);
    Check(ImprintBrepByCurveOp(boxA, {}, cutLine, &zDir, impCurve, err), "ImprintBrepByCurveOp succeeded");
    trackB(impCurve.brep);

    // 6. MirrorBrepOp & SymmetryMirrorSolidOp
    SmBrep* offBox = nullptr;
    Check(CreateBoxBrep({10, 0, 0}, {4, 4, 4}, offBox, err), "offBox for mirror");
    trackB(offBox);
    SolidOpResult mirrored;
    Check(MirrorBrepOp(offBox, {0, 0, 0}, {1, 0, 0}, mirrored, err), "MirrorBrepOp succeeded");
    trackB(mirrored.brep);
    MassPropertiesData mirProps;
    Check(ComputeMassProperties(mirrored.brep, mirProps, err) && Near(mirProps.volume, 64.0, 0.2) && Near(mirProps.centroid[0], -10.0, 1.0e-2), "Mirror centroid == -10 & volume == 64");

    std::vector<SolidOpResult> symRes;
    Check(SymmetryMirrorSolidOp(boxA, {0, 0, 0}, {1, 0, 0}, 0.0, true, true, symRes, err) && !symRes.empty(), "SymmetryMirrorSolidOp succeeded");
    for (auto& r : symRes) trackB(r.brep);

    // 7. FilletEdgesOp + RemoveFilletOp + ChamferEdgesOp + over-limit error
    uint32_t edge0 = FindFirstEdgeId(boxA);
    SolidOpResult filleted;
    Check(FilletEdgesOp(boxA, {edge0}, 1.0, 0, 1, 0.5, filleted, err), "FilletEdgesOp succeeded");
    trackB(filleted.brep);
    MassPropertiesData filProps;
    Check(ComputeMassProperties(filleted.brep, filProps, err) && filProps.volume < 1000.0 && filProps.faceCount == 7, "Fillet reduces volume & adds 1 face");

    if (!filleted.changes.createdFaces.empty()) {
        SolidOpResult unfilleted;
        Check(RemoveFilletOp(filleted.brep, filleted.changes.createdFaces, unfilleted, err), "RemoveFilletOp succeeded");
        trackB(unfilleted.brep);
        MassPropertiesData ufProps;
        Check(ComputeMassProperties(unfilleted.brep, ufProps, err) && ufProps.volume >= filProps.volume - 1.0 && ufProps.isClosed, "RemoveFillet produces valid closed solid");
    }

    SolidOpResult badFillet;
    Check(!FilletEdgesOp(boxA, {edge0}, 50.0, 0, 1, 0.5, badFillet, err) && badFillet.brep == nullptr, "Over-limit fillet rejected");

    SolidOpResult chamfered;
    Check(ChamferEdgesOp(boxA, {edge0}, 1.0, chamfered, err), "ChamferEdgesOp succeeded");
    trackB(chamfered.brep);
    MassPropertiesData chProps;
    // Chamfering 1 edge of length 10 by distance 1 removes triangular prism 0.5 * 1 * 1 * 10 = 5
    Check(ComputeMassProperties(chamfered.brep, chProps, err) && Near(chProps.volume, 995.0, 0.5), "Chamfer volume == 995");

    // 8. LoftCurvesOp (2 circles -> frustum analytical volume)
    SmCurve* cBot = nullptr;
    SmCurve* cTop = nullptr;
    Check(CreateCircleCurve({0, 0, 0}, {0, 0, 1}, 4.0, cBot, err), "Loft bottom circle");
    Check(CreateCircleCurve({0, 0, 6}, {0, 0, 1}, 2.0, cTop, err), "Loft top circle");
    trackC(cBot); trackC(cTop);
    SolidOpResult lofted;
    Check(LoftCurvesOp({{cBot}, {cTop}}, 1, true, lofted, err), "LoftCurvesOp(degree=1, capped) succeeded");
    trackB(lofted.brep);
    MassPropertiesData loftProps;
    double expectedLoftVol = (1.0 / 3.0) * kPi * 6.0 * (16.0 + 8.0 + 4.0);
    Check(ComputeMassProperties(lofted.brep, loftProps, err) && Near(loftProps.volume, expectedLoftVol, 2.0), "Loft frustum volume matches");

    // 9. PipeSweepOp (capEnds=true vs false regression) & CurveSweepOp
    SmCurve* pipePath = nullptr;
    Check(CreateLineCurve({0, 0, 0}, {0, 0, 6}, pipePath, err), "Pipe straight path");
    trackC(pipePath);
    SolidOpResult pipeOpen, pipeClosed;
    Check(PipeSweepOp(pipePath, 1.0, false, pipeOpen, err), "PipeSweepOp(capEnds=false) succeeded");
    Check(PipeSweepOp(pipePath, 1.0, true, pipeClosed, err), "PipeSweepOp(capEnds=true) succeeded");
    trackB(pipeOpen.brep); trackB(pipeClosed.brep);
    MassPropertiesData poProps, pcProps;
    Check(ComputeMassProperties(pipeOpen.brep, poProps, err) && !poProps.isClosed && poProps.faceCount == 1, "Uncapped pipe has 1 open face");
    Check(ComputeMassProperties(pipeClosed.brep, pcProps, err) && pcProps.isClosed && pcProps.faceCount == 3 && Near(pcProps.volume, 6.0 * kPi, 0.5), "Capped pipe volume == 6*pi");

    SmCurve* sweepProf = nullptr;
    Check(CreateCircleCurve({0, 0, 0}, {0, 0, 1}, 1.5, sweepProf, err), "Sweep profile");
    trackC(sweepProf);
    SolidOpResult swept;
    Check(CurveSweepOp({sweepProf}, pipePath, true, swept, err), "CurveSweepOp succeeded");
    trackB(swept.brep);
    MassPropertiesData swProps;
    Check(ComputeMassProperties(swept.brep, swProps, err) && Near(swProps.volume, kPi * 2.25 * 6.0, 0.5), "CurveSweep volume == pi*r^2*L");

    // 10. ShellSolidOp + OffsetBrepOp
    uint32_t boxTopFace = FindTopFaceId(boxA);
    SolidOpResult shelled;
    Check(ShellSolidOp(boxA, {boxTopFace}, 1.0, shelled, err), "ShellSolidOp succeeded");
    trackB(shelled.brep);
    MassPropertiesData shProps;
    // Outer 10x10x10 = 1000, inner cavity 8x8x9 = 576 => shell vol = 424
    Check(ComputeMassProperties(shelled.brep, shProps, err) && Near(shProps.volume, 424.0, 2.0), "ShellSolid volume == 424");

    SolidOpResult badShell;
    Check(!ShellSolidOp(boxA, {boxTopFace}, 0.0, badShell, err) && badShell.brep == nullptr, "Zero-thickness shell rejected");
    Check(!ShellSolidOp(boxA, {999999}, 1.0, badShell, err) && badShell.brep == nullptr, "Invalid faceId shell rejected");

    SolidOpResult offsetBrep;
    Check(OffsetBrepOp(boxA, 1.0, offsetBrep, err), "OffsetBrepOp succeeded");
    trackB(offsetBrep.brep);
    MassPropertiesData obProps;
    Check(ComputeMassProperties(offsetBrep.brep, obProps, err) && obProps.volume > 1000.0, "Positive OffsetBrep increases volume");

    // 11. CreatePlanarRegionOp (outer rectangle minus inner circular hole)
    SmCurve* outerRect = nullptr;
    SmCurve* innerHole = nullptr;
    Check(CreateRectangleCurve({0, 0, 0}, {0, 0, 1}, {1, 0, 0}, 10.0, 10.0, outerRect, err), "Outer rect");
    Check(CreateCircleCurve({0, 0, 0}, {0, 0, 1}, 2.0, innerHole, err), "Inner circle hole");
    trackC(outerRect); trackC(innerHole);
    SolidOpResult regionRes;
    Check(CreatePlanarRegionOp({0, 0, 0}, {0, 0, 1}, {outerRect}, {{innerHole}}, regionRes, err), "CreatePlanarRegionOp with hole succeeded");
    trackB(regionRes.brep);
    MassPropertiesData regProps;
    Check(ComputeMassProperties(regionRes.brep, regProps, err) && Near(regProps.surfaceArea, 100.0 - 4.0 * kPi, 0.5), "Region area == 100 - 4*pi");

    // 12. DraftExtrudeOp, DraftFacesOp, PushPullPlanarFaceOp, ExtendShellOp, CreateSlotOnFaceOp
    SolidOpResult draftExt;
    Check(DraftExtrudeOp({innerHole}, 5.0, 5.0, true, draftExt, err), "DraftExtrudeOp succeeded");
    trackB(draftExt.brep);
    MassPropertiesData deProps;
    Check(ComputeMassProperties(draftExt.brep, deProps, err) && deProps.faceCount > 0 && deProps.surfaceArea > 0.0, "DraftExtrude valid geometry");

    SolidOpResult pushed;
    Check(PushPullPlanarFaceOp(boxA, boxTopFace, 4.0, pushed, err), "PushPullPlanarFaceOp(+4) succeeded");
    trackB(pushed.brep);
    MassPropertiesData pushProps;
    Check(ComputeMassProperties(pushed.brep, pushProps, err) && Near(pushProps.volume, 1400.0, 1.0), "PushPull(+4) volume == 1400");

    // Find a side face of boxA for DraftFacesOp
    uint32_t sideFaceId = 0;
    {
        SmTArray<SmFace*> faces;
        boxA->GetFaces(faces);
        for (ULONG i = 0; i < faces.GetSize(); ++i) {
            uint32_t fid = GetTopologyId(faces[i]);
            FaceInfoData fi;
            if (GetFaceInfo(boxA, fid, fi, err) && std::abs(fi.normalAtCentroid[0]) > 0.9) {
                sideFaceId = fid;
                break;
            }
        }
    }
    if (sideFaceId != 0) {
        SolidOpResult draftedFace;
        Check(DraftFacesOp(boxA, {sideFaceId}, {0, 0, -5}, {0, 0, 1}, 0.1, draftedFace, err), "DraftFacesOp succeeded");
        if (draftedFace.brep) trackB(draftedFace.brep);
    }

    SolidOpResult extendedShell;
    Check(ExtendShellOp(regionRes.brep, 1.0, 0, extendedShell, err), "ExtendShellOp succeeded");
    if (extendedShell.brep) trackB(extendedShell.brep);

    SolidOpResult slotted;
    Check(CreateSlotOnFaceOp(boxA, boxTopFace, {-3, 0, 5}, {3, 0, 5}, 2.0, 2.0, 0.0, 0.0, slotted, err), "CreateSlotOnFaceOp succeeded");
    if (slotted.brep) {
        trackB(slotted.brep);
        MassPropertiesData slProps;
        Check(ComputeMassProperties(slotted.brep, slProps, err) && slProps.volume < 1000.0, "Slot removes volume from boxA");
    }

    // Cleanup
    for (KernelHandle h : brepHandles) Check(HandleTable::Instance().Dispose(h), "Dispose solid handle");
    for (KernelHandle h : curveHandles) Check(HandleTable::Instance().Dispose(h), "Dispose solid test curve");
    auto stats = HandleTable::Instance().GetStats();
    Check(stats.activeBrepCount == 0 && stats.activeCurveCount == 0, "Zero leaks after TestSolids");
}

// ============================================================================
// Suite 4: Spatial Queries, Classification, Canonical Info & SMB IO Round-Trip
// ============================================================================
void TestQueriesAndIO() {
    std::cout << "[unit_tests] Running TestQueriesAndIO..." << std::endl;
    MappedError err;

    SmBrep* box = nullptr;
    Check(CreateBoxBrep({0, 0, 0}, {10, 10, 10}, box, err), "Box for queries/IO");
    KernelHandle hBox = HandleTable::Instance().InsertBrep(box);

    SmCurve* lineA = nullptr;
    SmCurve* lineB = nullptr;
    SmCurve* circle = nullptr;
    Check(CreateLineCurve({-10, 0, 0}, {10, 0, 0}, lineA, err), "lineA");
    Check(CreateLineCurve({0, -10, 0}, {0, 10, 0}, lineB, err), "lineB");
    Check(CreateCircleCurve({0, 0, 0}, {0, 0, 1}, 5.0, circle, err), "circle");
    KernelHandle hLineA = HandleTable::Instance().InsertCurve(lineA);
    KernelHandle hLineB = HandleTable::Instance().InsertCurve(lineB);
    KernelHandle hCircle = HandleTable::Instance().InsertCurve(circle);

    // Bounding boxes
    BoundingBox3 bBox, cBox, combBox;
    Check(GetBoundingBox(box, bBox, err) && Near(bBox[0], -5.0) && Near(bBox[5], 5.0), "GetBoundingBox");
    Check(GetCurveBoundingBox(circle, cBox, err) && Near(cBox[0], -5.0, 0.05) && Near(cBox[4], 5.0, 0.05), "GetCurveBoundingBox");
    Vec3 combCenter, combSize;
    Check(GetCombinedBoundingBoxOp({box}, {lineA}, combBox, combCenter, combSize, err) && Near(combSize[0], 20.0, 0.05), "GetCombinedBoundingBoxOp");

    // Closest points
    ClosestPointData cpCurve, cpEdge, cpFace;
    Check(ClosestPointOnCurveOp(lineA, {2, 3, 0}, false, 0, 1, cpCurve, err) && Near(cpCurve.distance, 3.0, 1.0e-3) && Near(cpCurve.point[0], 2.0, 1.0e-3), "ClosestPointOnCurveOp");
    uint32_t edge0 = FindFirstEdgeId(box);
    uint32_t topFace = FindTopFaceId(box);
    Check(ClosestPointOnEdgeOp(box, edge0, {0, 0, 0}, cpEdge, err) && cpEdge.distance > 0.0, "ClosestPointOnEdgeOp");
    Check(ClosestPointOnFaceOp(box, topFace, {0, 0, 12}, cpFace, err) && Near(cpFace.distance, 7.0, 1.0e-2), "ClosestPointOnFaceOp");

    // Intersections
    std::vector<CurveIntersectionData> ccHits;
    Check(IntersectCurvesOp(lineA, lineB, 1.0e-4, ccHits, err) && ccHits.size() == 1 && Near(ccHits[0].point[0], 0.0, 1.0e-3), "IntersectCurvesOp at origin");

    std::vector<Vec3> cbHits;
    Check(IntersectCurveBrepOp(lineA, box, 1.0e-4, cbHits, err) && cbHits.size() == 2, "IntersectCurveBrepOp finds 2 entry/exit points");

    bool hasLineHit = false;
    LineIntersectionData lineHit;
    Check(IntersectLinesOp({0, 0, 0}, {1, 0, 0}, {3, -5, 0}, {0, 1, 0}, 1.0e-4, hasLineHit, lineHit, err) && hasLineHit && Near(lineHit.point[0], 3.0), "IntersectLinesOp");

    std::vector<LineCurveIntersectionData> lcHits;
    Check(IntersectLineCurveOp({-10, 0, 0}, {1, 0, 0}, circle, 1.0e-4, lcHits, err) && lcHits.size() == 2, "IntersectLineCurveOp finds 2 circle hits");

    bool hasPlaneHit = false;
    PlaneIntersectionData planeLine;
    Check(IntersectPlanesOp({0, 0, 0}, {0, 0, 1}, {0, 0, 0}, {0, 1, 0}, 1.0e-4, hasPlaneHit, planeLine, err) && hasPlaneHit && Near(std::abs(planeLine.direction[0]), 1.0), "IntersectPlanesOp along X-axis");

    // Classifications
    std::string cls;
    Check(ClassifyPointInSolidOp(box, {0, 0, 0}, cls, err) && cls == "inside", "Origin is inside box");
    Check(ClassifyPointInSolidOp(box, {20, 0, 0}, cls, err) && cls == "outside", "(20,0,0) is outside box");
    Check(ClassifyPointInSolidOp(box, {5, 0, 0}, cls, err) && cls == "on_boundary", "(5,0,0) is on_boundary");

    std::string pCls;
    Check(ClassifyBrepAgainstPlaneOp(box, {0, 0, -10}, {0, 0, 1}, 1.0e-4, pCls, err) && pCls == "front", "Box in front of Z=-10");
    Check(ClassifyBrepAgainstPlaneOp(box, {0, 0, 10}, {0, 0, 1}, 1.0e-4, pCls, err) && pCls == "back", "Box behind Z=10");
    Check(ClassifyBrepAgainstPlaneOp(box, {0, 0, 0}, {0, 0, 1}, 1.0e-4, pCls, err) && pCls == "spanning", "Box spanning Z=0");

    // Canonical info & derivatives
    CurveCanonicalInfoData cInfo, eInfo;
    Check(GetCurveCanonicalInfoOp(circle, false, 0, 1, cInfo, err) && cInfo.curveType == "circle" && Near(cInfo.radius, 5.0, 1.0e-2), "GetCurveCanonicalInfoOp(circle)");
    Check(GetEdgeCanonicalInfoOp(box, edge0, eInfo, err) && eInfo.curveType == "line" && Near(eInfo.length, 10.0, 1.0e-2), "GetEdgeCanonicalInfoOp(box edge)");

    CurveDerivativesData cDeriv, eDeriv;
    Check(EvaluateCurveDerivativesOp(circle, 0.0, true, false, 0, 1, cDeriv, err) && Near(cDeriv.curvature, 0.2, 1.0e-2), "Circle curvature == 1/5 == 0.2");
    Check(EvaluateEdgeDerivativesOp(box, edge0, 0.5, true, eDeriv, err) && Near(eDeriv.curvature, 0.0, 1.0e-3), "Box line edge curvature == 0");

    // CSMB v1 Serialization & Deserialization Round-Trip + Corrupt Data Error Mapping
    std::set<uint32_t> origFaces = CollectFaceIds(box);
    std::set<uint32_t> origEdges = CollectEdgeIds(box);
    std::vector<uint8_t> bytes;
    Check(SerializeBrepToSmb(box, bytes, err) && bytes.size() > 16, "SerializeBrepToSmb succeeded");
    Check(bytes[0] == 'C' && bytes[1] == 'S' && bytes[2] == 'M' && bytes[3] == 'B', "CSMB magic header");

    SmBrep* restored = nullptr;
    Check(DeserializeBrepFromSmb(bytes.data(), bytes.size(), restored, err) && restored != nullptr, "DeserializeBrepFromSmb succeeded");
    KernelHandle hRestored = HandleTable::Instance().InsertBrep(restored);
    Check(CollectFaceIds(restored) == origFaces, "CSMB round-trip preserves exact faceIds");
    Check(CollectEdgeIds(restored) == origEdges, "CSMB round-trip preserves exact edgeIds");
    MassPropertiesData restProps;
    Check(ComputeMassProperties(restored, restProps, err) && Near(restProps.volume, 1000.0, 1.0e-2), "CSMB round-trip preserves volume");

    // Corrupt buffer error mapping
    std::vector<uint8_t> corrupt = {'B', 'A', 'D', '!', 0, 1, 2, 3};
    SmBrep* badBrep = nullptr;
    Check(!DeserializeBrepFromSmb(corrupt.data(), corrupt.size(), badBrep, err) && badBrep == nullptr, "Corrupt SMB rejected cleanly");

    // Cleanup
    for (KernelHandle h : {hBox, hRestored, hLineA, hLineB, hCircle}) {
        Check(HandleTable::Instance().Dispose(h), "Dispose query/IO handle");
    }
    auto stats = HandleTable::Instance().GetStats();
    Check(stats.activeBrepCount == 0 && stats.activeCurveCount == 0, "Zero leaks after TestQueriesAndIO");
}


// ============================================================================
// 5. Tessellation Strategy (adaptive scale, indexed sharing, sharp normals, watertight edges, overrides)
// ============================================================================
void TestTessellationStrategy() {
    std::cout << "[unit_tests] Running TestTessellationStrategy..." << std::endl;
    MappedError err;

    // 1. Scale-adaptive chord tolerance: R=1 vs R=100 sphere should produce comparable triangle counts
    SmBrep* smallSphere = nullptr;
    SmBrep* largeSphere = nullptr;
    Check(CreateSphereBrep({0, 0, 0}, 1.0, smallSphere, err), "Create small sphere R=1");
    Check(CreateSphereBrep({0, 0, 0}, 100.0, largeSphere, err), "Create large sphere R=100");
    KernelHandle hSmall = HandleTable::Instance().InsertBrep(smallSphere);
    KernelHandle hLarge = HandleTable::Instance().InsertBrep(largeSphere);

    auto countTris = [](const TessellationResult& m) -> size_t {
        size_t t = 0;
        for (const auto& f : m.faces) t += f.indices.size() / 3;
        return t;
    };
    auto countVerts = [](const TessellationResult& m) -> size_t {
        size_t v = 0;
        for (const auto& f : m.faces) v += f.positions.size() / 3;
        return v;
    };
    auto countIndices = [](const TessellationResult& m) -> size_t {
        size_t idx = 0;
        for (const auto& f : m.faces) idx += f.indices.size();
        return idx;
    };

    TessellationConfig stdCfg;
    stdCfg.quality = "standard";
    TessellationResult mSmall, mLarge;
    Check(TessellateBrep(smallSphere, stdCfg, mSmall, err), "Tessellate small sphere");
    Check(TessellateBrep(largeSphere, stdCfg, mLarge, err), "Tessellate large sphere");
    size_t trisSmall = countTris(mSmall);
    size_t trisLarge = countTris(mLarge);
    Check(trisSmall > 20 && trisLarge > 20, "Spheres produce curved triangles");
    double ratio = static_cast<double>(trisLarge) / static_cast<double>(trisSmall);
    Check(ratio > 0.5 && ratio < 2.0, "Scale-adaptive chord tolerance keeps triangle density stable across 100x scale");
    Check(countVerts(mSmall) < countIndices(mSmall), "Indexed vertex sharing reduces vertex duplication");
    Check(ComputeSignedVolume(mSmall) > 0.0 && ComputeSignedVolume(mLarge) > 0.0, "Spheres have positive signed volume");

    // 2. Quality preset monotonicity (preview <= standard <= fine) on a torus
    SmBrep* torus = nullptr;
    Check(CreateTorusBrep({0, 0, 0}, {0, 0, 1}, 10.0, 3.0, torus, err), "Create torus");
    KernelHandle hTorus = HandleTable::Instance().InsertBrep(torus);

    TessellationConfig prevCfg; prevCfg.quality = "preview";
    TessellationConfig fineCfg; fineCfg.quality = "fine";
    TessellationResult mPrev, mStd, mFine;
    Check(TessellateBrep(torus, prevCfg, mPrev, err), "Torus preview tessellation");
    Check(TessellateBrep(torus, stdCfg, mStd, err), "Torus standard tessellation");
    Check(TessellateBrep(torus, fineCfg, mFine, err), "Torus fine tessellation");
    Check(countTris(mPrev) <= countTris(mStd) && countTris(mStd) <= countTris(mFine), "Torus quality preset monotonicity");
    Check(countTris(mFine) > countTris(mPrev), "Torus fine preset refines beyond preview");

    // 3. Sharp-edge per-face normals on box + watertight edge vertices
    SmBrep* box = nullptr;
    Check(CreateBoxBrep({0, 0, 0}, {10, 20, 30}, box, err), "Create box for sharp normal check");
    KernelHandle hBox = HandleTable::Instance().InsertBrep(box);
    TessellationResult mBox;
    Check(TessellateBrep(box, stdCfg, mBox, err), "Tessellate box");
    bool allNormalsUnitAndPure = true;
    for (const auto& f : mBox.faces) {
        size_t nv = f.normals.size() / 3;
        if (nv < 4) { allNormalsUnitAndPure = false; break; }
        double nx0 = f.normals[0], ny0 = f.normals[1], nz0 = f.normals[2];
        double maxC = std::max({std::abs(nx0), std::abs(ny0), std::abs(nz0)});
        if (maxC < 0.999) { allNormalsUnitAndPure = false; break; }
        for (size_t v = 0; v < nv; ++v) {
            double nx = f.normals[3 * v], ny = f.normals[3 * v + 1], nz = f.normals[3 * v + 2];
            double len = std::sqrt(nx * nx + ny * ny + nz * nz);
            double dot = nx * nx0 + ny * ny0 + nz * nz0;
            if (std::abs(len - 1.0) > 1.0e-2 || dot < 0.999) {
                allNormalsUnitAndPure = false;
                break;
            }
        }
    }
    Check(allNormalsUnitAndPure, "Box faces have exact axis-aligned unit normals with zero sharp-edge bleeding");

    // 4. Watertight edge-to-face vertex alignment on cylinder
    SmBrep* cyl = nullptr;
    Check(CreateCylinderBrep({0, 0, 0}, {0, 0, 1}, 5.0, 12.0, cyl, err), "Create cylinder for watertight edge check");
    KernelHandle hCyl = HandleTable::Instance().InsertBrep(cyl);
    TessellationResult mCyl;
    Check(TessellateBrep(cyl, stdCfg, mCyl, err), "Tessellate cylinder");
    size_t unmatchedCylEdgePts = 0;
    for (const auto& e : mCyl.edges) {
        for (size_t i = 0; i + 2 < e.positions.size(); i += 3) {
            double ex = e.positions[i], ey = e.positions[i + 1], ez = e.positions[i + 2];
            bool matched = false;
            for (const auto& f : mCyl.faces) {
                for (size_t j = 0; j + 2 < f.positions.size(); j += 3) {
                    double dx = f.positions[j] - ex;
                    double dy = f.positions[j + 1] - ey;
                    double dz = f.positions[j + 2] - ez;
                    if (dx * dx + dy * dy + dz * dz < 1.0e-8) {
                        matched = true;
                        break;
                    }
                }
                if (matched) break;
            }
            if (!matched) unmatchedCylEdgePts++;
        }
    }
    Check(unmatchedCylEdgePts == 0, "Cylinder SmPolyBrep edge polylines match face mesh vertices exactly");

    // 5. Explicit overrides (maxEdgeLength, maxAspectRatio) & invalid input rejection
    TessellationConfig overCfg;
    overCfg.quality = "preview";
    overCfg.hasMaxEdgeLength = true;
    overCfg.maxEdgeLength = 2.0;
    overCfg.hasMaxAspectRatio = true;
    overCfg.maxAspectRatio = 4.0;
    TessellationResult mCylPrev, mCylOver;
    Check(TessellateBrep(cyl, prevCfg, mCylPrev, err), "Cylinder preview tessellation");
    Check(TessellateBrep(cyl, overCfg, mCylOver, err), "Cylinder override tessellation");
    Check(countTris(mCylOver) > countTris(mCylPrev), "maxEdgeLength/maxAspectRatio overrides refine mesh");

    TessellationConfig badChord; badChord.hasChordHeightTolerance = true; badChord.chordHeightTolerance = -0.1;
    TessellationConfig badAngle; badAngle.hasNormalAngleDegrees = true; badAngle.normalAngleDegrees = 0.0;
    TessellationConfig badAspect; badAspect.hasMaxAspectRatio = true; badAspect.maxAspectRatio = -1.0;
    TessellationResult mDummy;
    Check(!TessellateBrep(box, badChord, mDummy, err), "Negative chordHeightTolerance rejected");
    Check(!TessellateBrep(box, badAngle, mDummy, err), "Zero normalAngleDegrees rejected");
    Check(!TessellateBrep(box, badAspect, mDummy, err), "Negative maxAspectRatio rejected");

    // 6. Empty B-Rep (e.g. boolean subtract consuming entire target or tiny sliver boolean)
    //    must tessellate cleanly to empty faces instead of returning SmApiStatus=1001.
    SmBrep* smallCyl = nullptr;
    SmBrep* engulfBox = nullptr;
    Check(CreateCylinderBrep({0, 0, 0}, {0, 0, 1}, 1.5, 1.2, smallCyl, err), "Create cylinder for empty boolean tessellation test");
    Check(CreateBoxBrep({0, 0, 0.5}, {6, 6, 4.0}, engulfBox, err), "Create engulfing box for empty boolean tessellation test");
    SolidOpResult emptySub;
    Check(BooleanOp(BooleanOpKind::Subtract, smallCyl, {engulfBox}, emptySub, err), "Engulfing boolean subtract succeeds");
    TessellationResult mEmptyPrev, mEmptyStd;
    Check(TessellateBrep(emptySub.brep, prevCfg, mEmptyPrev, err), "Empty boolean result preview tessellation succeeds (no SmApiStatus=1001)");
    Check(TessellateBrep(emptySub.brep, stdCfg, mEmptyStd, err), "Empty boolean result standard tessellation succeeds");
    Check(mEmptyPrev.faces.empty() && mEmptyStd.faces.empty(), "Empty boolean result yields empty faces array");
    if (emptySub.brep != nullptr) {
        auto h = HandleTable::Instance().InsertBrep(emptySub.brep);
        Check(HandleTable::Instance().Dispose(h), "Dispose empty boolean result");
    }
    if (smallCyl != nullptr) {
        auto h = HandleTable::Instance().InsertBrep(smallCyl);
        Check(HandleTable::Instance().Dispose(h), "Dispose cylinder for empty boolean test");
    }
    if (engulfBox != nullptr) {
        auto h = HandleTable::Instance().InsertBrep(engulfBox);
        Check(HandleTable::Instance().Dispose(h), "Dispose box for empty boolean test");
    }

    // 7. Regression for heap-use-after-free on SmPolyEdge::GetOriginalEdgeuse():
    //    circle -> planar region -> extrude -> tessellate (all presets) -> SMB roundtrip -> tessellate.
    SmCurve* regCircle = nullptr;
    Check(CreateCircleCurve({0, 0, 0}, {0, 0, 1}, 1.5, regCircle, err), "Create circle for extrude+tessellate regression");
    SolidOpResult circleRegion;
    Check(CreatePlanarRegionOp({0, 0, 0}, {0, 0, 1}, {regCircle}, {}, circleRegion, err), "Create planar region from circle");
    SolidOpResult extrudedCircle;
    Check(ExtrudeOp(nullptr, circleRegion.brep, {0, 0, 1}, 2.5, 0.0, 0.0, true, extrudedCircle, err), "Extrude circular region to cylinder");
    TessellationResult mExtPrev, mExtStd, mExtFine;
    Check(TessellateBrep(extrudedCircle.brep, prevCfg, mExtPrev, err), "Extruded circle preview tessellation");
    Check(TessellateBrep(extrudedCircle.brep, stdCfg, mExtStd, err), "Extruded circle standard tessellation");
    Check(TessellateBrep(extrudedCircle.brep, fineCfg, mExtFine, err), "Extruded circle fine tessellation");
    Check(mExtStd.faces.size() == 3 && !mExtStd.edges.empty(), "Extruded circle has 3 faces and boundary edges");
    std::vector<uint8_t> smbBytes;
    Check(SerializeBrepToSmb(extrudedCircle.brep, smbBytes, err), "Serialize extruded circle to SMB");
    SmBrep* restoredExt = nullptr;
    Check(DeserializeBrepFromSmb(smbBytes.data(), smbBytes.size(), restoredExt, err), "Deserialize extruded circle from SMB");
    TessellationResult mRestoredStd;
    Check(TessellateBrep(restoredExt, stdCfg, mRestoredStd, err), "Tessellate deserialized extruded circle");
    Check(mRestoredStd.faces.size() == 3 && countTris(mRestoredStd) > 0, "Deserialized extruded circle produces valid mesh");
    if (restoredExt != nullptr) {
        auto h = HandleTable::Instance().InsertBrep(restoredExt);
        Check(HandleTable::Instance().Dispose(h), "Dispose restored extruded circle");
    }
    if (extrudedCircle.brep != nullptr) {
        auto h = HandleTable::Instance().InsertBrep(extrudedCircle.brep);
        Check(HandleTable::Instance().Dispose(h), "Dispose extruded circle");
    }
    if (circleRegion.brep != nullptr) {
        auto h = HandleTable::Instance().InsertBrep(circleRegion.brep);
        Check(HandleTable::Instance().Dispose(h), "Dispose circle region");
    }
    if (regCircle != nullptr) {
        auto h = HandleTable::Instance().InsertCurve(regCircle);
        Check(HandleTable::Instance().Dispose(h), "Dispose circle curve");
    }

    for (KernelHandle h : {hSmall, hLarge, hTorus, hBox, hCyl}) {
        Check(HandleTable::Instance().Dispose(h), "Dispose tessellation test handle");
    }
    auto stats = HandleTable::Instance().GetStats();
    Check(stats.activeBrepCount == 0 && stats.activeCurveCount == 0, "Zero leaks after TestTessellationStrategy");
}


void TestCrashDiagnostics() {
    std::cout << "[unit_tests] Running TestCrashDiagnostics..." << std::endl;

    InitCrashDiagnostics("/tmp/crane3d-unit-test-crash.log");
    Check(std::string(GetCrashLogPath()) == "/tmp/crane3d-unit-test-crash.log",
          "InitCrashDiagnostics sets custom crash log path");

    ResetNativeCallHistory();
    NativeCallRecord emptyBuf[kNativeCallRingCapacity];
    Check(GetRecentNativeCalls(emptyBuf, kNativeCallRingCapacity) == 0,
          "ResetNativeCallHistory clears flight recorder");

    // Push 80 calls to verify 64-slot ring wrap-around (oldest should be seq 17, newest seq 80).
    for (int i = 1; i <= 80; ++i) {
        NativeCallScope scope((i % 2 == 0) ? "tessellate" : "createBox", i);
        if (i == 80) {
            scope.MarkError();
        }
    }

    NativeCallRecord buf[kNativeCallRingCapacity];
    size_t count = GetRecentNativeCalls(buf, kNativeCallRingCapacity);
    Check(count == kNativeCallRingCapacity, "Ring buffer returns exactly 64 records after wrap-around");
    Check(buf[0].seq == 17, "Oldest retained seq after 80 calls is 17");
    Check(buf[count - 1].seq == 80, "Newest retained seq after 80 calls is 80");
    Check(std::string(buf[count - 1].opName) == "tessellate", "Newest opName matches tessellate");
    Check(buf[count - 1].primaryHandleId == 80, "Newest primaryHandleId matches 80");
    Check(buf[count - 1].statusCode == -1, "MarkError sets statusCode to -1");
    Check(buf[count - 2].statusCode == 1, "Default NativeCallScope sets statusCode to 1");

    ProcessMemoryStats mem = GetProcessMemoryStats();
    Check(mem.rssBytes > 0, "GetProcessMemoryStats reports positive rssBytes");
}

}  // namespace

int main() {
    SmApiCreateContext();
    TestPrimitivesAndLifecycle();
    TestCurves();
    TestSolids();
    TestQueriesAndIO();
    TestTessellationStrategy();
    TestCrashDiagnostics();
    if (gFailures > 0) {
        std::cerr << "[unit_tests] FAILED with " << gFailures << " error(s) out of " << gChecks << " check(s)." << std::endl;
        return 1;
    }
    std::cout << "[unit_tests] All " << gChecks << " C++ unit test checks passed." << std::endl;
    return 0;
}
