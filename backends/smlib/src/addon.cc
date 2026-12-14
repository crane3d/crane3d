#include "common.h"
#include "error_mapper.h"
#include "handle_table.h"
#include "ops_curves.h"
#include "ops_primitives.h"
#include "ops_queries.h"
#include "ops_solids.h"
#include "ops_io.h"
#include "tessellator.h"

#include <SmApiGeneral.h>
#include <SmConfig.h>

#include <array>
#include <exception>
#include <string>

namespace {

using namespace crane::smlib;

Napi::Value InitContext(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        SmApiCreateContext();
        if (SmApiGetOrCreateContext() == nullptr) {
            return MakeErrorResult(env, "INTERNAL_ERROR", "initContext", "Failed to initialize SmContext");
        }
        Napi::Object val = Napi::Object::New(env);
        val.Set("version", Napi::String::New(env, SM_VERSION_STRING));
        return MakeOkResult(env, val);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "initContext", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "initContext", "Unknown native exception");
    }
}

Napi::Value DisposeHandle(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1) {
        return MakeErrorResult(env, "INVALID_INPUT", "disposeHandle", "Missing handle argument");
    }
    KernelHandle handle;
    if (!NapiToHandle(info[0], handle)) {
        return MakeErrorResult(env, "INVALID_HANDLE", "disposeHandle", "Malformed handle object");
    }
    bool disposed = HandleTable::Instance().Dispose(handle);
    return MakeOkResult(env, Napi::Boolean::New(env, disposed));
}

Napi::Value DisposeAll(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    HandleTable::Instance().DisposeAll();
    return MakeOkResult(env, env.Undefined());
}

Napi::Value GetHandleStats(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    HandleStats stats = HandleTable::Instance().GetStats();
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("activeBrepCount", Napi::Number::New(env, static_cast<double>(stats.activeBrepCount)));
    obj.Set("activeCurveCount", Napi::Number::New(env, static_cast<double>(stats.activeCurveCount)));
    obj.Set("activeSurfaceCount", Napi::Number::New(env, static_cast<double>(stats.activeSurfaceCount)));
    obj.Set("totalAllocated", Napi::Number::New(env, static_cast<double>(stats.totalAllocated)));
    obj.Set("totalDisposed", Napi::Number::New(env, static_cast<double>(stats.totalDisposed)));
    return MakeOkResult(env, obj);
}

Napi::Value CreateBox(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createBox", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 center;
        Vec3 size;
        if (!NapiToVec3(params.Get("center"), center) || !NapiToVec3(params.Get("size"), size)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createBox", "Expected center: Vec3 and size: Vec3");
        }
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateBoxBrep(center, size, brep, err)) {
            return MakeErrorResult(env, err.code, "createBox", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(brep);
        return MakeOkResult(env, HandleToNapi(env, h, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createBox", ex.what());
    }
}

Napi::Value CreateSphere(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSphere", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 center;
        if (!NapiToVec3(params.Get("center"), center) || !params.Get("radius").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSphere", "Expected center: Vec3 and radius: number");
        }
        double radius = params.Get("radius").As<Napi::Number>().DoubleValue();
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateSphereBrep(center, radius, brep, err)) {
            return MakeErrorResult(env, err.code, "createSphere", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(brep);
        return MakeOkResult(env, HandleToNapi(env, h, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSphere", ex.what());
    }
}

Napi::Value CreateCylinder(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCylinder", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 origin;
        Vec3 axis;
        if (!NapiToVec3(params.Get("origin"), origin) ||
            !NapiToVec3(params.Get("axis"), axis) ||
            !params.Get("radius").IsNumber() ||
            !params.Get("height").IsNumber()) {
            return MakeErrorResult(
                env, "INVALID_INPUT", "createCylinder",
                "Expected origin: Vec3, axis: Vec3, radius: number, height: number"
            );
        }
        double radius = params.Get("radius").As<Napi::Number>().DoubleValue();
        double height = params.Get("height").As<Napi::Number>().DoubleValue();
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateCylinderBrep(origin, axis, radius, height, brep, err)) {
            return MakeErrorResult(env, err.code, "createCylinder", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(brep);
        return MakeOkResult(env, HandleToNapi(env, h, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCylinder", ex.what());
    }
}

Napi::Value CreateCone(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCone", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 origin;
        Vec3 axis;
        if (!NapiToVec3(params.Get("origin"), origin) ||
            !NapiToVec3(params.Get("axis"), axis) ||
            !params.Get("bottomRadius").IsNumber() ||
            !params.Get("topRadius").IsNumber() ||
            !params.Get("height").IsNumber()) {
            return MakeErrorResult(
                env, "INVALID_INPUT", "createCone",
                "Expected origin, axis, bottomRadius, topRadius, height"
            );
        }
        double bottomRadius = params.Get("bottomRadius").As<Napi::Number>().DoubleValue();
        double topRadius = params.Get("topRadius").As<Napi::Number>().DoubleValue();
        double height = params.Get("height").As<Napi::Number>().DoubleValue();
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateConeBrep(origin, axis, bottomRadius, topRadius, height, brep, err)) {
            return MakeErrorResult(env, err.code, "createCone", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(brep);
        return MakeOkResult(env, HandleToNapi(env, h, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCone", ex.what());
    }
}

Napi::Value CreateTorus(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createTorus", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 center;
        Vec3 axis;
        if (!NapiToVec3(params.Get("center"), center) ||
            !NapiToVec3(params.Get("axis"), axis) ||
            !params.Get("majorRadius").IsNumber() ||
            !params.Get("minorRadius").IsNumber()) {
            return MakeErrorResult(
                env, "INVALID_INPUT", "createTorus",
                "Expected center, axis, majorRadius, minorRadius"
            );
        }
        double majorRadius = params.Get("majorRadius").As<Napi::Number>().DoubleValue();
        double minorRadius = params.Get("minorRadius").As<Napi::Number>().DoubleValue();
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateTorusBrep(center, axis, majorRadius, minorRadius, brep, err)) {
            return MakeErrorResult(env, err.code, "createTorus", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(brep);
        return MakeOkResult(env, HandleToNapi(env, h, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createTorus", ex.what());
    }
}

Napi::Value Tessellate(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1) {
            return MakeErrorResult(env, "INVALID_INPUT", "tessellate", "Missing handle argument");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "tessellate", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "tessellate", "Handle is stale or disposed");
        }

        TessellationConfig cfg;
        if (info.Length() >= 2 && info[1].IsObject()) {
            Napi::Object opts = info[1].As<Napi::Object>();
            if (opts.Has("quality") && opts.Get("quality").IsString()) {
                cfg.quality = opts.Get("quality").As<Napi::String>().Utf8Value();
            }
            if (opts.Has("chordHeightTolerance") && opts.Get("chordHeightTolerance").IsNumber()) {
                cfg.hasChordHeightTolerance = true;
                cfg.chordHeightTolerance = opts.Get("chordHeightTolerance").As<Napi::Number>().DoubleValue();
            }
            if (opts.Has("normalAngleDegrees") && opts.Get("normalAngleDegrees").IsNumber()) {
                cfg.hasNormalAngleDegrees = true;
                cfg.normalAngleDegrees = opts.Get("normalAngleDegrees").As<Napi::Number>().DoubleValue();
            }
        }

        TessellationResult result;
        MappedError err;
        if (!TessellateBrep(brep, cfg, result, err)) {
            return MakeErrorResult(env, err.code, "tessellate", err.message, err.smStatus);
        }
        return MakeOkResult(env, TessellationResultToNapi(env, result));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "TESSELLATION_FAILED", "tessellate", ex.what());
    }
}

Napi::Value ComputeMassPropertiesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1) {
            return MakeErrorResult(env, "INVALID_INPUT", "computeMassProperties", "Missing handle argument");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "computeMassProperties", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "computeMassProperties", "Handle is stale or disposed");
        }

        MassPropertiesData props;
        MappedError err;
        if (!ComputeMassProperties(brep, props, err)) {
            return MakeErrorResult(env, err.code, "computeMassProperties", err.message, err.smStatus);
        }

        Napi::Object obj = Napi::Object::New(env);
        obj.Set("volume", Napi::Number::New(env, props.volume));
        obj.Set("surfaceArea", Napi::Number::New(env, props.surfaceArea));
        obj.Set("centroid", Vec3ToNapi(env, props.centroid));
        obj.Set("boundingBox", BoundingBoxToNapi(env, props.boundingBox));
        obj.Set("faceCount", Napi::Number::New(env, props.faceCount));
        obj.Set("edgeCount", Napi::Number::New(env, props.edgeCount));
        obj.Set("vertexCount", Napi::Number::New(env, props.vertexCount));
        obj.Set("shellCount", Napi::Number::New(env, props.shellCount));
        obj.Set("isClosed", Napi::Boolean::New(env, props.isClosed));
        obj.Set("isManifold", Napi::Boolean::New(env, props.isManifold));
        return MakeOkResult(env, obj);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "computeMassProperties", ex.what());
    }
}

Napi::Value GetBoundingBoxFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1) {
            return MakeErrorResult(env, "INVALID_INPUT", "getBoundingBox", "Missing handle argument");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getBoundingBox", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getBoundingBox", "Handle is stale or disposed");
        }
        BoundingBox3 box;
        MappedError err;
        if (!GetBoundingBox(brep, box, err)) {
            return MakeErrorResult(env, err.code, "getBoundingBox", err.message, err.smStatus);
        }
        return MakeOkResult(env, BoundingBoxToNapi(env, box));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getBoundingBox", ex.what());
    }
}

Napi::Value GetFaceInfoFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 2 || !info[1].IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "getFaceInfo", "Expected (handle, faceId)");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getFaceInfo", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getFaceInfo", "Handle is stale or disposed");
        }

        uint32_t faceId = info[1].As<Napi::Number>().Uint32Value();
        FaceInfoData data;
        MappedError err;
        if (!GetFaceInfo(brep, faceId, data, err)) {
            return MakeErrorResult(env, err.code, "getFaceInfo", err.message, err.smStatus);
        }

        Napi::Object obj = Napi::Object::New(env);
        obj.Set("faceId", Napi::Number::New(env, data.faceId));
        obj.Set("surfaceType", Napi::String::New(env, data.surfaceType));
        obj.Set("area", Napi::Number::New(env, data.area));
        obj.Set("centroid", Vec3ToNapi(env, data.centroid));
        obj.Set("normalAtCentroid", Vec3ToNapi(env, data.normalAtCentroid));
        obj.Set("isPlanar", Napi::Boolean::New(env, data.isPlanar));
        if (data.hasPlane) {
            obj.Set("planeOrigin", Vec3ToNapi(env, data.planeOrigin));
            obj.Set("planeNormal", Vec3ToNapi(env, data.planeNormal));
        }
        Napi::Array adj = Napi::Array::New(env, data.adjacentEdgeIds.size());
        for (size_t i = 0; i < data.adjacentEdgeIds.size(); ++i) {
            adj.Set(static_cast<uint32_t>(i), Napi::Number::New(env, data.adjacentEdgeIds[i]));
        }
        obj.Set("adjacentEdgeIds", adj);
        return MakeOkResult(env, obj);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getFaceInfo", ex.what());
    }
}

Napi::Value GetEdgeInfoFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 2 || !info[1].IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "getEdgeInfo", "Expected (handle, edgeId)");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getEdgeInfo", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getEdgeInfo", "Handle is stale or disposed");
        }

        uint32_t edgeId = info[1].As<Napi::Number>().Uint32Value();
        EdgeInfoData data;
        MappedError err;
        if (!GetEdgeInfo(brep, edgeId, data, err)) {
            return MakeErrorResult(env, err.code, "getEdgeInfo", err.message, err.smStatus);
        }

        Napi::Object obj = Napi::Object::New(env);
        obj.Set("edgeId", Napi::Number::New(env, data.edgeId));
        obj.Set("curveType", Napi::String::New(env, data.curveType));
        obj.Set("length", Napi::Number::New(env, data.length));
        obj.Set("isClosed", Napi::Boolean::New(env, data.isClosed));
        obj.Set("startPoint", Vec3ToNapi(env, data.startPoint));
        obj.Set("endPoint", Vec3ToNapi(env, data.endPoint));
        obj.Set("midpoint", Vec3ToNapi(env, data.midpoint));
        Napi::Array adj = Napi::Array::New(env, data.adjacentFaceIds.size());
        for (size_t i = 0; i < data.adjacentFaceIds.size(); ++i) {
            adj.Set(static_cast<uint32_t>(i), Napi::Number::New(env, data.adjacentFaceIds[i]));
        }
        obj.Set("adjacentFaceIds", adj);
        return MakeOkResult(env, obj);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getEdgeInfo", ex.what());
    }
}

Napi::Value CloneHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1) {
            return MakeErrorResult(env, "INVALID_INPUT", "cloneHandle", "Missing handle argument");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "cloneHandle", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "cloneHandle", "Handle is stale or disposed");
        }
        SmBrep* copy = nullptr;
        MappedError err;
        if (!CloneBrep(brep, copy, err)) {
            return MakeErrorResult(env, err.code, "cloneHandle", err.message, err.smStatus);
        }
        KernelHandle newHandle = HandleTable::Instance().InsertBrep(copy);
        return MakeOkResult(env, HandleToNapi(env, newHandle, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "cloneHandle", ex.what());
    }
}

Napi::Value TransformHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 2 || !info[1].IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "transformHandle", "Expected (handle, mat4[16])");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "transformHandle", "Malformed handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "transformHandle", "Handle is stale or disposed");
        }
        Napi::Array arr = info[1].As<Napi::Array>();
        if (arr.Length() != 16) {
            return MakeErrorResult(env, "INVALID_INPUT", "transformHandle", "Expected 16-element Mat4 array");
        }
        std::array<double, 16> mat4{};
        for (uint32_t i = 0; i < 16; ++i) {
            Napi::Value v = arr.Get(i);
            if (!v.IsNumber()) {
                return MakeErrorResult(env, "INVALID_INPUT", "transformHandle", "Mat4 elements must be numbers");
            }
            mat4[i] = v.As<Napi::Number>().DoubleValue();
        }

        SmBrep* transformed = nullptr;
        MappedError err;
        if (!TransformBrep(brep, mat4, transformed, err)) {
            return MakeErrorResult(env, err.code, "transformHandle", err.message, err.smStatus);
        }
        KernelHandle newHandle = HandleTable::Instance().InsertBrep(transformed);
        return MakeOkResult(env, HandleToNapi(env, newHandle, "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "transformHandle", ex.what());
    }
}


// ============================================================================
// Curve N-API exports (T2.2)
// ============================================================================

Napi::Value CreateLineFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createLine", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 start, end;
        if (!NapiToVec3(p.Get("start"), start) || !NapiToVec3(p.Get("end"), end)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createLine", "Expected start: Vec3 and end: Vec3");
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateLineCurve(start, end, curve, err)) {
            return MakeErrorResult(env, err.code, "createLine", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createLine", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createLine", "Unknown native exception");
    }
}

Napi::Value CreateArcFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createArc", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, normal, start;
        if (!NapiToVec3(p.Get("center"), center) ||
            !NapiToVec3(p.Get("normal"), normal) ||
            !NapiToVec3(p.Get("start"), start) ||
            !p.Get("angleRad").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createArc", "Expected center, normal, start, angleRad");
        }
        double angleRad = p.Get("angleRad").As<Napi::Number>().DoubleValue();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateArcCurve(center, normal, start, angleRad, curve, err)) {
            return MakeErrorResult(env, err.code, "createArc", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createArc", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createArc", "Unknown native exception");
    }
}

Napi::Value CreateArc3PtFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createArc3Pt", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 p1, p2, p3;
        if (!NapiToVec3(p.Get("p1"), p1) || !NapiToVec3(p.Get("p2"), p2) || !NapiToVec3(p.Get("p3"), p3)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createArc3Pt", "Expected p1, p2, p3: Vec3");
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateArc3PtCurve(p1, p2, p3, curve, err)) {
            return MakeErrorResult(env, err.code, "createArc3Pt", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createArc3Pt", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createArc3Pt", "Unknown native exception");
    }
}

Napi::Value CreateCircleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCircle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, normal;
        if (!NapiToVec3(p.Get("center"), center) ||
            !NapiToVec3(p.Get("normal"), normal) ||
            !p.Get("radius").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCircle", "Expected center, normal, radius");
        }
        double radius = p.Get("radius").As<Napi::Number>().DoubleValue();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateCircleCurve(center, normal, radius, curve, err)) {
            return MakeErrorResult(env, err.code, "createCircle", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCircle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCircle", "Unknown native exception");
    }
}

Napi::Value CreateEllipseFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createEllipse", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, normal, majorAxis;
        if (!NapiToVec3(p.Get("center"), center) ||
            !NapiToVec3(p.Get("normal"), normal) ||
            !NapiToVec3(p.Get("majorAxis"), majorAxis) ||
            !p.Get("majorRadius").IsNumber() ||
            !p.Get("minorRadius").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createEllipse", "Expected center, normal, majorAxis, majorRadius, minorRadius");
        }
        double majorRadius = p.Get("majorRadius").As<Napi::Number>().DoubleValue();
        double minorRadius = p.Get("minorRadius").As<Napi::Number>().DoubleValue();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateEllipseCurve(center, normal, majorAxis, majorRadius, minorRadius, curve, err)) {
            return MakeErrorResult(env, err.code, "createEllipse", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createEllipse", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createEllipse", "Unknown native exception");
    }
}

Napi::Value CreateRectangleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createRectangle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, normal, xAxis;
        if (!NapiToVec3(p.Get("center"), center) ||
            !NapiToVec3(p.Get("normal"), normal) ||
            !NapiToVec3(p.Get("xAxis"), xAxis) ||
            !p.Get("width").IsNumber() ||
            !p.Get("height").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createRectangle", "Expected center, normal, xAxis, width, height");
        }
        double width = p.Get("width").As<Napi::Number>().DoubleValue();
        double height = p.Get("height").As<Napi::Number>().DoubleValue();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateRectangleCurve(center, normal, xAxis, width, height, curve, err)) {
            return MakeErrorResult(env, err.code, "createRectangle", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createRectangle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createRectangle", "Unknown native exception");
    }
}

Napi::Value CreatePolygonFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createPolygon", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, normal;
        if (!NapiToVec3(p.Get("center"), center) ||
            !NapiToVec3(p.Get("normal"), normal) ||
            !p.Get("radius").IsNumber() ||
            !p.Get("sides").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createPolygon", "Expected center, normal, radius, sides");
        }
        double radius = p.Get("radius").As<Napi::Number>().DoubleValue();
        uint32_t sides = p.Get("sides").As<Napi::Number>().Uint32Value();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreatePolygonCurve(center, normal, radius, sides, curve, err)) {
            return MakeErrorResult(env, err.code, "createPolygon", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createPolygon", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createPolygon", "Unknown native exception");
    }
}

Napi::Value CreateInterpolatedSplineFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createInterpolatedSpline", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        if (!p.Get("points").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createInterpolatedSpline", "Expected points: Vec3[]");
        }
        Napi::Array arr = p.Get("points").As<Napi::Array>();
        std::vector<Vec3> pts;
        pts.reserve(arr.Length());
        for (uint32_t i = 0; i < arr.Length(); ++i) {
            Vec3 pt;
            if (!NapiToVec3(arr.Get(i), pt)) {
                return MakeErrorResult(env, "INVALID_INPUT", "createInterpolatedSpline", "Invalid point in points array");
            }
            pts.push_back(pt);
        }
        bool closed = p.Get("closed").IsBoolean() && p.Get("closed").As<Napi::Boolean>().Value();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateInterpolatedSplineCurve(pts, closed, curve, err)) {
            return MakeErrorResult(env, err.code, "createInterpolatedSpline", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createInterpolatedSpline", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createInterpolatedSpline", "Unknown native exception");
    }
}

Napi::Value OffsetCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "offsetCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        if (!NapiToHandle(p.Get("handle"), handle) || !p.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "offsetCurve", "Expected handle and distance");
        }
        SmCurve* src = HandleTable::Instance().GetCurve(handle);
        if (src == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "offsetCurve", "Curve handle is stale or invalid");
        }
        double distance = p.Get("distance").As<Napi::Number>().DoubleValue();
        Vec3 planeNormal;
        const Vec3* pNormal = nullptr;
        if (p.Has("planeNormal") && !p.Get("planeNormal").IsUndefined() && !p.Get("planeNormal").IsNull()) {
            if (!NapiToVec3(p.Get("planeNormal"), planeNormal)) {
                return MakeErrorResult(env, "INVALID_INPUT", "offsetCurve", "Invalid planeNormal");
            }
            pNormal = &planeNormal;
        }
        SmCurve* result = nullptr;
        MappedError err;
        if (!OffsetCurveOp(src, distance, pNormal, result, err)) {
            return MakeErrorResult(env, err.code, "offsetCurve", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(result);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "offsetCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "offsetCurve", "Unknown native exception");
    }
}

Napi::Value ProjectCurveOntoBrepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "projectCurveOntoBrep", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle curveH, brepH;
        if (!NapiToHandle(p.Get("curveHandle"), curveH) || !NapiToHandle(p.Get("brepHandle"), brepH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "projectCurveOntoBrep", "Expected curveHandle and brepHandle");
        }
        SmCurve* srcCurve = HandleTable::Instance().GetCurve(curveH);
        SmBrep* targetBrep = HandleTable::Instance().GetBrep(brepH);
        if (srcCurve == nullptr || targetBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "projectCurveOntoBrep", "Invalid curve or brep handle");
        }
        Vec3 dir;
        const Vec3* pDir = nullptr;
        if (p.Has("direction") && !p.Get("direction").IsUndefined() && !p.Get("direction").IsNull()) {
            if (NapiToVec3(p.Get("direction"), dir)) {
                pDir = &dir;
            }
        }
        std::vector<SmCurve*> projected;
        MappedError err;
        if (!ProjectCurveOntoBrepOp(srcCurve, targetBrep, pDir, projected, err)) {
            return MakeErrorResult(env, err.code, "projectCurveOntoBrep", err.message, err.smStatus);
        }
        Napi::Array outArr = Napi::Array::New(env, projected.size());
        for (size_t i = 0; i < projected.size(); ++i) {
            KernelHandle h = HandleTable::Instance().InsertCurve(projected[i]);
            outArr.Set(static_cast<uint32_t>(i), HandleToNapi(env, h, "curve"));
        }
        return MakeOkResult(env, outArr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "projectCurveOntoBrep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "projectCurveOntoBrep", "Unknown native exception");
    }
}

Napi::Value JoinCurvesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "joinCurves", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        if (!p.Get("handles").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "joinCurves", "Expected handles: RawHandle[]");
        }
        Napi::Array arr = p.Get("handles").As<Napi::Array>();
        std::vector<const SmCurve*> curves;
        curves.reserve(arr.Length());
        for (uint32_t i = 0; i < arr.Length(); ++i) {
            KernelHandle h;
            if (!NapiToHandle(arr.Get(i), h)) {
                return MakeErrorResult(env, "INVALID_HANDLE", "joinCurves", "Malformed curve handle");
            }
            SmCurve* c = HandleTable::Instance().GetCurve(h);
            if (c == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "joinCurves", "Curve handle is stale or invalid");
            }
            curves.push_back(c);
        }
        double tol = p.Get("tolerance").IsNumber() ? p.Get("tolerance").As<Napi::Number>().DoubleValue() : 1.0e-3;
        SmCurve* joined = nullptr;
        MappedError err;
        if (!JoinCurvesOp(curves, tol, joined, err)) {
            return MakeErrorResult(env, err.code, "joinCurves", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(joined);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "joinCurves", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "joinCurves", "Unknown native exception");
    }
}

Napi::Value SampleCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "sampleCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        if (!NapiToHandle(p.Get("handle"), handle)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "sampleCurve", "Malformed curve handle");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(handle);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "sampleCurve", "Curve handle is stale or invalid");
        }
        double chordTol = p.Get("chordTolerance").IsNumber()
            ? p.Get("chordTolerance").As<Napi::Number>().DoubleValue()
            : 0.01;
        SampledCurveData data;
        MappedError err;
        if (!SampleCurveOp(curve, chordTol, data, err)) {
            return MakeErrorResult(env, err.code, "sampleCurve", err.message, err.smStatus);
        }
        Napi::Object out = Napi::Object::New(env);
        Napi::ArrayBuffer posBuf = CreateManagedBuffer(env, data.positions.data(), data.positions.size() * sizeof(float));
        out.Set("positions", Napi::Float32Array::New(env, data.positions.size(), posBuf, 0));
        out.Set("length", Napi::Number::New(env, data.length));
        out.Set("isClosed", Napi::Boolean::New(env, data.isClosed));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "sampleCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "sampleCurve", "Unknown native exception");
    }
}

Napi::Value EvaluateCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "evaluateCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        if (!NapiToHandle(p.Get("handle"), handle) || !p.Get("t").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "evaluateCurve", "Expected handle and t: number");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(handle);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "evaluateCurve", "Curve handle is stale or invalid");
        }
        double t = p.Get("t").As<Napi::Number>().DoubleValue();
        EvaluatedCurvePoint eval;
        MappedError err;
        if (!EvaluateCurveOp(curve, t, eval, err)) {
            return MakeErrorResult(env, err.code, "evaluateCurve", err.message, err.smStatus);
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("point", Vec3ToNapi(env, eval.point));
        out.Set("tangent", Vec3ToNapi(env, eval.tangent));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "evaluateCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "evaluateCurve", "Unknown native exception");
    }
}


// ============================================================================
// Solid Feature & Boolean N-API exports (T2.3)
// ============================================================================

Napi::Object SolidOpResultToNapi(Napi::Env env, const SolidOpResult& res, KernelHandle h) {
    Napi::Object out = Napi::Object::New(env);
    out.Set("handle", HandleToNapi(env, h, "solid"));

    Napi::Object changes = Napi::Object::New(env);
    auto vecToArr = [&](const std::vector<uint32_t>& vec) {
        Napi::Array arr = Napi::Array::New(env, vec.size());
        for (size_t i = 0; i < vec.size(); ++i) {
            arr.Set(static_cast<uint32_t>(i), Napi::Number::New(env, vec[i]));
        }
        return arr;
    };
    auto mapToObj = [&](const std::unordered_map<uint32_t, std::vector<uint32_t>>& mp) {
        Napi::Object obj = Napi::Object::New(env);
        for (const auto& kv : mp) {
            obj.Set(std::to_string(kv.first), vecToArr(kv.second));
        }
        return obj;
    };

    changes.Set("createdFaces", vecToArr(res.changes.createdFaces));
    changes.Set("createdEdges", vecToArr(res.changes.createdEdges));
    changes.Set("deletedFaces", vecToArr(res.changes.deletedFaces));
    changes.Set("deletedEdges", vecToArr(res.changes.deletedEdges));
    changes.Set("splitFaces", mapToObj(res.changes.splitFaces));
    changes.Set("splitEdges", mapToObj(res.changes.splitEdges));
    out.Set("changes", changes);
    return out;
}

Napi::Value ExtrudeFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "extrude", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle profileH;
        Vec3 direction;
        if (!NapiToHandle(p.Get("profileHandle"), profileH) ||
            !NapiToVec3(p.Get("direction"), direction) ||
            !p.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "extrude", "Expected profileHandle, direction, distance");
        }
        double distance = p.Get("distance").As<Napi::Number>().DoubleValue();
        double distanceBack = p.Get("distanceBack").IsNumber() ? p.Get("distanceBack").As<Napi::Number>().DoubleValue() : 0.0;
        double draftAngleRad = p.Get("draftAngleRad").IsNumber() ? p.Get("draftAngleRad").As<Napi::Number>().DoubleValue() : 0.0;
        bool capEnds = !p.Has("capEnds") || !p.Get("capEnds").IsBoolean() || p.Get("capEnds").As<Napi::Boolean>().Value();

        SmCurve* profileCurve = HandleTable::Instance().GetCurve(profileH);
        SmBrep* profileBrep = HandleTable::Instance().GetBrep(profileH);
        if (profileCurve == nullptr && profileBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "extrude", "Profile handle is stale or invalid");
        }

        SolidOpResult res;
        MappedError err;
        if (!ExtrudeOp(profileCurve, profileBrep, direction, distance, distanceBack, draftAngleRad, capEnds, res, err)) {
            return MakeErrorResult(env, err.code, "extrude", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "extrude", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "extrude", "Unknown native exception");
    }
}

Napi::Value RevolveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "revolve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle profileH;
        Vec3 axisOrigin, axisDir;
        if (!NapiToHandle(p.Get("profileHandle"), profileH) ||
            !NapiToVec3(p.Get("axisOrigin"), axisOrigin) ||
            !NapiToVec3(p.Get("axisDir"), axisDir) ||
            !p.Get("angleRad").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "revolve", "Expected profileHandle, axisOrigin, axisDir, angleRad");
        }
        double angleRad = p.Get("angleRad").As<Napi::Number>().DoubleValue();
        bool capEnds = !p.Has("capEnds") || !p.Get("capEnds").IsBoolean() || p.Get("capEnds").As<Napi::Boolean>().Value();

        SmCurve* profileCurve = HandleTable::Instance().GetCurve(profileH);
        if (profileCurve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "revolve", "Profile curve handle is stale or invalid");
        }

        SolidOpResult res;
        MappedError err;
        if (!RevolveOp(profileCurve, axisOrigin, axisDir, angleRad, capEnds, res, err)) {
            return MakeErrorResult(env, err.code, "revolve", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "revolve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "revolve", "Unknown native exception");
    }
}

Napi::Value RunBooleanNapi(const Napi::CallbackInfo& info, BooleanOpKind kind, const char* opName) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", opName, "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH;
        if (!NapiToHandle(p.Get("target"), targetH) || !p.Get("tools").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", opName, "Expected target and tools[]");
        }
        SmBrep* targetBrep = HandleTable::Instance().GetBrep(targetH);
        if (targetBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", opName, "Target handle is stale or invalid");
        }
        Napi::Array toolsArr = p.Get("tools").As<Napi::Array>();
        std::vector<const SmBrep*> tools;
        tools.reserve(toolsArr.Length());
        for (uint32_t i = 0; i < toolsArr.Length(); ++i) {
            KernelHandle th;
            if (!NapiToHandle(toolsArr.Get(i), th)) {
                return MakeErrorResult(env, "INVALID_HANDLE", opName, "Malformed tool handle");
            }
            SmBrep* tb = HandleTable::Instance().GetBrep(th);
            if (tb == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", opName, "Tool handle is stale or invalid");
            }
            tools.push_back(tb);
        }

        SolidOpResult res;
        MappedError err;
        if (!BooleanOp(kind, targetBrep, tools, res, err)) {
            return MakeErrorResult(env, err.code, opName, err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", opName, ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", opName, "Unknown native exception");
    }
}

Napi::Value BooleanUnionFn(const Napi::CallbackInfo& info) {
    return RunBooleanNapi(info, BooleanOpKind::Union, "booleanUnion");
}

Napi::Value BooleanSubtractFn(const Napi::CallbackInfo& info) {
    return RunBooleanNapi(info, BooleanOpKind::Subtract, "booleanSubtract");
}

Napi::Value BooleanIntersectFn(const Napi::CallbackInfo& info) {
    return RunBooleanNapi(info, BooleanOpKind::Intersect, "booleanIntersect");
}

Napi::Value CutBrepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "cutBrep", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH;
        if (!NapiToHandle(p.Get("target"), targetH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "cutBrep", "Expected target handle");
        }
        SmBrep* targetBrep = HandleTable::Instance().GetBrep(targetH);
        if (targetBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "cutBrep", "Target handle is stale or invalid");
        }

        SolidOpResult res;
        MappedError err;
        if (p.Has("planeOrigin") && p.Has("planeNormal")) {
            Vec3 origin, normal;
            if (!NapiToVec3(p.Get("planeOrigin"), origin) || !NapiToVec3(p.Get("planeNormal"), normal)) {
                return MakeErrorResult(env, "INVALID_INPUT", "cutBrep", "Invalid planeOrigin or planeNormal");
            }
            if (!CutBrepByPlaneOp(targetBrep, origin, normal, res, err)) {
                return MakeErrorResult(env, err.code, "cutBrep", err.message, err.smStatus);
            }
        } else if (p.Has("cutter")) {
            KernelHandle cutterH;
            if (!NapiToHandle(p.Get("cutter"), cutterH)) {
                return MakeErrorResult(env, "INVALID_HANDLE", "cutBrep", "Malformed cutter handle");
            }
            SmBrep* cutterBrep = HandleTable::Instance().GetBrep(cutterH);
            if (cutterBrep == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "cutBrep", "Cutter handle is stale or invalid");
            }
            if (!CutBrepByBrepOp(targetBrep, cutterBrep, res, err)) {
                return MakeErrorResult(env, err.code, "cutBrep", err.message, err.smStatus);
            }
        } else {
            return MakeErrorResult(env, "INVALID_INPUT", "cutBrep", "Expected cutter or planeOrigin+planeNormal");
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "cutBrep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "cutBrep", "Unknown native exception");
    }
}

Napi::Value MirrorHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "mirrorHandle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        Vec3 planeOrigin, planeNormal;
        if (!NapiToHandle(p.Get("handle"), handle) ||
            !NapiToVec3(p.Get("planeOrigin"), planeOrigin) ||
            !NapiToVec3(p.Get("planeNormal"), planeNormal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "mirrorHandle", "Expected handle, planeOrigin, planeNormal");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "mirrorHandle", "Handle is stale or invalid");
        }
        SolidOpResult res;
        MappedError err;
        if (!MirrorBrepOp(brep, planeOrigin, planeNormal, res, err)) {
            return MakeErrorResult(env, err.code, "mirrorHandle", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "mirrorHandle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "mirrorHandle", "Unknown native exception");
    }
}


Napi::Object ClosestPointToNapi(Napi::Env env, const ClosestPointData& data) {
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("point", Vec3ToNapi(env, data.point));
    obj.Set("distance", Napi::Number::New(env, data.distance));
    obj.Set("parameterU", Napi::Number::New(env, data.parameterU));
    if (data.hasParameterV) {
        obj.Set("parameterV", Napi::Number::New(env, data.parameterV));
    }
    if (data.hasNormal) {
        obj.Set("normal", Vec3ToNapi(env, data.normal));
    }
    if (data.hasTangent) {
        obj.Set("tangent", Vec3ToNapi(env, data.tangent));
    }
    return obj;
}

Napi::Value ClosestPointOnCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "closestPointOnCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        Vec3 pt;
        if (!NapiToHandle(p.Get("handle"), handle) || !NapiToVec3(p.Get("point"), pt)) {
            return MakeErrorResult(env, "INVALID_INPUT", "closestPointOnCurve", "Expected handle and point");
        }
        ClosestPointData res;
        MappedError err;
        if (handle.kind == HandleKind::Curve) {
            SmCurve* curve = HandleTable::Instance().GetCurve(handle);
            if (curve == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "closestPointOnCurve", "Curve handle is stale or invalid");
            }
            if (!ClosestPointOnCurveOp(curve, pt, false, 0.0, 0.0, res, err)) {
                return MakeErrorResult(env, err.code, "closestPointOnCurve", err.message, err.smStatus);
            }
        } else {
            SmBrep* brep = HandleTable::Instance().GetBrep(handle);
            if (brep == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "closestPointOnCurve", "Brep handle is stale or invalid");
            }
            if (!p.Has("edgeId") || !p.Get("edgeId").IsNumber()) {
                return MakeErrorResult(env, "INVALID_INPUT", "closestPointOnCurve", "Expected edgeId for brep handle");
            }
            uint32_t edgeId = p.Get("edgeId").As<Napi::Number>().Uint32Value();
            if (!ClosestPointOnEdgeOp(brep, edgeId, pt, res, err)) {
                return MakeErrorResult(env, err.code, "closestPointOnCurve", err.message, err.smStatus);
            }
        }
        return MakeOkResult(env, ClosestPointToNapi(env, res));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "closestPointOnCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "closestPointOnCurve", "Unknown native exception");
    }
}

Napi::Value ClosestPointOnFaceFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "closestPointOnFace", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        Vec3 pt;
        if (!NapiToHandle(p.Get("handle"), handle) ||
            !p.Has("faceId") || !p.Get("faceId").IsNumber() ||
            !NapiToVec3(p.Get("point"), pt)) {
            return MakeErrorResult(env, "INVALID_INPUT", "closestPointOnFace", "Expected handle, faceId, point");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "closestPointOnFace", "Brep handle is stale or invalid");
        }
        uint32_t faceId = p.Get("faceId").As<Napi::Number>().Uint32Value();
        ClosestPointData res;
        MappedError err;
        if (!ClosestPointOnFaceOp(brep, faceId, pt, res, err)) {
            return MakeErrorResult(env, err.code, "closestPointOnFace", err.message, err.smStatus);
        }
        return MakeOkResult(env, ClosestPointToNapi(env, res));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "closestPointOnFace", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "closestPointOnFace", "Unknown native exception");
    }
}

Napi::Value IntersectCurvesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectCurves", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle hA, hB;
        if (!NapiToHandle(p.Get("curveA"), hA) || !NapiToHandle(p.Get("curveB"), hB)) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectCurves", "Expected curveA and curveB handles");
        }
        SmCurve* cA = HandleTable::Instance().GetCurve(hA);
        SmCurve* cB = HandleTable::Instance().GetCurve(hB);
        if (cA == nullptr || cB == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "intersectCurves", "Curve handle is stale or invalid");
        }
        double tol = 1.0e-5;
        if (p.Has("tolerance") && p.Get("tolerance").IsNumber()) {
            tol = p.Get("tolerance").As<Napi::Number>().DoubleValue();
        }
        std::vector<CurveIntersectionData> pts;
        MappedError err;
        if (!IntersectCurvesOp(cA, cB, tol, pts, err)) {
            return MakeErrorResult(env, err.code, "intersectCurves", err.message, err.smStatus);
        }
        Napi::Array arr = Napi::Array::New(env, pts.size());
        for (size_t i = 0; i < pts.size(); ++i) {
            Napi::Object item = Napi::Object::New(env);
            item.Set("point", Vec3ToNapi(env, pts[i].point));
            item.Set("paramA", Napi::Number::New(env, pts[i].paramA));
            item.Set("paramB", Napi::Number::New(env, pts[i].paramB));
            arr.Set(static_cast<uint32_t>(i), item);
        }
        return MakeOkResult(env, arr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectCurves", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectCurves", "Unknown native exception");
    }
}

Napi::Value IntersectCurveBrepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectCurveBrep", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle cHandle, bHandle;
        if (!NapiToHandle(p.Get("curveHandle"), cHandle) || !NapiToHandle(p.Get("brepHandle"), bHandle)) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectCurveBrep", "Expected curveHandle and brepHandle");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(cHandle);
        SmBrep* brep = HandleTable::Instance().GetBrep(bHandle);
        if (curve == nullptr || brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "intersectCurveBrep", "Handle is stale or invalid");
        }
        double tol = 1.0e-5;
        if (p.Has("tolerance") && p.Get("tolerance").IsNumber()) {
            tol = p.Get("tolerance").As<Napi::Number>().DoubleValue();
        }
        std::vector<Vec3> pts;
        MappedError err;
        if (!IntersectCurveBrepOp(curve, brep, tol, pts, err)) {
            return MakeErrorResult(env, err.code, "intersectCurveBrep", err.message, err.smStatus);
        }
        Napi::Array arr = Napi::Array::New(env, pts.size());
        for (size_t i = 0; i < pts.size(); ++i) {
            arr.Set(static_cast<uint32_t>(i), Vec3ToNapi(env, pts[i]));
        }
        return MakeOkResult(env, arr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectCurveBrep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectCurveBrep", "Unknown native exception");
    }
}

Napi::Value ClassifyPointInSolidFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "classifyPointInSolid", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle handle;
        Vec3 pt;
        if (!NapiToHandle(p.Get("handle"), handle) || !NapiToVec3(p.Get("point"), pt)) {
            return MakeErrorResult(env, "INVALID_INPUT", "classifyPointInSolid", "Expected handle and point");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "classifyPointInSolid", "Brep handle is stale or invalid");
        }
        std::string cls;
        MappedError err;
        if (!ClassifyPointInSolidOp(brep, pt, cls, err)) {
            return MakeErrorResult(env, err.code, "classifyPointInSolid", err.message, err.smStatus);
        }
        return MakeOkResult(env, Napi::String::New(env, cls));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "classifyPointInSolid", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "classifyPointInSolid", "Unknown native exception");
    }
}


Napi::Value SerializeToSmbFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1) {
            return MakeErrorResult(env, "INVALID_INPUT", "serializeToSmb", "Expected handle");
        }
        KernelHandle handle;
        if (!NapiToHandle(info[0], handle)) {
            return MakeErrorResult(env, "INVALID_INPUT", "serializeToSmb", "Invalid handle object");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(handle);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "serializeToSmb", "Brep handle is stale or invalid");
        }
        std::vector<uint8_t> bytes;
        MappedError err;
        if (!SerializeBrepToSmb(brep, bytes, err)) {
            return MakeErrorResult(env, err.code, "serializeToSmb", err.message, err.smStatus);
        }
        Napi::ArrayBuffer ab = CreateManagedBuffer(env, bytes.data(), bytes.size());
        Napi::Uint8Array arr = Napi::Uint8Array::New(env, bytes.size(), ab, 0);
        return MakeOkResult(env, arr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "serializeToSmb", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "serializeToSmb", "Unknown native exception");
    }
}

Napi::Value DeserializeFromSmbFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsTypedArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "deserializeFromSmb", "Expected Uint8Array buffer");
        }
        Napi::Uint8Array arr = info[0].As<Napi::Uint8Array>();
        SmBrep* brep = nullptr;
        MappedError err;
        if (!DeserializeBrepFromSmb(arr.Data(), arr.ByteLength(), brep, err)) {
            return MakeErrorResult(env, err.code, "deserializeFromSmb", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(brep);
        return MakeOkResult(env, HandleToNapi(env, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "deserializeFromSmb", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "deserializeFromSmb", "Unknown native exception");
    }
}

Napi::Object InitAddon(Napi::Env env, Napi::Object exports) {
    exports.Set("initContext", Napi::Function::New(env, InitContext));
    exports.Set("disposeHandle", Napi::Function::New(env, DisposeHandle));
    exports.Set("disposeAll", Napi::Function::New(env, DisposeAll));
    exports.Set("getHandleStats", Napi::Function::New(env, GetHandleStats));
    exports.Set("createBox", Napi::Function::New(env, CreateBox));
    exports.Set("createSphere", Napi::Function::New(env, CreateSphere));
    exports.Set("createCylinder", Napi::Function::New(env, CreateCylinder));
    exports.Set("createCone", Napi::Function::New(env, CreateCone));
    exports.Set("createTorus", Napi::Function::New(env, CreateTorus));
    exports.Set("tessellate", Napi::Function::New(env, Tessellate));
    exports.Set("computeMassProperties", Napi::Function::New(env, ComputeMassPropertiesFn));
    exports.Set("getBoundingBox", Napi::Function::New(env, GetBoundingBoxFn));
    exports.Set("getFaceInfo", Napi::Function::New(env, GetFaceInfoFn));
    exports.Set("getEdgeInfo", Napi::Function::New(env, GetEdgeInfoFn));
    exports.Set("cloneHandle", Napi::Function::New(env, CloneHandleFn));
    exports.Set("transformHandle", Napi::Function::New(env, TransformHandleFn));
    exports.Set("createLine", Napi::Function::New(env, CreateLineFn));
    exports.Set("createArc", Napi::Function::New(env, CreateArcFn));
    exports.Set("createArc3Pt", Napi::Function::New(env, CreateArc3PtFn));
    exports.Set("createCircle", Napi::Function::New(env, CreateCircleFn));
    exports.Set("createEllipse", Napi::Function::New(env, CreateEllipseFn));
    exports.Set("createRectangle", Napi::Function::New(env, CreateRectangleFn));
    exports.Set("createPolygon", Napi::Function::New(env, CreatePolygonFn));
    exports.Set("createInterpolatedSpline", Napi::Function::New(env, CreateInterpolatedSplineFn));
    exports.Set("offsetCurve", Napi::Function::New(env, OffsetCurveFn));
    exports.Set("projectCurveOntoBrep", Napi::Function::New(env, ProjectCurveOntoBrepFn));
    exports.Set("joinCurves", Napi::Function::New(env, JoinCurvesFn));
    exports.Set("sampleCurve", Napi::Function::New(env, SampleCurveFn));
    exports.Set("evaluateCurve", Napi::Function::New(env, EvaluateCurveFn));
    exports.Set("extrude", Napi::Function::New(env, ExtrudeFn));
    exports.Set("revolve", Napi::Function::New(env, RevolveFn));
    exports.Set("booleanUnion", Napi::Function::New(env, BooleanUnionFn));
    exports.Set("booleanSubtract", Napi::Function::New(env, BooleanSubtractFn));
    exports.Set("booleanIntersect", Napi::Function::New(env, BooleanIntersectFn));
    exports.Set("cutBrep", Napi::Function::New(env, CutBrepFn));
    exports.Set("mirrorHandle", Napi::Function::New(env, MirrorHandleFn));
    exports.Set("closestPointOnCurve", Napi::Function::New(env, ClosestPointOnCurveFn));
    exports.Set("closestPointOnFace", Napi::Function::New(env, ClosestPointOnFaceFn));
    exports.Set("intersectCurves", Napi::Function::New(env, IntersectCurvesFn));
    exports.Set("intersectCurveBrep", Napi::Function::New(env, IntersectCurveBrepFn));
    exports.Set("classifyPointInSolid", Napi::Function::New(env, ClassifyPointInSolidFn));
    exports.Set("serializeToSmb", Napi::Function::New(env, SerializeToSmbFn));
    exports.Set("deserializeFromSmb", Napi::Function::New(env, DeserializeFromSmbFn));
    return exports;
}

}  // namespace

NODE_API_MODULE(smlib, InitAddon)
