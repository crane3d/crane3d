#include "handle_table.h"
#include "ops_primitives.h"
#include "ops_queries.h"
#include "tessellator.h"
#include "topology_id.h"

#include <SmApiGeneral.h>
#include <SmBrep.h>
#include <SmFace.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <set>
#include <vector>

namespace {

using namespace crane::smlib;

int gFailures = 0;

void Check(bool cond, const char* msg) {
    if (!cond) {
        std::cerr << "[unit_tests] FAIL: " << msg << std::endl;
        ++gFailures;
    }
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

void TestHandleTableAndBox() {
    SmBrep* raw = nullptr;
    MappedError err;
    Check(CreateBoxBrep({0, 0, 0}, {10, 20, 30}, raw, err), "CreateBoxBrep succeeded");
    KernelHandle h = HandleTable::Instance().InsertBrep(raw);
    Check(HandleTable::Instance().GetBrep(h) == raw, "GetBrep returns valid pointer");
    Check(HandleTable::Instance().GetStats().activeBrepCount == 1, "activeBrepCount == 1");

    MassPropertiesData props;
    Check(ComputeMassProperties(raw, props, err), "ComputeMassProperties succeeded");
    Check(std::abs(props.volume - 6000.0) < 1.0e-3, "Box volume == 6000");
    Check(std::abs(props.surfaceArea - 2200.0) < 1.0e-3, "Box area == 2200");
    Check(props.faceCount == 6 && props.edgeCount == 12 && props.vertexCount == 8, "Box topology counts");
    Check(props.isClosed && props.isManifold, "Box is closed manifold");

    TessellationConfig cfg;
    cfg.quality = "standard";
    TessellationResult mesh;
    Check(TessellateBrep(raw, cfg, mesh, err), "TessellateBrep succeeded");
    Check(mesh.faces.size() == 6, "Tessellation has 6 faces");
    Check(mesh.edges.size() == 12, "Tessellation has 12 edges");
    Check(mesh.vertices.size() == 8, "Tessellation has 8 vertices");

    double signedVol = ComputeSignedVolume(mesh);
    Check(signedVol > 0.0 && std::abs(signedVol - 6000.0) < 60.0, "Mesh signed volume matches 6000");

    // Check FaceInfo & EdgeInfo
    FaceInfoData fInfo;
    Check(GetFaceInfo(raw, mesh.faces[0].faceId, fInfo, err), "GetFaceInfo succeeded");
    Check(fInfo.isPlanar && fInfo.surfaceType == "plane", "Box face is planar");
    Check(fInfo.adjacentEdgeIds.size() == 4, "Box face has 4 adjacent edges");

    EdgeInfoData eInfo;
    Check(GetEdgeInfo(raw, mesh.edges[0].edgeId, eInfo, err), "GetEdgeInfo succeeded");
    Check(eInfo.curveType == "line" && eInfo.adjacentFaceIds.size() == 2, "Box edge is line with 2 faces");

    // T2.1: CloneBrep preserves all 6 faceIds 1:1
    std::set<uint32_t> origFaceIds = CollectFaceIds(raw);
    Check(origFaceIds.size() == 6 && origFaceIds.count(0) == 0, "Original box has 6 non-zero faceIds");

    SmBrep* cloned = nullptr;
    Check(CloneBrep(raw, cloned, err), "CloneBrep succeeded");
    KernelHandle hCloned = HandleTable::Instance().InsertBrep(cloned);
    std::set<uint32_t> clonedFaceIds = CollectFaceIds(cloned);
    Check(clonedFaceIds == origFaceIds, "CloneBrep preserves all 6 faceIds identically");

    // T2.1: TransformBrep preserves all 6 faceIds 1:1 and keeps original unchanged (CoW)
    std::array<double, 16> mat = {
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        100, 0, 0, 1,
    };
    SmBrep* moved = nullptr;
    Check(TransformBrep(raw, mat, moved, err), "TransformBrep succeeded");
    KernelHandle hMoved = HandleTable::Instance().InsertBrep(moved);
    std::set<uint32_t> movedFaceIds = CollectFaceIds(moved);
    Check(movedFaceIds == origFaceIds, "TransformBrep preserves all 6 faceIds identically");

    MassPropertiesData origProps, movedProps;
    Check(ComputeMassProperties(raw, origProps, err), "Original props still valid");
    Check(ComputeMassProperties(moved, movedProps, err), "Moved props valid");
    Check(std::abs(origProps.centroid[0] - 0.0) < 1.0e-4, "Original centroid unchanged (CoW)");
    Check(std::abs(movedProps.centroid[0] - 100.0) < 1.0e-4, "Moved centroid translated by +100");

    // T2.1: Tracking session + fingerprint fallback test
    auto session = BeginTopologyTracking(cloned);
    // Strip attribute from one face to verify Layer 3 geometric fingerprint fallback restores its exact ID
    SmTArray<SmFace*> clonedFaces;
    cloned->GetFaces(clonedFaces);
    uint32_t strippedId = GetTopologyId(clonedFaces[0]);
    SmAttribute* attr = clonedFaces[0]->FindAttribute(kCraneTopologyIdAttrId);
    if (attr != nullptr) {
        clonedFaces[0]->RemoveAttribute(attr);
    }
    Check(GetTopologyId(clonedFaces[0]) == 0, "Attribute stripped before fingerprint fallback test");
    TopologyChangeRecord record;
    FinalizeTopologyTracking(std::move(session), cloned, record);
    Check(GetTopologyId(clonedFaces[0]) == strippedId, "Geometric fingerprint fallback restored stripped faceId");
    Check(record.createdFaces.empty() && record.deletedFaces.empty(), "No spurious created/deleted faces after restore");

    // Generational safety check
    Check(HandleTable::Instance().Dispose(h), "Dispose(h) returns true");
    Check(!HandleTable::Instance().Dispose(h), "Second Dispose(h) returns false");
    Check(HandleTable::Instance().GetBrep(h) == nullptr, "Stale handle returns nullptr");
    Check(HandleTable::Instance().Dispose(hCloned), "Dispose(hCloned) returns true");
    Check(HandleTable::Instance().Dispose(hMoved), "Dispose(hMoved) returns true");
    Check(HandleTable::Instance().GetStats().activeBrepCount == 0, "activeBrepCount == 0");
}

}  // namespace

int main() {
    SmApiCreateContext();
    TestHandleTableAndBox();
    if (gFailures > 0) {
        std::cerr << "[unit_tests] FAILED with " << gFailures << " error(s)." << std::endl;
        return 1;
    }
    std::cout << "[unit_tests] All C++ unit tests passed." << std::endl;
    return 0;
}
