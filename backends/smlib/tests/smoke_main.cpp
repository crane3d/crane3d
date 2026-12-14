#include <SmApiBrep.h>
#include <SmApiGeneral.h>
#include <SmApiPrimitives.h>
#include <SmApiQueries.h>
#include <SmApiTessellationParams.h>
#include <SmBrep.h>
#include <SmPoly.h>
#include <SmVector3d.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <memory>

namespace {

constexpr double kLength = 10.0;
constexpr double kWidth = 20.0;
constexpr double kHeight = 30.0;
constexpr double kExpectedVolume = kLength * kWidth * kHeight;
constexpr double kExpectedArea =
    2.0 * (kLength * kWidth + kWidth * kHeight + kHeight * kLength);
constexpr double kRelTol = 1.0e-5;
constexpr double kBBoxTol = 1.0e-4;

int Fail(const char* message) {
    std::cerr << "[smlib_smoke] FAIL: " << message << std::endl;
    return 1;
}

}  // namespace

int main() {
    SmApiCreateContext();
    if (SmApiGetOrCreateContext() == nullptr) {
        return Fail("SmApiGetOrCreateContext returned nullptr");
    }

    SmBrep* rawBox = nullptr;
    SmApiStatus status = SmApiCreateBox(
        SmVector3d(0.0, 0.0, 0.0),
        kLength,
        kWidth,
        kHeight,
        rawBox
    );
    std::unique_ptr<SmBrep> box(rawBox);
    if (status != SM_SUCCESS || box == nullptr) {
        return Fail("SmApiCreateBox failed");
    }

    SmBoolean isManifold = FALSE;
    status = SmApiBrepIsManifoldSolid(box.get(), isManifold);
    if (status != SM_SUCCESS || isManifold != TRUE) {
        return Fail("Box is not a manifold solid");
    }

    SmTArray<SmFace*> faces;
    status = SmApiGetFaces(box.get(), faces);
    if (status != SM_SUCCESS || faces.GetSize() != 6) {
        return Fail("Expected 6 BRep faces");
    }

    double volume = 0.0;
    status = SmApiBrepComputeVolume(box.get(), 1.0e-6, volume);
    if (status != SM_SUCCESS || !std::isfinite(volume) ||
        std::abs(volume - kExpectedVolume) > kExpectedVolume * kRelTol) {
        return Fail("Unexpected box volume");
    }

    double area = 0.0;
    status = SmApiBrepComputeArea(box.get(), 1.0e-6, area);
    if (status != SM_SUCCESS || !std::isfinite(area) ||
        std::abs(area - kExpectedArea) > kExpectedArea * kRelTol) {
        return Fail("Unexpected box surface area");
    }

    SmPoint3d bboxMin;
    SmPoint3d bboxMax;
    status = SmApiBrepBoundingBox(box.get(), FALSE, bboxMin, bboxMax);
    if (status != SM_SUCCESS) {
        return Fail("SmApiBrepBoundingBox failed");
    }
    if (std::abs(bboxMin[0] - 0.0) > kBBoxTol ||
        std::abs(bboxMin[1] - 0.0) > kBBoxTol ||
        std::abs(bboxMin[2] - 0.0) > kBBoxTol ||
        std::abs(bboxMax[0] - kLength) > kBBoxTol ||
        std::abs(bboxMax[1] - kWidth) > kBBoxTol ||
        std::abs(bboxMax[2] - kHeight) > kBBoxTol) {
        return Fail("Unexpected box bounding box");
    }

    SmPolyBrep* rawPolyBrep = nullptr;
    SmTessellationParams tessParams;
    status = SmApiTessellate(box.get(), rawPolyBrep, tessParams);
    std::unique_ptr<SmPolyBrep> polyBrep(rawPolyBrep);
    if (status != SM_SUCCESS || polyBrep == nullptr) {
        return Fail("SmApiTessellate failed");
    }

    SmTArray<SmPolyFace*> polyFaces;
    polyBrep->GetPolyFaces(polyFaces);
    ULONG triangleCount = 0;
    for (ULONG i = 0; i < polyFaces.GetSize(); ++i) {
        SmPolyFace* polyFace = polyFaces[i];
        if (polyFace == nullptr) {
            continue;
        }
        SmTArray<SmPolyVertex*> verts;
        polyFace->GetPolyVertices(verts);
        if (verts.GetSize() >= 3) {
            triangleCount += verts.GetSize() - 2;
        }
    }
    if (triangleCount < 12) {
        return Fail("Expected at least 12 triangles from box tessellation");
    }

    // Explicitly release tessellation and BRep before exit.
    polyBrep.reset();
    box.reset();

    std::printf(
        "faces=%lu, volume=%.6f, area=%.6f, triangles=%lu\n",
        static_cast<unsigned long>(faces.GetSize()),
        volume,
        area,
        static_cast<unsigned long>(triangleCount)
    );
    return 0;
}
