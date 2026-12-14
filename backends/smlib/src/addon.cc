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
        SmCurve* curve = (brep == nullptr) ? HandleTable::Instance().GetCurve(handle) : nullptr;
        if (brep == nullptr && curve == nullptr) {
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

        MappedError err;
        if (brep != nullptr) {
            SmBrep* transformed = nullptr;
            if (!TransformBrep(brep, mat4, transformed, err)) {
                return MakeErrorResult(env, err.code, "transformHandle", err.message, err.smStatus);
            }
            KernelHandle newHandle = HandleTable::Instance().InsertBrep(transformed);
            return MakeOkResult(env, HandleToNapi(env, newHandle, "solid"));
        }

        SmCurve* transformedCurve = nullptr;
        if (!TransformCurve(curve, mat4, transformedCurve, err)) {
            return MakeErrorResult(env, err.code, "transformHandle", err.message, err.smStatus);
        }
        KernelHandle newHandle = HandleTable::Instance().InsertCurve(transformedCurve);
        return MakeOkResult(env, HandleToNapi(env, newHandle, "curve"));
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
        uint32_t faceId = (p.Has("faceId") && p.Get("faceId").IsNumber()) ? p.Get("faceId").As<Napi::Number>().Uint32Value() : 0;

        SmCurve* profileCurve = HandleTable::Instance().GetCurve(profileH);
        SmBrep* profileBrep = HandleTable::Instance().GetBrep(profileH);
        if (profileCurve == nullptr && profileBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "extrude", "Profile handle is stale or invalid");
        }

        SolidOpResult res;
        MappedError err;
        if (!ExtrudeOp(profileCurve, profileBrep, direction, distance, distanceBack, draftAngleRad, capEnds, res, err, faceId)) {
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
        uint32_t faceId = (p.Has("faceId") && p.Get("faceId").IsNumber()) ? p.Get("faceId").As<Napi::Number>().Uint32Value() : 0;

        SmCurve* profileCurve = HandleTable::Instance().GetCurve(profileH);
        SmBrep* profileBrep = HandleTable::Instance().GetBrep(profileH);
        if (profileCurve == nullptr && profileBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "revolve", "Profile handle is stale or invalid");
        }

        SolidOpResult res;
        MappedError err;
        if (!RevolveOp(profileCurve, profileBrep, axisOrigin, axisDir, angleRad, capEnds, res, err, faceId)) {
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
            bool removeCutPortions = true;
            if (p.Has("removeCutPortions") && p.Get("removeCutPortions").IsBoolean()) {
                removeCutPortions = p.Get("removeCutPortions").As<Napi::Boolean>().Value();
            }
            if (!CutBrepByPlaneOp(targetBrep, origin, normal, res, err, removeCutPortions)) {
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

Napi::Value ImprintBrepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "imprintBrep", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH, toolH;
        if (!NapiToHandle(p.Get("target"), targetH) || !NapiToHandle(p.Get("tool"), toolH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "imprintBrep", "Expected target and tool handles");
        }
        SmBrep* targetBrep = HandleTable::Instance().GetBrep(targetH);
        SmBrep* toolBrep = HandleTable::Instance().GetBrep(toolH);
        if (targetBrep == nullptr || toolBrep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "imprintBrep", "Target or tool handle is stale or invalid");
        }
        SolidOpResult res;
        MappedError err;
        if (!ImprintBrepOp(targetBrep, toolBrep, res, err)) {
            return MakeErrorResult(env, err.code, "imprintBrep", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "imprintBrep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "imprintBrep", "Unknown native exception");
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
        if (brep != nullptr) {
            SolidOpResult res;
            MappedError err;
            if (!MirrorBrepOp(brep, planeOrigin, planeNormal, res, err)) {
                return MakeErrorResult(env, err.code, "mirrorHandle", err.message, err.smStatus);
            }
            KernelHandle h = HandleTable::Instance().InsertBrep(res.brep);
            return MakeOkResult(env, SolidOpResultToNapi(env, res, h));
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(handle);
        if (curve != nullptr) {
            SmCurve* mirroredCurve = nullptr;
            MappedError err;
            if (!MirrorCurve(curve, planeOrigin, planeNormal, mirroredCurve, err)) {
                return MakeErrorResult(env, err.code, "mirrorHandle", err.message, err.smStatus);
            }
            KernelHandle h = HandleTable::Instance().InsertCurve(mirroredCurve);
            SolidOpResult emptyRes;
            Napi::Object out = SolidOpResultToNapi(env, emptyRes, h);
            out.Set("handle", HandleToNapi(env, h, "curve"));
            return MakeOkResult(env, out);
        }
        return MakeErrorResult(env, "INVALID_HANDLE", "mirrorHandle", "Handle is stale or invalid");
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


// --- Phase 3 (T3.1 / T3.2 / T3.3) N-API Bindings ---

Napi::Value CreateSpiralFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSpiral", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 origin{}, axis{}, startPoint{};
        if (!NapiToVec3(params.Get("origin"), origin) ||
            !NapiToVec3(params.Get("axis"), axis) ||
            !NapiToVec3(params.Get("startPoint"), startPoint) ||
            !params.Get("turns").IsNumber() ||
            !params.Get("height").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSpiral", "Expected origin, axis, startPoint, turns, height");
        }
        double turns = params.Get("turns").As<Napi::Number>().DoubleValue();
        double height = params.Get("height").As<Napi::Number>().DoubleValue();
        bool hasRadiusEnd = params.Has("radiusEnd") && params.Get("radiusEnd").IsNumber();
        double radiusEnd = hasRadiusEnd ? params.Get("radiusEnd").As<Napi::Number>().DoubleValue() : 0.0;

        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateSpiralCurve(origin, axis, startPoint, turns, height, radiusEnd, hasRadiusEnd, curve, err)) {
            return MakeErrorResult(env, err.code, "createSpiral", err.message, err.smStatus);
        }
        KernelHandle h = HandleTable::Instance().InsertCurve(curve);
        return MakeOkResult(env, HandleToNapi(env, h, "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSpiral", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSpiral", "Unknown native exception");
    }
}

Napi::Value FilletEdgesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "filletEdges", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("radius").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "filletEdges", "Expected handle and radius");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "filletEdges", "Brep handle is stale or invalid");
        }
        std::vector<uint32_t> edgeIds;
        if (params.Has("edgeIds") && params.Get("edgeIds").IsArray()) {
            Napi::Array arr = params.Get("edgeIds").As<Napi::Array>();
            edgeIds.reserve(arr.Length());
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) {
                    edgeIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
                }
            }
        }
        double radius = params.Get("radius").As<Napi::Number>().DoubleValue();
        uint32_t xsect = (params.Has("crossSectionType") && params.Get("crossSectionType").IsNumber())
            ? params.Get("crossSectionType").As<Napi::Number>().Uint32Value() : 1;
        uint32_t cont = (params.Has("continuity") && params.Get("continuity").IsNumber())
            ? params.Get("continuity").As<Napi::Number>().Uint32Value() : 1;
        double tw = (params.Has("thumbweight") && params.Get("thumbweight").IsNumber())
            ? params.Get("thumbweight").As<Napi::Number>().DoubleValue() : 1.0;

        SolidOpResult res;
        MappedError err;
        if (!FilletEdgesOp(brep, edgeIds, radius, xsect, cont, tw, res, err)) {
            return MakeErrorResult(env, err.code, "filletEdges", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "filletEdges", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "filletEdges", "Unknown native exception");
    }
}

Napi::Value ChamferEdgesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "chamferEdges", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "chamferEdges", "Expected handle and distance");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "chamferEdges", "Brep handle is stale or invalid");
        }
        std::vector<uint32_t> edgeIds;
        if (params.Has("edgeIds") && params.Get("edgeIds").IsArray()) {
            Napi::Array arr = params.Get("edgeIds").As<Napi::Array>();
            edgeIds.reserve(arr.Length());
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) {
                    edgeIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
                }
            }
        }
        double distance = params.Get("distance").As<Napi::Number>().DoubleValue();

        SolidOpResult res;
        MappedError err;
        if (!ChamferEdgesOp(brep, edgeIds, distance, res, err)) {
            return MakeErrorResult(env, err.code, "chamferEdges", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "chamferEdges", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "chamferEdges", "Unknown native exception");
    }
}

Napi::Value LoftCurvesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "loftCurves", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        if (!params.Get("profiles").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "loftCurves", "Expected profiles array");
        }
        Napi::Array profsArr = params.Get("profiles").As<Napi::Array>();
        std::vector<std::vector<const SmCurve*>> profiles;
        profiles.reserve(profsArr.Length());
        for (uint32_t i = 0; i < profsArr.Length(); ++i) {
            Napi::Value elem = profsArr.Get(i);
            std::vector<const SmCurve*> group;
            if (elem.IsArray()) {
                Napi::Array inner = elem.As<Napi::Array>();
                for (uint32_t j = 0; j < inner.Length(); ++j) {
                    KernelHandle ch{};
                    if (!NapiToHandle(inner.Get(j), ch)) {
                        return MakeErrorResult(env, "INVALID_HANDLE", "loftCurves", "Malformed profile curve handle");
                    }
                    SmCurve* c = HandleTable::Instance().GetCurve(ch);
                    if (c == nullptr) {
                        return MakeErrorResult(env, "INVALID_HANDLE", "loftCurves", "Profile curve handle is stale");
                    }
                    group.push_back(c);
                }
            } else {
                KernelHandle ch{};
                if (!NapiToHandle(elem, ch)) {
                    return MakeErrorResult(env, "INVALID_HANDLE", "loftCurves", "Malformed profile curve handle");
                }
                SmCurve* c = HandleTable::Instance().GetCurve(ch);
                if (c == nullptr) {
                    return MakeErrorResult(env, "INVALID_HANDLE", "loftCurves", "Profile curve handle is stale");
                }
                group.push_back(c);
            }
            profiles.push_back(std::move(group));
        }
        uint32_t degree = (params.Has("degree") && params.Get("degree").IsNumber())
            ? params.Get("degree").As<Napi::Number>().Uint32Value() : 1;
        bool capEnds = !params.Has("capEnds") || !params.Get("capEnds").IsBoolean()
            ? true : params.Get("capEnds").As<Napi::Boolean>().Value();

        SolidOpResult res;
        MappedError err;
        if (!LoftCurvesOp(profiles, degree, capEnds, res, err)) {
            return MakeErrorResult(env, err.code, "loftCurves", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "loftCurves", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "loftCurves", "Unknown native exception");
    }
}

Napi::Value PipeSweepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "pipeSweep", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle pathH{};
        if (!NapiToHandle(params.Get("pathHandle"), pathH) || !params.Get("radius").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "pipeSweep", "Expected pathHandle and radius");
        }
        SmCurve* pathCurve = HandleTable::Instance().GetCurve(pathH);
        if (pathCurve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "pipeSweep", "pathHandle is stale or invalid");
        }
        double radius = params.Get("radius").As<Napi::Number>().DoubleValue();
        bool capEnds = !params.Has("capEnds") || !params.Get("capEnds").IsBoolean()
            ? true : params.Get("capEnds").As<Napi::Boolean>().Value();

        SolidOpResult res;
        MappedError err;
        if (!PipeSweepOp(pathCurve, radius, capEnds, res, err)) {
            return MakeErrorResult(env, err.code, "pipeSweep", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "pipeSweep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "pipeSweep", "Unknown native exception");
    }
}

Napi::Value CurveSweepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "curveSweep", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle pathH{};
        if (!params.Get("profileHandles").IsArray() || !NapiToHandle(params.Get("pathHandle"), pathH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "curveSweep", "Expected profileHandles[] and pathHandle");
        }
        SmCurve* pathCurve = HandleTable::Instance().GetCurve(pathH);
        if (pathCurve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "curveSweep", "pathHandle is stale or invalid");
        }
        Napi::Array profArr = params.Get("profileHandles").As<Napi::Array>();
        std::vector<const SmCurve*> profileCurves;
        profileCurves.reserve(profArr.Length());
        for (uint32_t i = 0; i < profArr.Length(); ++i) {
            KernelHandle ch{};
            if (!NapiToHandle(profArr.Get(i), ch)) {
                return MakeErrorResult(env, "INVALID_HANDLE", "curveSweep", "Malformed profile curve handle");
            }
            SmCurve* c = HandleTable::Instance().GetCurve(ch);
            if (c == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "curveSweep", "Profile curve handle is stale");
            }
            profileCurves.push_back(c);
        }
        bool capEnds = !params.Has("capEnds") || !params.Get("capEnds").IsBoolean()
            ? true : params.Get("capEnds").As<Napi::Boolean>().Value();

        SolidOpResult res;
        MappedError err;
        if (!CurveSweepOp(profileCurves, pathCurve, capEnds, res, err)) {
            return MakeErrorResult(env, err.code, "curveSweep", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "curveSweep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "curveSweep", "Unknown native exception");
    }
}

Napi::Value ShellSolidFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "shellSolid", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("thickness").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "shellSolid", "Expected handle and thickness");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "shellSolid", "Brep handle is stale or invalid");
        }
        std::vector<uint32_t> openFaceIds;
        if (params.Has("openFaceIds") && params.Get("openFaceIds").IsArray()) {
            Napi::Array arr = params.Get("openFaceIds").As<Napi::Array>();
            openFaceIds.reserve(arr.Length());
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) {
                    openFaceIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
                }
            }
        }
        double thickness = params.Get("thickness").As<Napi::Number>().DoubleValue();

        SolidOpResult res;
        MappedError err;
        if (!ShellSolidOp(brep, openFaceIds, thickness, res, err)) {
            return MakeErrorResult(env, err.code, "shellSolid", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "shellSolid", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "shellSolid", "Unknown native exception");
    }
}

Napi::Value OffsetBrepFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "offsetBrep", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "offsetBrep", "Expected handle and distance");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "offsetBrep", "Brep handle is stale or invalid");
        }
        double distance = params.Get("distance").As<Napi::Number>().DoubleValue();

        SolidOpResult res;
        MappedError err;
        if (!OffsetBrepOp(brep, distance, res, err)) {
            return MakeErrorResult(env, err.code, "offsetBrep", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "offsetBrep", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "offsetBrep", "Unknown native exception");
    }
}

Napi::Value CreatePlanarRegionFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createPlanarRegion", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 planeOrigin{}, planeNormal{};
        if (!NapiToVec3(params.Get("planeOrigin"), planeOrigin) ||
            !NapiToVec3(params.Get("planeNormal"), planeNormal) ||
            !params.Get("outerLoopCurves").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createPlanarRegion", "Expected planeOrigin, planeNormal, outerLoopCurves");
        }
        Napi::Array outerArr = params.Get("outerLoopCurves").As<Napi::Array>();
        std::vector<const SmCurve*> outerCurves;
        outerCurves.reserve(outerArr.Length());
        for (uint32_t i = 0; i < outerArr.Length(); ++i) {
            KernelHandle ch{};
            if (!NapiToHandle(outerArr.Get(i), ch)) {
                return MakeErrorResult(env, "INVALID_HANDLE", "createPlanarRegion", "Malformed outer curve handle");
            }
            SmCurve* c = HandleTable::Instance().GetCurve(ch);
            if (c == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "createPlanarRegion", "Outer curve handle is stale");
            }
            outerCurves.push_back(c);
        }

        std::vector<std::vector<const SmCurve*>> innerLoops;
        if (params.Has("innerHoleLoops") && params.Get("innerHoleLoops").IsArray()) {
            Napi::Array holesArr = params.Get("innerHoleLoops").As<Napi::Array>();
            innerLoops.reserve(holesArr.Length());
            for (uint32_t i = 0; i < holesArr.Length(); ++i) {
                if (!holesArr.Get(i).IsArray()) continue;
                Napi::Array loopArr = holesArr.Get(i).As<Napi::Array>();
                std::vector<const SmCurve*> loop;
                for (uint32_t j = 0; j < loopArr.Length(); ++j) {
                    KernelHandle ch{};
                    if (!NapiToHandle(loopArr.Get(j), ch)) {
                        return MakeErrorResult(env, "INVALID_HANDLE", "createPlanarRegion", "Malformed hole curve handle");
                    }
                    SmCurve* c = HandleTable::Instance().GetCurve(ch);
                    if (c == nullptr) {
                        return MakeErrorResult(env, "INVALID_HANDLE", "createPlanarRegion", "Hole curve handle is stale");
                    }
                    loop.push_back(c);
                }
                if (!loop.empty()) innerLoops.push_back(std::move(loop));
            }
        }

        SolidOpResult res;
        MappedError err;
        if (!CreatePlanarRegionOp(planeOrigin, planeNormal, outerCurves, innerLoops, res, err)) {
            return MakeErrorResult(env, err.code, "createPlanarRegion", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        Napi::Object out = SolidOpResultToNapi(env, res, outH);
        out.Set("handle", HandleToNapi(env, outH, "region"));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createPlanarRegion", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createPlanarRegion", "Unknown native exception");
    }
}

Napi::Value RemoveFilletFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "removeFillet", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h)) {
            return MakeErrorResult(env, "INVALID_INPUT", "removeFillet", "Expected handle");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "removeFillet", "Brep handle is stale or invalid");
        }
        std::vector<uint32_t> faceIds;
        if (params.Has("faceIds") && params.Get("faceIds").IsArray()) {
            Napi::Array arr = params.Get("faceIds").As<Napi::Array>();
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) {
                    faceIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
                }
            }
        }
        SolidOpResult res;
        MappedError err;
        if (!RemoveFilletOp(brep, faceIds, res, err)) {
            return MakeErrorResult(env, err.code, "removeFillet", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "removeFillet", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "removeFillet", "Unknown native exception");
    }
}

Napi::Value DraftExtrudeFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "draftExtrude", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        if (!params.Get("profileHandles").IsArray() ||
            !params.Get("height").IsNumber() ||
            !params.Get("draftAngleDeg").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "draftExtrude", "Expected profileHandles[], height, draftAngleDeg");
        }
        Napi::Array arr = params.Get("profileHandles").As<Napi::Array>();
        std::vector<const SmCurve*> curves;
        for (uint32_t i = 0; i < arr.Length(); ++i) {
            KernelHandle ch{};
            if (!NapiToHandle(arr.Get(i), ch)) {
                return MakeErrorResult(env, "INVALID_HANDLE", "draftExtrude", "Malformed curve handle");
            }
            SmCurve* c = HandleTable::Instance().GetCurve(ch);
            if (c == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "draftExtrude", "Curve handle is stale");
            }
            curves.push_back(c);
        }
        double height = params.Get("height").As<Napi::Number>().DoubleValue();
        double draftAngleDeg = params.Get("draftAngleDeg").As<Napi::Number>().DoubleValue();
        bool capEnds = !params.Has("capEnds") || !params.Get("capEnds").IsBoolean()
            ? true : params.Get("capEnds").As<Napi::Boolean>().Value();

        SolidOpResult res;
        MappedError err;
        if (!DraftExtrudeOp(curves, height, draftAngleDeg, capEnds, res, err)) {
            return MakeErrorResult(env, err.code, "draftExtrude", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "draftExtrude", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "draftExtrude", "Unknown native exception");
    }
}

Napi::Value PushPullPlanarFaceFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "pushPullPlanarFace", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) ||
            !params.Get("faceId").IsNumber() ||
            !params.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "pushPullPlanarFace", "Expected handle, faceId, distance");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "pushPullPlanarFace", "Brep handle is stale or invalid");
        }
        uint32_t faceId = params.Get("faceId").As<Napi::Number>().Uint32Value();
        double distance = params.Get("distance").As<Napi::Number>().DoubleValue();

        SolidOpResult res;
        MappedError err;
        if (!PushPullPlanarFaceOp(brep, faceId, distance, res, err)) {
            return MakeErrorResult(env, err.code, "pushPullPlanarFace", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "pushPullPlanarFace", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "pushPullPlanarFace", "Unknown native exception");
    }
}


Napi::Value ExtractEdgeCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "extractEdgeCurve", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("edgeId").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "extractEdgeCurve", "Expected handle and edgeId");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "extractEdgeCurve", "Brep handle is stale or invalid");
        }
        uint32_t edgeId = params.Get("edgeId").As<Napi::Number>().Uint32Value();
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!ExtractEdgeCurveOp(brep, edgeId, outCurve, err)) {
            return MakeErrorResult(env, err.code, "extractEdgeCurve", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertCurve(outCurve);
        return MakeOkResult(env, HandleToNapi(env, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "extractEdgeCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "extractEdgeCurve", "Unknown native exception");
    }
}

Napi::Value TrimCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "trimCurve", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) ||
            !params.Get("tStart").IsNumber() ||
            !params.Get("tEnd").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "trimCurve", "Expected handle, tStart, tEnd");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "trimCurve", "Curve handle is stale or invalid");
        }
        double tStart = params.Get("tStart").As<Napi::Number>().DoubleValue();
        double tEnd = params.Get("tEnd").As<Napi::Number>().DoubleValue();
        bool normalized = true;
        if (params.Has("normalized") && params.Get("normalized").IsBoolean()) {
            normalized = params.Get("normalized").As<Napi::Boolean>().Value();
        }
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!TrimCurveOp(curve, tStart, tEnd, normalized, outCurve, err)) {
            return MakeErrorResult(env, err.code, "trimCurve", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertCurve(outCurve);
        return MakeOkResult(env, HandleToNapi(env, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "trimCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "trimCurve", "Unknown native exception");
    }
}

Napi::Value SplitCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "splitCurve", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("t").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "splitCurve", "Expected handle and t");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "splitCurve", "Curve handle is stale or invalid");
        }
        double t = params.Get("t").As<Napi::Number>().DoubleValue();
        bool normalized = true;
        if (params.Has("normalized") && params.Get("normalized").IsBoolean()) {
            normalized = params.Get("normalized").As<Napi::Boolean>().Value();
        }
        SmCurve* first = nullptr;
        SmCurve* second = nullptr;
        MappedError err;
        if (!SplitCurveOp(curve, t, normalized, first, second, err)) {
            return MakeErrorResult(env, err.code, "splitCurve", err.message, err.smStatus);
        }
        KernelHandle h1 = HandleTable::Instance().InsertCurve(first);
        KernelHandle h2 = HandleTable::Instance().InsertCurve(second);
        Napi::Array arr = Napi::Array::New(env, 2);
        arr.Set(uint32_t{0}, HandleToNapi(env, h1));
        arr.Set(uint32_t{1}, HandleToNapi(env, h2));
        return MakeOkResult(env, arr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "splitCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "splitCurve", "Unknown native exception");
    }
}

Napi::Value BlendCurvesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "blendCurves", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        Vec3 p1, t1, p2, t2;
        if (!NapiToVec3(params.Get("p1"), p1) || !NapiToVec3(params.Get("t1"), t1) ||
            !NapiToVec3(params.Get("p2"), p2) || !NapiToVec3(params.Get("t2"), t2)) {
            return MakeErrorResult(env, "INVALID_INPUT", "blendCurves", "Expected p1, t1, p2, t2 vectors");
        }
        double tension1 = 1.0;
        double tension2 = 1.0;
        if (params.Has("tension1") && params.Get("tension1").IsNumber()) {
            tension1 = params.Get("tension1").As<Napi::Number>().DoubleValue();
        }
        if (params.Has("tension2") && params.Get("tension2").IsNumber()) {
            tension2 = params.Get("tension2").As<Napi::Number>().DoubleValue();
        }
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!BlendCurvesOp(p1, t1, p2, t2, tension1, tension2, outCurve, err)) {
            return MakeErrorResult(env, err.code, "blendCurves", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertCurve(outCurve);
        return MakeOkResult(env, HandleToNapi(env, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "blendCurves", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "blendCurves", "Unknown native exception");
    }
}

Napi::Value FilletCurvesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "filletCurves", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h1{}, h2{};
        if (!NapiToHandle(params.Get("curve1"), h1) ||
            !NapiToHandle(params.Get("curve2"), h2) ||
            !params.Get("radius").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "filletCurves", "Expected curve1, curve2, radius");
        }
        SmCurve* c1 = HandleTable::Instance().GetCurve(h1);
        SmCurve* c2 = HandleTable::Instance().GetCurve(h2);
        if (c1 == nullptr || c2 == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "filletCurves", "Curve handle is stale or invalid");
        }
        double radius = params.Get("radius").As<Napi::Number>().DoubleValue();
        bool trim = true;
        bool join = false;
        if (params.Has("trim") && params.Get("trim").IsBoolean()) {
            trim = params.Get("trim").As<Napi::Boolean>().Value();
        }
        if (params.Has("join") && params.Get("join").IsBoolean()) {
            join = params.Get("join").As<Napi::Boolean>().Value();
        }
        FilletCurvesOutput res;
        MappedError err;
        if (!FilletCurvesOp(c1, c2, radius, trim, join, res, err)) {
            return MakeErrorResult(env, err.code, "filletCurves", err.message, err.smStatus);
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("filletHandle", HandleToNapi(env, HandleTable::Instance().InsertCurve(res.filletCurve)));
        if (res.trimmedCurve1 != nullptr) {
            out.Set("trimmedHandle1", HandleToNapi(env, HandleTable::Instance().InsertCurve(res.trimmedCurve1)));
        }
        if (res.trimmedCurve2 != nullptr) {
            out.Set("trimmedHandle2", HandleToNapi(env, HandleTable::Instance().InsertCurve(res.trimmedCurve2)));
        }
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "filletCurves", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "filletCurves", "Unknown native exception");
    }
}

Napi::Value ProjectCurveToPlaneFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "projectCurveToPlane", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 planeOrigin, planeNormal;
        if (!NapiToHandle(params.Get("handle"), h) ||
            !NapiToVec3(params.Get("planeOrigin"), planeOrigin) ||
            !NapiToVec3(params.Get("planeNormal"), planeNormal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "projectCurveToPlane", "Expected handle, planeOrigin, planeNormal");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "projectCurveToPlane", "Curve handle is stale or invalid");
        }
        Vec3 dirVal;
        const Vec3* dirPtr = nullptr;
        if (params.Has("direction") && !params.Get("direction").IsUndefined() && !params.Get("direction").IsNull()) {
            if (NapiToVec3(params.Get("direction"), dirVal)) {
                dirPtr = &dirVal;
            }
        }
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!ProjectCurveToPlaneOp(curve, planeOrigin, planeNormal, dirPtr, outCurve, err)) {
            return MakeErrorResult(env, err.code, "projectCurveToPlane", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertCurve(outCurve);
        return MakeOkResult(env, HandleToNapi(env, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "projectCurveToPlane", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "projectCurveToPlane", "Unknown native exception");
    }
}

Napi::Value GetCurveControlPointsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "getCurveControlPoints", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h)) {
            return MakeErrorResult(env, "INVALID_INPUT", "getCurveControlPoints", "Expected handle");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getCurveControlPoints", "Curve handle is stale or invalid");
        }
        CurveControlPointsData data;
        MappedError err;
        if (!GetCurveControlPointsOp(curve, data, err)) {
            return MakeErrorResult(env, err.code, "getCurveControlPoints", err.message, err.smStatus);
        }
        Napi::Object out = Napi::Object::New(env);
        Napi::Array pts = Napi::Array::New(env, data.points.size());
        Napi::Array wts = Napi::Array::New(env, data.weights.size());
        for (size_t i = 0; i < data.points.size(); ++i) {
            pts.Set(static_cast<uint32_t>(i), Vec3ToNapi(env, data.points[i]));
            wts.Set(static_cast<uint32_t>(i), Napi::Number::New(env, data.weights[i]));
        }
        out.Set("points", pts);
        out.Set("weights", wts);
        out.Set("degree", Napi::Number::New(env, data.degree));
        out.Set("isRational", Napi::Boolean::New(env, data.isRational));
        out.Set("isClosed", Napi::Boolean::New(env, data.isClosed));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getCurveControlPoints", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getCurveControlPoints", "Unknown native exception");
    }
}

Napi::Value EditCurveControlPointsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "editCurveControlPoints", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("points").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "editCurveControlPoints", "Expected handle and points array");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "editCurveControlPoints", "Curve handle is stale or invalid");
        }
        Napi::Array arr = params.Get("points").As<Napi::Array>();
        std::vector<Vec3> pts;
        pts.reserve(arr.Length());
        for (uint32_t i = 0; i < arr.Length(); ++i) {
            Vec3 p;
            if (!NapiToVec3(arr.Get(i), p)) {
                return MakeErrorResult(env, "INVALID_INPUT", "editCurveControlPoints", "Invalid point in points array");
            }
            pts.push_back(p);
        }
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!EditCurveControlPointsOp(curve, pts, outCurve, err)) {
            return MakeErrorResult(env, err.code, "editCurveControlPoints", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertCurve(outCurve);
        return MakeOkResult(env, HandleToNapi(env, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "editCurveControlPoints", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "editCurveControlPoints", "Unknown native exception");
    }
}

Napi::Value ExtendShellFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "extendShell", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "extendShell", "Expected handle and distance");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "extendShell", "Brep handle is stale or invalid");
        }
        double distance = params.Get("distance").As<Napi::Number>().DoubleValue();
        uint32_t continuity = 1;
        if (params.Has("continuity") && params.Get("continuity").IsNumber()) {
            continuity = params.Get("continuity").As<Napi::Number>().Uint32Value();
        }
        SolidOpResult res;
        MappedError err;
        if (!ExtendShellOp(brep, distance, continuity, res, err)) {
            return MakeErrorResult(env, err.code, "extendShell", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "extendShell", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "extendShell", "Unknown native exception");
    }
}

Napi::Value DraftFacesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "draftFaces", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 neutralOrigin, pullDirection;
        if (!NapiToHandle(params.Get("handle"), h) ||
            !NapiToVec3(params.Get("neutralOrigin"), neutralOrigin) ||
            !NapiToVec3(params.Get("pullDirection"), pullDirection) ||
            !params.Get("angleRad").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "draftFaces", "Expected handle, neutralOrigin, pullDirection, angleRad");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "draftFaces", "Brep handle is stale or invalid");
        }
        std::vector<uint32_t> faceIds;
        if (params.Has("faceIds") && params.Get("faceIds").IsArray()) {
            Napi::Array arr = params.Get("faceIds").As<Napi::Array>();
            faceIds.reserve(arr.Length());
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) {
                    faceIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
                }
            }
        }
        double angleRad = params.Get("angleRad").As<Napi::Number>().DoubleValue();
        SolidOpResult res;
        MappedError err;
        if (!DraftFacesOp(brep, faceIds, neutralOrigin, pullDirection, angleRad, res, err)) {
            return MakeErrorResult(env, err.code, "draftFaces", err.message, err.smStatus, err.failingTopologyIds);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "draftFaces", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "draftFaces", "Unknown native exception");
    }
}

Napi::Value GetCurveCanonicalInfoFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "getCurveCanonicalInfo", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h)) {
            return MakeErrorResult(env, "INVALID_INPUT", "getCurveCanonicalInfo", "Expected handle");
        }
        CurveCanonicalInfoData data;
        MappedError err;
        bool ok = false;
        if (params.Has("edgeId") && params.Get("edgeId").IsNumber()) {
            SmBrep* brep = HandleTable::Instance().GetBrep(h);
            if (brep == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "getCurveCanonicalInfo", "Brep handle is stale or invalid");
            }
            uint32_t edgeId = params.Get("edgeId").As<Napi::Number>().Uint32Value();
            ok = GetEdgeCanonicalInfoOp(brep, edgeId, data, err);
        } else {
            SmCurve* curve = HandleTable::Instance().GetCurve(h);
            if (curve == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "getCurveCanonicalInfo", "Curve handle is stale or invalid");
            }
            ok = GetCurveCanonicalInfoOp(curve, false, 0.0, 0.0, data, err);
        }
        if (!ok) {
            return MakeErrorResult(env, err.code, "getCurveCanonicalInfo", err.message, err.smStatus, err.failingTopologyIds);
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("curveType", Napi::String::New(env, data.curveType));
        out.Set("isClosed", Napi::Boolean::New(env, data.isClosed));
        out.Set("isPlanar", Napi::Boolean::New(env, data.isPlanar));
        out.Set("length", Napi::Number::New(env, data.length));
        out.Set("startPoint", Vec3ToNapi(env, data.startPoint));
        out.Set("endPoint", Vec3ToNapi(env, data.endPoint));
        out.Set("midpoint", Vec3ToNapi(env, data.midpoint));
        if (data.hasCenter) {
            out.Set("center", Vec3ToNapi(env, data.center));
            out.Set("normal", Vec3ToNapi(env, data.normal));
            out.Set("xAxis", Vec3ToNapi(env, data.xAxis));
            out.Set("radius", Napi::Number::New(env, data.radius));
            out.Set("majorRadius", Napi::Number::New(env, data.majorRadius));
            out.Set("minorRadius", Napi::Number::New(env, data.minorRadius));
            out.Set("startAngleRad", Napi::Number::New(env, data.startAngleRad));
            out.Set("endAngleRad", Napi::Number::New(env, data.endAngleRad));
        }
        if (data.hasPlane) {
            out.Set("planeOrigin", Vec3ToNapi(env, data.planeOrigin));
            out.Set("planeNormal", Vec3ToNapi(env, data.planeNormal));
        }
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getCurveCanonicalInfo", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getCurveCanonicalInfo", "Unknown native exception");
    }
}

Napi::Value EvaluateCurveDerivativesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "evaluateCurveDerivatives", "Expected params object");
        }
        Napi::Object params = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(params.Get("handle"), h) || !params.Get("t").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "evaluateCurveDerivatives", "Expected handle and t");
        }
        double t = params.Get("t").As<Napi::Number>().DoubleValue();
        bool normalized = true;
        if (params.Has("normalized") && params.Get("normalized").IsBoolean()) {
            normalized = params.Get("normalized").As<Napi::Boolean>().Value();
        }
        CurveDerivativesData data;
        MappedError err;
        bool ok = false;
        if (params.Has("edgeId") && params.Get("edgeId").IsNumber()) {
            SmBrep* brep = HandleTable::Instance().GetBrep(h);
            if (brep == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "evaluateCurveDerivatives", "Brep handle is stale or invalid");
            }
            uint32_t edgeId = params.Get("edgeId").As<Napi::Number>().Uint32Value();
            ok = EvaluateEdgeDerivativesOp(brep, edgeId, t, normalized, data, err);
        } else {
            SmCurve* curve = HandleTable::Instance().GetCurve(h);
            if (curve == nullptr) {
                return MakeErrorResult(env, "INVALID_HANDLE", "evaluateCurveDerivatives", "Curve handle is stale or invalid");
            }
            ok = EvaluateCurveDerivativesOp(curve, t, normalized, false, 0.0, 0.0, data, err);
        }
        if (!ok) {
            return MakeErrorResult(env, err.code, "evaluateCurveDerivatives", err.message, err.smStatus, err.failingTopologyIds);
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("point", Vec3ToNapi(env, data.point));
        out.Set("firstDerivative", Vec3ToNapi(env, data.firstDerivative));
        out.Set("secondDerivative", Vec3ToNapi(env, data.secondDerivative));
        out.Set("tangent", Vec3ToNapi(env, data.tangent));
        out.Set("normal", Vec3ToNapi(env, data.normal));
        out.Set("curvature", Napi::Number::New(env, data.curvature));
        out.Set("parameter", Napi::Number::New(env, data.parameter));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "evaluateCurveDerivatives", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "evaluateCurveDerivatives", "Unknown native exception");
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
    exports.Set("imprintBrep", Napi::Function::New(env, ImprintBrepFn));
    exports.Set("mirrorHandle", Napi::Function::New(env, MirrorHandleFn));
    exports.Set("closestPointOnCurve", Napi::Function::New(env, ClosestPointOnCurveFn));
    exports.Set("closestPointOnFace", Napi::Function::New(env, ClosestPointOnFaceFn));
    exports.Set("intersectCurves", Napi::Function::New(env, IntersectCurvesFn));
    exports.Set("intersectCurveBrep", Napi::Function::New(env, IntersectCurveBrepFn));
    exports.Set("classifyPointInSolid", Napi::Function::New(env, ClassifyPointInSolidFn));
    exports.Set("serializeToSmb", Napi::Function::New(env, SerializeToSmbFn));
    exports.Set("deserializeFromSmb", Napi::Function::New(env, DeserializeFromSmbFn));
    exports.Set("createSpiral", Napi::Function::New(env, CreateSpiralFn));
    exports.Set("filletEdges", Napi::Function::New(env, FilletEdgesFn));
    exports.Set("chamferEdges", Napi::Function::New(env, ChamferEdgesFn));
    exports.Set("loftCurves", Napi::Function::New(env, LoftCurvesFn));
    exports.Set("pipeSweep", Napi::Function::New(env, PipeSweepFn));
    exports.Set("curveSweep", Napi::Function::New(env, CurveSweepFn));
    exports.Set("shellSolid", Napi::Function::New(env, ShellSolidFn));
    exports.Set("offsetBrep", Napi::Function::New(env, OffsetBrepFn));
    exports.Set("createPlanarRegion", Napi::Function::New(env, CreatePlanarRegionFn));
    exports.Set("removeFillet", Napi::Function::New(env, RemoveFilletFn));
    exports.Set("draftExtrude", Napi::Function::New(env, DraftExtrudeFn));
    exports.Set("pushPullPlanarFace", Napi::Function::New(env, PushPullPlanarFaceFn));
    exports.Set("extractEdgeCurve", Napi::Function::New(env, ExtractEdgeCurveFn));
    exports.Set("trimCurve", Napi::Function::New(env, TrimCurveFn));
    exports.Set("splitCurve", Napi::Function::New(env, SplitCurveFn));
    exports.Set("blendCurves", Napi::Function::New(env, BlendCurvesFn));
    exports.Set("filletCurves", Napi::Function::New(env, FilletCurvesFn));
    exports.Set("projectCurveToPlane", Napi::Function::New(env, ProjectCurveToPlaneFn));
    exports.Set("getCurveControlPoints", Napi::Function::New(env, GetCurveControlPointsFn));
    exports.Set("editCurveControlPoints", Napi::Function::New(env, EditCurveControlPointsFn));
    exports.Set("extendShell", Napi::Function::New(env, ExtendShellFn));
    exports.Set("draftFaces", Napi::Function::New(env, DraftFacesFn));
    exports.Set("getCurveCanonicalInfo", Napi::Function::New(env, GetCurveCanonicalInfoFn));
    exports.Set("evaluateCurveDerivatives", Napi::Function::New(env, EvaluateCurveDerivativesFn));
    return exports;
}

}  // namespace

NODE_API_MODULE(smlib, InitAddon)
