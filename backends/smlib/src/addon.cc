#include "common.h"
#include "crash_diagnostics.h"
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
        InitCrashDiagnostics();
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

Napi::Value GetProcessMemoryStatsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        ProcessMemoryStats stats = GetProcessMemoryStats();
        Napi::Object obj = Napi::Object::New(env);
        obj.Set("rssBytes", Napi::Number::New(env, static_cast<double>(stats.rssBytes)));
        obj.Set("privateBytes", Napi::Number::New(env, static_cast<double>(stats.privateBytes)));
        obj.Set("virtualBytes", Napi::Number::New(env, static_cast<double>(stats.virtualBytes)));
        return MakeOkResult(env, obj);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getProcessMemoryStats", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getProcessMemoryStats", "Unknown native exception");
    }
}

Napi::Value GetRecentNativeCallsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        NativeCallRecord records[kNativeCallRingCapacity];
        size_t count = GetRecentNativeCalls(records, kNativeCallRingCapacity);
        Napi::Array arr = Napi::Array::New(env, count);
        for (size_t i = 0; i < count; ++i) {
            const NativeCallRecord& rec = records[i];
            Napi::Object item = Napi::Object::New(env);
            item.Set("seq", Napi::Number::New(env, static_cast<double>(rec.seq)));
            item.Set("startTimeMs", Napi::Number::New(env, static_cast<double>(rec.startTimeMs)));
            item.Set("durationUs", Napi::Number::New(env, static_cast<double>(rec.durationUs)));
            item.Set("opName", Napi::String::New(env, rec.opName));
            item.Set("primaryHandleId", Napi::Number::New(env, static_cast<double>(rec.primaryHandleId)));
            item.Set("statusCode", Napi::Number::New(env, rec.statusCode));
            arr.Set(static_cast<uint32_t>(i), item);
        }
        return MakeOkResult(env, arr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getRecentNativeCalls", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getRecentNativeCalls", "Unknown native exception");
    }
}

int64_t ExtractPrimaryHandleId(const Napi::CallbackInfo& info) {
    if (info.Length() < 1 || !info[0].IsObject()) return -1;
    Napi::Object obj = info[0].As<Napi::Object>();
    Napi::Value idVal = obj.Get("id");
    if (idVal.IsNumber()) {
        return idVal.As<Napi::Number>().Int64Value();
    }
    const char* handleKeys[] = {"handle", "target", "profileHandle", "brepHandle", "curveHandle"};
    for (const char* key : handleKeys) {
        Napi::Value nested = obj.Get(key);
        if (nested.IsObject()) {
            Napi::Value nestedId = nested.As<Napi::Object>().Get("id");
            if (nestedId.IsNumber()) {
                return nestedId.As<Napi::Number>().Int64Value();
            }
        }
    }
    return -1;
}

template <Napi::Value (*Fn)(const Napi::CallbackInfo&)>
Napi::Value TracedEntry(const Napi::CallbackInfo& info) {
    const char* opName = static_cast<const char*>(info.Data());
    int64_t handleId = ExtractPrimaryHandleId(info);
    NativeCallScope scope(opName, handleId);
    Napi::Value res = Fn(info);
    if (info.Env().IsExceptionPending()) {
        scope.MarkError();
    } else if (res.IsObject()) {
        Napi::Value okVal = res.As<Napi::Object>().Get("ok");
        if (okVal.IsBoolean() && !okVal.As<Napi::Boolean>().Value()) {
            scope.MarkError();
        }
    }
    return res;
}

template <Napi::Value (*Fn)(const Napi::CallbackInfo&)>
void ExportTraced(Napi::Env env, Napi::Object& exports, const char* name) {
    exports.Set(
        name,
        Napi::Function::New(env, TracedEntry<Fn>, name, const_cast<void*>(static_cast<const void*>(name))));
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createBox", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSphere", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCylinder", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCone", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createTorus", "Unknown native exception");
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
            if (opts.Has("maxEdgeLength") && opts.Get("maxEdgeLength").IsNumber()) {
                cfg.hasMaxEdgeLength = true;
                cfg.maxEdgeLength = opts.Get("maxEdgeLength").As<Napi::Number>().DoubleValue();
            }
            if (opts.Has("maxAspectRatio") && opts.Get("maxAspectRatio").IsNumber()) {
                cfg.hasMaxAspectRatio = true;
                cfg.maxAspectRatio = opts.Get("maxAspectRatio").As<Napi::Number>().DoubleValue();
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
    } catch (...) {
        return MakeErrorResult(env, "TESSELLATION_FAILED", "tessellate", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "computeMassProperties", "Unknown native exception");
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
        SmCurve* curve = (brep == nullptr) ? HandleTable::Instance().GetCurve(handle) : nullptr;
        if (brep == nullptr && curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getBoundingBox", "Handle is stale or disposed");
        }
        BoundingBox3 box;
        MappedError err;
        bool ok = (brep != nullptr) ? GetBoundingBox(brep, box, err) : GetCurveBoundingBox(curve, box, err);
        if (!ok) {
            return MakeErrorResult(env, err.code, "getBoundingBox", err.message, err.smStatus);
        }
        return MakeOkResult(env, BoundingBoxToNapi(env, box));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getBoundingBox", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getBoundingBox", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getFaceInfo", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getEdgeInfo", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "cloneHandle", "Unknown native exception");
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
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "transformHandle", "Unknown native exception");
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
        Napi::TypedArray ta = info[0].As<Napi::TypedArray>();
        Napi::ArrayBuffer ab = ta.ArrayBuffer();
        const size_t byteLength = ta.ByteLength();
        const uint8_t* rawPtr = (byteLength > 0 && ab.Data() != nullptr)
            ? static_cast<const uint8_t*>(ab.Data()) + ta.ByteOffset()
            : nullptr;
        if (rawPtr == nullptr || byteLength == 0) {
            return MakeErrorResult(env, "INVALID_INPUT", "deserializeFromSmb", "Empty or detached buffer");
        }
        SmBrep* brep = nullptr;
        MappedError err;
        if (!DeserializeBrepFromSmb(rawPtr, byteLength, brep, err)) {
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


// ============================================================================
// Phase 0-3 Zero-Three.js Migration N-API Exports
// ============================================================================

Napi::Value IntersectLinesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectLines", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 oA, dA, oB, dB;
        if (!NapiToVec3(p.Get("originA"), oA) || !NapiToVec3(p.Get("dirA"), dA) ||
            !NapiToVec3(p.Get("originB"), oB) || !NapiToVec3(p.Get("dirB"), dB)) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectLines", "Expected originA, dirA, originB, dirB");
        }
        double tol = (p.Has("tolerance") && p.Get("tolerance").IsNumber())
            ? p.Get("tolerance").As<Napi::Number>().DoubleValue() : 1e-6;
        bool hasHit = false;
        LineIntersectionData hit;
        MappedError err;
        if (!IntersectLinesOp(oA, dA, oB, dB, tol, hasHit, hit, err)) {
            return MakeErrorResult(env, err.code, "intersectLines", err.message, err.smStatus);
        }
        if (!hasHit) {
            return MakeOkResult(env, env.Null());
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("point", Vec3ToNapi(env, hit.point));
        out.Set("tA", Napi::Number::New(env, hit.tA));
        out.Set("tB", Napi::Number::New(env, hit.tB));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectLines", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectLines", "Unknown native exception");
    }
}

Napi::Value IntersectLineCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectLineCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 origin, direction;
        KernelHandle curveH{};
        if (!NapiToVec3(p.Get("origin"), origin) || !NapiToVec3(p.Get("direction"), direction) ||
            !NapiToHandle(p.Get("curveHandle"), curveH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectLineCurve", "Expected origin, direction, curveHandle");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(curveH);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "intersectLineCurve", "Curve handle is stale or invalid");
        }
        double tol = (p.Has("tolerance") && p.Get("tolerance").IsNumber())
            ? p.Get("tolerance").As<Napi::Number>().DoubleValue() : 1e-5;
        std::vector<LineCurveIntersectionData> hits;
        MappedError err;
        if (!IntersectLineCurveOp(origin, direction, curve, tol, hits, err)) {
            return MakeErrorResult(env, err.code, "intersectLineCurve", err.message, err.smStatus);
        }
        Napi::Array arr = Napi::Array::New(env, hits.size());
        for (size_t i = 0; i < hits.size(); ++i) {
            Napi::Object item = Napi::Object::New(env);
            item.Set("point", Vec3ToNapi(env, hits[i].point));
            item.Set("tLine", Napi::Number::New(env, hits[i].tLine));
            item.Set("tCurve", Napi::Number::New(env, hits[i].tCurve));
            arr.Set(static_cast<uint32_t>(i), item);
        }
        return MakeOkResult(env, arr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectLineCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectLineCurve", "Unknown native exception");
    }
}

Napi::Value IntersectPlanesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectPlanes", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 oA, nA, oB, nB;
        if (!NapiToVec3(p.Get("originA"), oA) || !NapiToVec3(p.Get("normalA"), nA) ||
            !NapiToVec3(p.Get("originB"), oB) || !NapiToVec3(p.Get("normalB"), nB)) {
            return MakeErrorResult(env, "INVALID_INPUT", "intersectPlanes", "Expected originA, normalA, originB, normalB");
        }
        double tol = (p.Has("tolerance") && p.Get("tolerance").IsNumber())
            ? p.Get("tolerance").As<Napi::Number>().DoubleValue() : 1e-6;
        bool hasHit = false;
        PlaneIntersectionData line;
        MappedError err;
        if (!IntersectPlanesOp(oA, nA, oB, nB, tol, hasHit, line, err)) {
            return MakeErrorResult(env, err.code, "intersectPlanes", err.message, err.smStatus);
        }
        if (!hasHit) {
            return MakeOkResult(env, env.Null());
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("origin", Vec3ToNapi(env, line.origin));
        out.Set("direction", Vec3ToNapi(env, line.direction));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectPlanes", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "intersectPlanes", "Unknown native exception");
    }
}

Napi::Value ClassifyBrepAgainstPlaneFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "classifyBrepAgainstPlane", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 origin, normal;
        if (!NapiToHandle(p.Get("handle"), h) ||
            !NapiToVec3(p.Get("planeOrigin"), origin) ||
            !NapiToVec3(p.Get("planeNormal"), normal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "classifyBrepAgainstPlane", "Expected handle, planeOrigin, planeNormal");
        }
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        if (brep == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "classifyBrepAgainstPlane", "Brep handle is stale or invalid");
        }
        double tol = (p.Has("tolerance") && p.Get("tolerance").IsNumber())
            ? p.Get("tolerance").As<Napi::Number>().DoubleValue() : 1e-5;
        std::string cls;
        MappedError err;
        if (!ClassifyBrepAgainstPlaneOp(brep, origin, normal, tol, cls, err)) {
            return MakeErrorResult(env, err.code, "classifyBrepAgainstPlane", err.message, err.smStatus);
        }
        return MakeOkResult(env, Napi::String::New(env, cls));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "classifyBrepAgainstPlane", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "classifyBrepAgainstPlane", "Unknown native exception");
    }
}

Napi::Value GetCombinedBoundingBoxFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "getCombinedBoundingBox", "Expected handles array");
        }
        Napi::Array arr = info[0].As<Napi::Array>();
        std::vector<const SmBrep*> breps;
        std::vector<const SmCurve*> curves;
        for (uint32_t i = 0; i < arr.Length(); ++i) {
            KernelHandle h{};
            if (!NapiToHandle(arr.Get(i), h)) continue;
            if (SmBrep* b = HandleTable::Instance().GetBrep(h)) {
                breps.push_back(b);
            } else if (SmCurve* c = HandleTable::Instance().GetCurve(h)) {
                curves.push_back(c);
            }
        }
        BoundingBox3 box;
        Vec3 center, size;
        MappedError err;
        if (!GetCombinedBoundingBoxOp(breps, curves, box, center, size, err)) {
            return MakeErrorResult(env, err.code, "getCombinedBoundingBox", err.message, err.smStatus);
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("min", Vec3ToNapi(env, Vec3{box[0], box[1], box[2]}));
        out.Set("max", Vec3ToNapi(env, Vec3{box[3], box[4], box[5]}));
        out.Set("center", Vec3ToNapi(env, center));
        out.Set("size", Vec3ToNapi(env, size));
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getCombinedBoundingBox", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getCombinedBoundingBox", "Unknown native exception");
    }
}

Napi::Value CreateCircle3PtFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCircle3Pt", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 p1, p2, p3;
        if (!NapiToVec3(p.Get("p1"), p1) || !NapiToVec3(p.Get("p2"), p2) || !NapiToVec3(p.Get("p3"), p3)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCircle3Pt", "Expected p1, p2, p3");
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateCircle3PtCurve(p1, p2, p3, curve, err)) {
            return MakeErrorResult(env, err.code, "createCircle3Pt", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCircle3Pt", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCircle3Pt", "Unknown native exception");
    }
}

Napi::Value CreateCircle2PtFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCircle2Pt", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 p1, p2, normal;
        if (!NapiToVec3(p.Get("p1"), p1) || !NapiToVec3(p.Get("p2"), p2) || !NapiToVec3(p.Get("normal"), normal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCircle2Pt", "Expected p1, p2, normal");
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateCircle2PtCurve(p1, p2, normal, curve, err)) {
            return MakeErrorResult(env, err.code, "createCircle2Pt", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCircle2Pt", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCircle2Pt", "Unknown native exception");
    }
}

Napi::Value CreateArcCenterStartEndFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createArcCenterStartEnd", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, start, end, normalHint;
        if (!NapiToVec3(p.Get("center"), center) || !NapiToVec3(p.Get("start"), start) || !NapiToVec3(p.Get("end"), end)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createArcCenterStartEnd", "Expected center, start, end");
        }
        const Vec3* pHint = nullptr;
        if (p.Has("normalHint") && !p.Get("normalHint").IsUndefined() && !p.Get("normalHint").IsNull()) {
            if (NapiToVec3(p.Get("normalHint"), normalHint)) pHint = &normalHint;
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateArcCenterStartEndCurve(center, start, end, pHint, curve, err)) {
            return MakeErrorResult(env, err.code, "createArcCenterStartEnd", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createArcCenterStartEnd", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createArcCenterStartEnd", "Unknown native exception");
    }
}

Napi::Value CreateEllipseFromPointsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createEllipseFromPoints", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, majorPt, minorPt;
        if (!NapiToVec3(p.Get("center"), center) || !NapiToVec3(p.Get("majorPoint"), majorPt) || !NapiToVec3(p.Get("minorPoint"), minorPt)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createEllipseFromPoints", "Expected center, majorPoint, minorPoint");
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateEllipseFromPointsCurve(center, majorPt, minorPt, curve, err)) {
            return MakeErrorResult(env, err.code, "createEllipseFromPoints", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createEllipseFromPoints", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createEllipseFromPoints", "Unknown native exception");
    }
}

Napi::Value CreateRectangle3PtFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createRectangle3Pt", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 p1, p2, p3;
        if (!NapiToVec3(p.Get("p1"), p1) || !NapiToVec3(p.Get("p2"), p2) || !NapiToVec3(p.Get("p3"), p3)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createRectangle3Pt", "Expected p1, p2, p3");
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateRectangle3PtCurve(p1, p2, p3, curve, err)) {
            return MakeErrorResult(env, err.code, "createRectangle3Pt", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createRectangle3Pt", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createRectangle3Pt", "Unknown native exception");
    }
}

Napi::Value CreateRectangleFromCornersFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createRectangleFromCorners", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 c1, c2, normal, upHint;
        if (!NapiToVec3(p.Get("corner1"), c1) || !NapiToVec3(p.Get("corner2"), c2) || !NapiToVec3(p.Get("planeNormal"), normal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createRectangleFromCorners", "Expected corner1, corner2, planeNormal");
        }
        const Vec3* pUp = nullptr;
        if (p.Has("upHint") && !p.Get("upHint").IsUndefined() && !p.Get("upHint").IsNull()) {
            if (NapiToVec3(p.Get("upHint"), upHint)) pUp = &upHint;
        }
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateRectangleFromCornersCurve(c1, c2, normal, pUp, curve, err)) {
            return MakeErrorResult(env, err.code, "createRectangleFromCorners", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createRectangleFromCorners", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createRectangleFromCorners", "Unknown native exception");
    }
}

Napi::Value CreatePolygonFromCenterPointFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createPolygonFromCenterPoint", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 center, vertexPt, normal;
        if (!NapiToVec3(p.Get("center"), center) || !NapiToVec3(p.Get("vertexPoint"), vertexPt) ||
            !NapiToVec3(p.Get("normal"), normal) || !p.Get("sides").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createPolygonFromCenterPoint", "Expected center, vertexPoint, normal, sides");
        }
        uint32_t sides = p.Get("sides").As<Napi::Number>().Uint32Value();
        bool inscribed = !(p.Has("inscribed") && p.Get("inscribed").IsBoolean()) || p.Get("inscribed").As<Napi::Boolean>().Value();
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreatePolygonFromCenterPointCurve(center, vertexPt, normal, sides, inscribed, curve, err)) {
            return MakeErrorResult(env, err.code, "createPolygonFromCenterPoint", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createPolygonFromCenterPoint", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createPolygonFromCenterPoint", "Unknown native exception");
    }
}

Napi::Value CreateSpiralFromPointsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSpiralFromPoints", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 aStart, aEnd, startPt;
        if (!NapiToVec3(p.Get("axisStart"), aStart) || !NapiToVec3(p.Get("axisEnd"), aEnd) ||
            !NapiToVec3(p.Get("startPoint"), startPt) || !p.Get("turns").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSpiralFromPoints", "Expected axisStart, axisEnd, startPoint, turns");
        }
        double turns = p.Get("turns").As<Napi::Number>().DoubleValue();
        double taper = (p.Has("taperAngleRad") && p.Get("taperAngleRad").IsNumber())
            ? p.Get("taperAngleRad").As<Napi::Number>().DoubleValue() : 0.0;
        SmCurve* curve = nullptr;
        MappedError err;
        if (!CreateSpiralFromPointsCurve(aStart, aEnd, startPt, turns, taper, curve, err)) {
            return MakeErrorResult(env, err.code, "createSpiralFromPoints", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(curve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSpiralFromPoints", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSpiralFromPoints", "Unknown native exception");
    }
}

Napi::Value GetContourCornerInfoFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1) {
            return MakeErrorResult(env, "INVALID_INPUT", "getContourCornerInfo", "Expected curve handle");
        }
        KernelHandle h{};
        if (!NapiToHandle(info[0], h)) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getContourCornerInfo", "Malformed handle");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "getContourCornerInfo", "Curve handle is stale or invalid");
        }
        std::vector<ContourCornerInfoData> corners;
        MappedError err;
        if (!GetContourCornerInfoOp(curve, corners, err)) {
            return MakeErrorResult(env, err.code, "getContourCornerInfo", err.message, err.smStatus);
        }
        Napi::Array out = Napi::Array::New(env, corners.size());
        for (size_t i = 0; i < corners.size(); ++i) {
            Napi::Object obj = Napi::Object::New(env);
            obj.Set("origin", Vec3ToNapi(env, corners[i].origin));
            obj.Set("bisector", Vec3ToNapi(env, corners[i].bisector));
            obj.Set("axis", Vec3ToNapi(env, corners[i].axis));
            obj.Set("angleRad", Napi::Number::New(env, corners[i].angleRad));
            obj.Set("maxRadius", Napi::Number::New(env, corners[i].maxRadius));
            out.Set(static_cast<uint32_t>(i), obj);
        }
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getContourCornerInfo", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "getContourCornerInfo", "Unknown native exception");
    }
}

Napi::Value FilletContourVerticesFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "filletContourVertices", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(p.Get("handle"), h) || !p.Get("vertexRadii").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "filletContourVertices", "Expected handle and vertexRadii");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "filletContourVertices", "Curve handle is stale or invalid");
        }
        Napi::Array arr = p.Get("vertexRadii").As<Napi::Array>();
        std::vector<ContourVertexRadius> vr;
        vr.reserve(arr.Length());
        for (uint32_t i = 0; i < arr.Length(); ++i) {
            if (!arr.Get(i).IsObject()) continue;
            Napi::Object item = arr.Get(i).As<Napi::Object>();
            if (item.Get("vertexIndex").IsNumber() && item.Get("radius").IsNumber()) {
                vr.push_back({
                    item.Get("vertexIndex").As<Napi::Number>().Uint32Value(),
                    item.Get("radius").As<Napi::Number>().DoubleValue()
                });
            }
        }
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!FilletContourVerticesOp(curve, vr, outCurve, err)) {
            return MakeErrorResult(env, err.code, "filletContourVertices", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(outCurve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "filletContourVertices", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "filletContourVertices", "Unknown native exception");
    }
}

Napi::Value OffsetContourSegmentFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "offsetContourSegment", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(p.Get("handle"), h) || !p.Get("segmentIndex").IsNumber() || !p.Get("distance").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "offsetContourSegment", "Expected handle, segmentIndex, distance");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "offsetContourSegment", "Curve handle is stale or invalid");
        }
        uint32_t segIdx = p.Get("segmentIndex").As<Napi::Number>().Uint32Value();
        double dist = p.Get("distance").As<Napi::Number>().DoubleValue();
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!OffsetContourSegmentOp(curve, segIdx, dist, outCurve, err)) {
            return MakeErrorResult(env, err.code, "offsetContourSegment", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(outCurve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "offsetContourSegment", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "offsetContourSegment", "Unknown native exception");
    }
}

Napi::Value TransformCurveControlPointsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "transformCurveControlPoints", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        if (!NapiToHandle(p.Get("handle"), h) || !p.Get("indices").IsArray()) {
            return MakeErrorResult(env, "INVALID_INPUT", "transformCurveControlPoints", "Expected handle and indices");
        }
        SmCurve* curve = HandleTable::Instance().GetCurve(h);
        if (curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "transformCurveControlPoints", "Curve handle is stale or invalid");
        }
        Napi::Array idxArr = p.Get("indices").As<Napi::Array>();
        std::vector<uint32_t> indices;
        indices.reserve(idxArr.Length());
        for (uint32_t i = 0; i < idxArr.Length(); ++i) {
            if (idxArr.Get(i).IsNumber()) indices.push_back(idxArr.Get(i).As<Napi::Number>().Uint32Value());
        }
        std::array<double, 16> mat4{
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            0, 0, 0, 1
        };
        if (p.Has("mat4") && p.Get("mat4").IsArray()) {
            Napi::Array m = p.Get("mat4").As<Napi::Array>();
            if (m.Length() == 16) {
                for (uint32_t i = 0; i < 16; ++i) mat4[i] = m.Get(i).As<Napi::Number>().DoubleValue();
            }
        } else if (p.Has("delta")) {
            Vec3 delta;
            if (NapiToVec3(p.Get("delta"), delta)) {
                mat4 = MakeTranslationMat4(delta);
            }
        } else if (p.Has("pivot") && p.Has("axis") && p.Has("angleRad")) {
            Vec3 pivot, axis;
            if (NapiToVec3(p.Get("pivot"), pivot) && NapiToVec3(p.Get("axis"), axis) && p.Get("angleRad").IsNumber()) {
                mat4 = MakeRotationAxisMat4(pivot, axis, p.Get("angleRad").As<Napi::Number>().DoubleValue());
            }
        } else if (p.Has("pivot") && p.Has("scale")) {
            Vec3 pivot, sc;
            if (NapiToVec3(p.Get("pivot"), pivot) && NapiToVec3(p.Get("scale"), sc)) {
                mat4 = MakeScaleMat4(pivot, sc);
            }
        }
        SmCurve* outCurve = nullptr;
        MappedError err;
        if (!TransformCurveControlPointsOp(curve, indices, mat4, outCurve, err)) {
            return MakeErrorResult(env, err.code, "transformCurveControlPoints", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(outCurve), "curve"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "transformCurveControlPoints", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "transformCurveControlPoints", "Unknown native exception");
    }
}

Napi::Value CreateBoxFromCornersFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createBoxFromCorners", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 p1, p2, p3, p4;
        if (!NapiToVec3(p.Get("p1"), p1) || !NapiToVec3(p.Get("p2"), p2) ||
            !NapiToVec3(p.Get("p3"), p3) || !NapiToVec3(p.Get("p4"), p4)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createBoxFromCorners", "Expected p1, p2, p3, p4");
        }
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateBoxFromCornersBrep(p1, p2, p3, p4, brep, err)) {
            return MakeErrorResult(env, err.code, "createBoxFromCorners", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertBrep(brep), "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createBoxFromCorners", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createBoxFromCorners", "Unknown native exception");
    }
}

Napi::Value CreateCylinderFromPointsFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCylinderFromPoints", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        Vec3 baseCenter, radiusPoint, heightPoint;
        if (!NapiToVec3(p.Get("baseCenter"), baseCenter) ||
            !NapiToVec3(p.Get("radiusPoint"), radiusPoint) ||
            !NapiToVec3(p.Get("heightPoint"), heightPoint)) {
            return MakeErrorResult(env, "INVALID_INPUT", "createCylinderFromPoints", "Expected baseCenter, radiusPoint, heightPoint");
        }
        SmBrep* brep = nullptr;
        MappedError err;
        if (!CreateCylinderFromPointsBrep(baseCenter, radiusPoint, heightPoint, brep, err)) {
            return MakeErrorResult(env, err.code, "createCylinderFromPoints", err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertBrep(brep), "solid"));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCylinderFromPoints", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createCylinderFromPoints", "Unknown native exception");
    }
}

Napi::Value CutBrepByCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "cutBrepByCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH{}, curveH{};
        if (!NapiToHandle(p.Get("targetHandle"), targetH) || !NapiToHandle(p.Get("curveHandle"), curveH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "cutBrepByCurve", "Expected targetHandle and curveHandle");
        }
        SmBrep* target = HandleTable::Instance().GetBrep(targetH);
        SmCurve* curve = HandleTable::Instance().GetCurve(curveH);
        if (target == nullptr || curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "cutBrepByCurve", "Invalid target or curve handle");
        }
        Vec3 dirHint;
        const Vec3* pDir = nullptr;
        if (p.Has("extrudeDirHint") && !p.Get("extrudeDirHint").IsUndefined() && !p.Get("extrudeDirHint").IsNull()) {
            if (NapiToVec3(p.Get("extrudeDirHint"), dirHint)) pDir = &dirHint;
        }
        bool keepBoth = !(p.Has("keepBoth") && p.Get("keepBoth").IsBoolean()) || p.Get("keepBoth").As<Napi::Boolean>().Value();
        std::vector<SolidOpResult> results;
        MappedError err;
        if (!CutBrepByCurveOp(target, curve, pDir, keepBoth, results, err)) {
            return MakeErrorResult(env, err.code, "cutBrepByCurve", err.message, err.smStatus);
        }
        Napi::Array out = Napi::Array::New(env, results.size());
        for (size_t i = 0; i < results.size(); ++i) {
            KernelHandle outH = HandleTable::Instance().InsertBrep(results[i].brep);
            out.Set(static_cast<uint32_t>(i), SolidOpResultToNapi(env, results[i], outH));
        }
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "cutBrepByCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "cutBrepByCurve", "Unknown native exception");
    }
}

Napi::Value ImprintBrepByPlaneFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "imprintBrepByPlane", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH{};
        Vec3 origin, normal;
        if (!NapiToHandle(p.Get("targetHandle"), targetH) ||
            !NapiToVec3(p.Get("planeOrigin"), origin) ||
            !NapiToVec3(p.Get("planeNormal"), normal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "imprintBrepByPlane", "Expected targetHandle, planeOrigin, planeNormal");
        }
        SmBrep* target = HandleTable::Instance().GetBrep(targetH);
        if (target == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "imprintBrepByPlane", "Invalid target handle");
        }
        std::vector<uint32_t> faceIds;
        if (p.Has("faceIds") && p.Get("faceIds").IsArray()) {
            Napi::Array arr = p.Get("faceIds").As<Napi::Array>();
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) faceIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
            }
        }
        SolidOpResult res;
        MappedError err;
        if (!ImprintBrepByPlaneOp(target, faceIds, origin, normal, res, err)) {
            return MakeErrorResult(env, err.code, "imprintBrepByPlane", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "imprintBrepByPlane", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "imprintBrepByPlane", "Unknown native exception");
    }
}

Napi::Value ImprintBrepByCurveFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "imprintBrepByCurve", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH{}, curveH{};
        if (!NapiToHandle(p.Get("targetHandle"), targetH) || !NapiToHandle(p.Get("curveHandle"), curveH)) {
            return MakeErrorResult(env, "INVALID_INPUT", "imprintBrepByCurve", "Expected targetHandle, curveHandle");
        }
        SmBrep* target = HandleTable::Instance().GetBrep(targetH);
        SmCurve* curve = HandleTable::Instance().GetCurve(curveH);
        if (target == nullptr || curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "imprintBrepByCurve", "Invalid target or curve handle");
        }
        std::vector<uint32_t> faceIds;
        if (p.Has("faceIds") && p.Get("faceIds").IsArray()) {
            Napi::Array arr = p.Get("faceIds").As<Napi::Array>();
            for (uint32_t i = 0; i < arr.Length(); ++i) {
                if (arr.Get(i).IsNumber()) faceIds.push_back(arr.Get(i).As<Napi::Number>().Uint32Value());
            }
        }
        Vec3 dir;
        const Vec3* pDir = nullptr;
        if (p.Has("direction") && !p.Get("direction").IsUndefined() && !p.Get("direction").IsNull()) {
            if (NapiToVec3(p.Get("direction"), dir)) pDir = &dir;
        }
        SolidOpResult res;
        MappedError err;
        if (!ImprintBrepByCurveOp(target, faceIds, curve, pDir, res, err)) {
            return MakeErrorResult(env, err.code, "imprintBrepByCurve", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "imprintBrepByCurve", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "imprintBrepByCurve", "Unknown native exception");
    }
}

Napi::Value CreateSlotOnFaceFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSlotOnFace", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle targetH{};
        Vec3 p1, p2;
        if (!NapiToHandle(p.Get("targetHandle"), targetH) || !p.Get("faceId").IsNumber() ||
            !NapiToVec3(p.Get("p1"), p1) || !NapiToVec3(p.Get("p2"), p2) ||
            !p.Get("width").IsNumber() || !p.Get("depth").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "createSlotOnFace", "Expected targetHandle, faceId, p1, p2, width, depth");
        }
        SmBrep* target = HandleTable::Instance().GetBrep(targetH);
        if (target == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "createSlotOnFace", "Invalid target handle");
        }
        uint32_t faceId = p.Get("faceId").As<Napi::Number>().Uint32Value();
        double width = p.Get("width").As<Napi::Number>().DoubleValue();
        double depth = p.Get("depth").As<Napi::Number>().DoubleValue();
        double floorRadius = (p.Has("floorRadius") && p.Get("floorRadius").IsNumber())
            ? p.Get("floorRadius").As<Napi::Number>().DoubleValue() : 0.0;
        double tailAngleRad = (p.Has("tailAngleRad") && p.Get("tailAngleRad").IsNumber())
            ? p.Get("tailAngleRad").As<Napi::Number>().DoubleValue() : 0.0;
        SolidOpResult res;
        MappedError err;
        if (!CreateSlotOnFaceOp(target, faceId, p1, p2, width, depth, floorRadius, tailAngleRad, res, err)) {
            return MakeErrorResult(env, err.code, "createSlotOnFace", err.message, err.smStatus);
        }
        KernelHandle outH = HandleTable::Instance().InsertBrep(res.brep);
        return MakeOkResult(env, SolidOpResultToNapi(env, res, outH));
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSlotOnFace", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "createSlotOnFace", "Unknown native exception");
    }
}

Napi::Value SymmetryMirrorSolidFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "symmetryMirrorSolid", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 origin, normal;
        if (!NapiToHandle(p.Get("handle"), h) ||
            !NapiToVec3(p.Get("planeOrigin"), origin) ||
            !NapiToVec3(p.Get("planeNormal"), normal)) {
            return MakeErrorResult(env, "INVALID_INPUT", "symmetryMirrorSolid", "Expected handle, planeOrigin, planeNormal");
        }
        SmBrep* source = HandleTable::Instance().GetBrep(h);
        if (source == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "symmetryMirrorSolid", "Invalid handle");
        }
        double offset = (p.Has("offset") && p.Get("offset").IsNumber())
            ? p.Get("offset").As<Napi::Number>().DoubleValue() : 0.0;
        bool clipHalfSpace = p.Has("clipHalfSpace") && p.Get("clipHalfSpace").IsBoolean() && p.Get("clipHalfSpace").As<Napi::Boolean>().Value();
        bool unionResult = p.Has("unionResult") && p.Get("unionResult").IsBoolean() && p.Get("unionResult").As<Napi::Boolean>().Value();
        std::vector<SolidOpResult> results;
        MappedError err;
        if (!SymmetryMirrorSolidOp(source, origin, normal, offset, clipHalfSpace, unionResult, results, err)) {
            return MakeErrorResult(env, err.code, "symmetryMirrorSolid", err.message, err.smStatus);
        }
        Napi::Array out = Napi::Array::New(env, results.size());
        for (size_t i = 0; i < results.size(); ++i) {
            KernelHandle outH = HandleTable::Instance().InsertBrep(results[i].brep);
            out.Set(static_cast<uint32_t>(i), SolidOpResultToNapi(env, results[i], outH));
        }
        return MakeOkResult(env, out);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "symmetryMirrorSolid", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "symmetryMirrorSolid", "Unknown native exception");
    }
}

// Helper to apply a 4x4 transform matrix to either a brep or curve handle
static Napi::Value ApplyMat4ToHandle(Napi::Env env, const KernelHandle& h, const std::array<double, 16>& mat4, const char* opName) {
    SmBrep* brep = HandleTable::Instance().GetBrep(h);
    SmCurve* curve = (brep == nullptr) ? HandleTable::Instance().GetCurve(h) : nullptr;
    if (brep == nullptr && curve == nullptr) {
        return MakeErrorResult(env, "INVALID_HANDLE", opName, "Handle is stale or disposed");
    }
    MappedError err;
    if (brep != nullptr) {
        SmBrep* transformed = nullptr;
        if (!TransformBrep(brep, mat4, transformed, err)) {
            return MakeErrorResult(env, err.code, opName, err.message, err.smStatus);
        }
        return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertBrep(transformed), "solid"));
    }
    SmCurve* transformedCurve = nullptr;
    if (!TransformCurve(curve, mat4, transformedCurve, err)) {
        return MakeErrorResult(env, err.code, opName, err.message, err.smStatus);
    }
    return MakeOkResult(env, HandleToNapi(env, HandleTable::Instance().InsertCurve(transformedCurve), "curve"));
}

Napi::Value TranslateHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "translateHandle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 delta;
        if (!NapiToHandle(p.Get("handle"), h) || !NapiToVec3(p.Get("delta"), delta)) {
            return MakeErrorResult(env, "INVALID_INPUT", "translateHandle", "Expected handle and delta");
        }
        return ApplyMat4ToHandle(env, h, MakeTranslationMat4(delta), "translateHandle");
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "translateHandle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "translateHandle", "Unknown native exception");
    }
}

Napi::Value RotateHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "rotateHandle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 pivot, axis;
        if (!NapiToHandle(p.Get("handle"), h) || !NapiToVec3(p.Get("pivot"), pivot) ||
            !NapiToVec3(p.Get("axis"), axis) || !p.Get("angleRad").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "rotateHandle", "Expected handle, pivot, axis, angleRad");
        }
        double angleRad = p.Get("angleRad").As<Napi::Number>().DoubleValue();
        return ApplyMat4ToHandle(env, h, MakeRotationAxisMat4(pivot, axis, angleRad), "rotateHandle");
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "rotateHandle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "rotateHandle", "Unknown native exception");
    }
}

Napi::Value ScaleHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "scaleHandle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 pivot, scale;
        if (!NapiToHandle(p.Get("handle"), h) || !NapiToVec3(p.Get("pivot"), pivot) || !NapiToVec3(p.Get("scale"), scale)) {
            return MakeErrorResult(env, "INVALID_INPUT", "scaleHandle", "Expected handle, pivot, scale");
        }
        return ApplyMat4ToHandle(env, h, MakeScaleMat4(pivot, scale), "scaleHandle");
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "scaleHandle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "scaleHandle", "Unknown native exception");
    }
}

Napi::Value PlaceHandleFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "placeHandle", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 fromOrigin, fromX, fromZ, toOrigin, toX, toZ;
        if (!NapiToHandle(p.Get("handle"), h) ||
            !NapiToVec3(p.Get("fromOrigin"), fromOrigin) || !NapiToVec3(p.Get("fromX"), fromX) || !NapiToVec3(p.Get("fromZ"), fromZ) ||
            !NapiToVec3(p.Get("toOrigin"), toOrigin) || !NapiToVec3(p.Get("toX"), toX) || !NapiToVec3(p.Get("toZ"), toZ)) {
            return MakeErrorResult(env, "INVALID_INPUT", "placeHandle", "Expected handle and source/target frame vectors");
        }
        double scale = (p.Has("scale") && p.Get("scale").IsNumber()) ? p.Get("scale").As<Napi::Number>().DoubleValue() : 1.0;
        bool flip = p.Has("flip") && p.Get("flip").IsBoolean() && p.Get("flip").As<Napi::Boolean>().Value();
        double offset = (p.Has("offset") && p.Get("offset").IsNumber()) ? p.Get("offset").As<Napi::Number>().DoubleValue() : 0.0;
        double angleRad = (p.Has("angleRad") && p.Get("angleRad").IsNumber()) ? p.Get("angleRad").As<Napi::Number>().DoubleValue() : 0.0;
        auto mat4 = MakePlaceMat4(fromOrigin, fromX, fromZ, toOrigin, toX, toZ, scale, flip, offset, angleRad);
        return ApplyMat4ToHandle(env, h, mat4, "placeHandle");
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "placeHandle", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "placeHandle", "Unknown native exception");
    }
}

Napi::Value ArrayLinearFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "arrayLinear", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 step1, step2{0, 0, 0};
        if (!NapiToHandle(p.Get("handle"), h) || !NapiToVec3(p.Get("step1"), step1) || !p.Get("count1").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "arrayLinear", "Expected handle, step1, count1");
        }
        uint32_t count1 = p.Get("count1").As<Napi::Number>().Uint32Value();
        uint32_t count2 = (p.Has("count2") && p.Get("count2").IsNumber()) ? p.Get("count2").As<Napi::Number>().Uint32Value() : 1;
        if (p.Has("step2") && !p.Get("step2").IsUndefined() && !p.Get("step2").IsNull()) {
            NapiToVec3(p.Get("step2"), step2);
        }
        bool includeSource = p.Has("includeSource") && p.Get("includeSource").IsBoolean() && p.Get("includeSource").As<Napi::Boolean>().Value();
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        SmCurve* curve = (brep == nullptr) ? HandleTable::Instance().GetCurve(h) : nullptr;
        if (brep == nullptr && curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "arrayLinear", "Handle is stale or disposed");
        }
        std::vector<Napi::Value> outHandles;
        for (uint32_t i = 0; i < count1; ++i) {
            for (uint32_t j = 0; j < count2; ++j) {
                if (i == 0 && j == 0 && !includeSource) continue;
                Vec3 delta{
                    step1[0] * i + step2[0] * j,
                    step1[1] * i + step2[1] * j,
                    step1[2] * i + step2[2] * j
                };
                auto mat4 = MakeTranslationMat4(delta);
                MappedError err;
                if (brep != nullptr) {
                    SmBrep* outB = nullptr;
                    if (!TransformBrep(brep, mat4, outB, err)) {
                        return MakeErrorResult(env, err.code, "arrayLinear", err.message, err.smStatus);
                    }
                    outHandles.push_back(HandleToNapi(env, HandleTable::Instance().InsertBrep(outB), "solid"));
                } else {
                    SmCurve* outC = nullptr;
                    if (!TransformCurve(curve, mat4, outC, err)) {
                        return MakeErrorResult(env, err.code, "arrayLinear", err.message, err.smStatus);
                    }
                    outHandles.push_back(HandleToNapi(env, HandleTable::Instance().InsertCurve(outC), "curve"));
                }
            }
        }
        Napi::Array outArr = Napi::Array::New(env, outHandles.size());
        for (size_t k = 0; k < outHandles.size(); ++k) outArr.Set(static_cast<uint32_t>(k), outHandles[k]);
        return MakeOkResult(env, outArr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "arrayLinear", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "arrayLinear", "Unknown native exception");
    }
}

Napi::Value ArrayRadialFn(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    try {
        if (info.Length() < 1 || !info[0].IsObject()) {
            return MakeErrorResult(env, "INVALID_INPUT", "arrayRadial", "Expected params object");
        }
        Napi::Object p = info[0].As<Napi::Object>();
        KernelHandle h{};
        Vec3 center, axis;
        if (!NapiToHandle(p.Get("handle"), h) || !NapiToVec3(p.Get("center"), center) ||
            !NapiToVec3(p.Get("axis"), axis) || !p.Get("stepAngleRad").IsNumber() || !p.Get("count").IsNumber()) {
            return MakeErrorResult(env, "INVALID_INPUT", "arrayRadial", "Expected handle, center, axis, stepAngleRad, count");
        }
        double stepAngle = p.Get("stepAngleRad").As<Napi::Number>().DoubleValue();
        uint32_t count = p.Get("count").As<Napi::Number>().Uint32Value();
        bool includeSource = p.Has("includeSource") && p.Get("includeSource").IsBoolean() && p.Get("includeSource").As<Napi::Boolean>().Value();
        SmBrep* brep = HandleTable::Instance().GetBrep(h);
        SmCurve* curve = (brep == nullptr) ? HandleTable::Instance().GetCurve(h) : nullptr;
        if (brep == nullptr && curve == nullptr) {
            return MakeErrorResult(env, "INVALID_HANDLE", "arrayRadial", "Handle is stale or disposed");
        }
        std::vector<Napi::Value> outHandles;
        for (uint32_t i = 0; i < count; ++i) {
            if (i == 0 && !includeSource) continue;
            auto mat4 = MakeRotationAxisMat4(center, axis, stepAngle * static_cast<double>(i));
            MappedError err;
            if (brep != nullptr) {
                SmBrep* outB = nullptr;
                if (!TransformBrep(brep, mat4, outB, err)) {
                    return MakeErrorResult(env, err.code, "arrayRadial", err.message, err.smStatus);
                }
                outHandles.push_back(HandleToNapi(env, HandleTable::Instance().InsertBrep(outB), "solid"));
            } else {
                SmCurve* outC = nullptr;
                if (!TransformCurve(curve, mat4, outC, err)) {
                    return MakeErrorResult(env, err.code, "arrayRadial", err.message, err.smStatus);
                }
                outHandles.push_back(HandleToNapi(env, HandleTable::Instance().InsertCurve(outC), "curve"));
            }
        }
        Napi::Array outArr = Napi::Array::New(env, outHandles.size());
        for (size_t k = 0; k < outHandles.size(); ++k) outArr.Set(static_cast<uint32_t>(k), outHandles[k]);
        return MakeOkResult(env, outArr);
    } catch (const std::exception& ex) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "arrayRadial", ex.what());
    } catch (...) {
        return MakeErrorResult(env, "INTERNAL_ERROR", "arrayRadial", "Unknown native exception");
    }
}

Napi::Object InitAddon(Napi::Env env, Napi::Object exports) {
    InitCrashDiagnostics();
    ExportTraced<InitContext>(env, exports, "initContext");
    ExportTraced<DisposeHandle>(env, exports, "disposeHandle");
    ExportTraced<DisposeAll>(env, exports, "disposeAll");
    ExportTraced<GetHandleStats>(env, exports, "getHandleStats");
    exports.Set("getProcessMemoryStats", Napi::Function::New(env, GetProcessMemoryStatsFn));
    exports.Set("getRecentNativeCalls", Napi::Function::New(env, GetRecentNativeCallsFn));
    ExportTraced<CreateBox>(env, exports, "createBox");
    ExportTraced<CreateSphere>(env, exports, "createSphere");
    ExportTraced<CreateCylinder>(env, exports, "createCylinder");
    ExportTraced<CreateCone>(env, exports, "createCone");
    ExportTraced<CreateTorus>(env, exports, "createTorus");
    ExportTraced<Tessellate>(env, exports, "tessellate");
    ExportTraced<ComputeMassPropertiesFn>(env, exports, "computeMassProperties");
    ExportTraced<GetBoundingBoxFn>(env, exports, "getBoundingBox");
    ExportTraced<GetFaceInfoFn>(env, exports, "getFaceInfo");
    ExportTraced<GetEdgeInfoFn>(env, exports, "getEdgeInfo");
    ExportTraced<CloneHandleFn>(env, exports, "cloneHandle");
    ExportTraced<TransformHandleFn>(env, exports, "transformHandle");
    ExportTraced<CreateLineFn>(env, exports, "createLine");
    ExportTraced<CreateArcFn>(env, exports, "createArc");
    ExportTraced<CreateArc3PtFn>(env, exports, "createArc3Pt");
    ExportTraced<CreateCircleFn>(env, exports, "createCircle");
    ExportTraced<CreateEllipseFn>(env, exports, "createEllipse");
    ExportTraced<CreateRectangleFn>(env, exports, "createRectangle");
    ExportTraced<CreatePolygonFn>(env, exports, "createPolygon");
    ExportTraced<CreateInterpolatedSplineFn>(env, exports, "createInterpolatedSpline");
    ExportTraced<OffsetCurveFn>(env, exports, "offsetCurve");
    ExportTraced<ProjectCurveOntoBrepFn>(env, exports, "projectCurveOntoBrep");
    ExportTraced<JoinCurvesFn>(env, exports, "joinCurves");
    ExportTraced<SampleCurveFn>(env, exports, "sampleCurve");
    ExportTraced<EvaluateCurveFn>(env, exports, "evaluateCurve");
    ExportTraced<ExtrudeFn>(env, exports, "extrude");
    ExportTraced<RevolveFn>(env, exports, "revolve");
    ExportTraced<BooleanUnionFn>(env, exports, "booleanUnion");
    ExportTraced<BooleanSubtractFn>(env, exports, "booleanSubtract");
    ExportTraced<BooleanIntersectFn>(env, exports, "booleanIntersect");
    ExportTraced<CutBrepFn>(env, exports, "cutBrep");
    ExportTraced<ImprintBrepFn>(env, exports, "imprintBrep");
    ExportTraced<MirrorHandleFn>(env, exports, "mirrorHandle");
    ExportTraced<ClosestPointOnCurveFn>(env, exports, "closestPointOnCurve");
    ExportTraced<ClosestPointOnFaceFn>(env, exports, "closestPointOnFace");
    ExportTraced<IntersectCurvesFn>(env, exports, "intersectCurves");
    ExportTraced<IntersectCurveBrepFn>(env, exports, "intersectCurveBrep");
    ExportTraced<ClassifyPointInSolidFn>(env, exports, "classifyPointInSolid");
    ExportTraced<SerializeToSmbFn>(env, exports, "serializeToSmb");
    ExportTraced<DeserializeFromSmbFn>(env, exports, "deserializeFromSmb");
    ExportTraced<CreateSpiralFn>(env, exports, "createSpiral");
    ExportTraced<FilletEdgesFn>(env, exports, "filletEdges");
    ExportTraced<ChamferEdgesFn>(env, exports, "chamferEdges");
    ExportTraced<LoftCurvesFn>(env, exports, "loftCurves");
    ExportTraced<PipeSweepFn>(env, exports, "pipeSweep");
    ExportTraced<CurveSweepFn>(env, exports, "curveSweep");
    ExportTraced<ShellSolidFn>(env, exports, "shellSolid");
    ExportTraced<OffsetBrepFn>(env, exports, "offsetBrep");
    ExportTraced<CreatePlanarRegionFn>(env, exports, "createPlanarRegion");
    ExportTraced<RemoveFilletFn>(env, exports, "removeFillet");
    ExportTraced<DraftExtrudeFn>(env, exports, "draftExtrude");
    ExportTraced<PushPullPlanarFaceFn>(env, exports, "pushPullPlanarFace");
    ExportTraced<ExtractEdgeCurveFn>(env, exports, "extractEdgeCurve");
    ExportTraced<TrimCurveFn>(env, exports, "trimCurve");
    ExportTraced<SplitCurveFn>(env, exports, "splitCurve");
    ExportTraced<BlendCurvesFn>(env, exports, "blendCurves");
    ExportTraced<FilletCurvesFn>(env, exports, "filletCurves");
    ExportTraced<ProjectCurveToPlaneFn>(env, exports, "projectCurveToPlane");
    ExportTraced<GetCurveControlPointsFn>(env, exports, "getCurveControlPoints");
    ExportTraced<EditCurveControlPointsFn>(env, exports, "editCurveControlPoints");
    ExportTraced<ExtendShellFn>(env, exports, "extendShell");
    ExportTraced<DraftFacesFn>(env, exports, "draftFaces");
    ExportTraced<GetCurveCanonicalInfoFn>(env, exports, "getCurveCanonicalInfo");
    ExportTraced<EvaluateCurveDerivativesFn>(env, exports, "evaluateCurveDerivatives");
    ExportTraced<IntersectLinesFn>(env, exports, "intersectLines");
    ExportTraced<IntersectLineCurveFn>(env, exports, "intersectLineCurve");
    ExportTraced<IntersectPlanesFn>(env, exports, "intersectPlanes");
    ExportTraced<ClassifyBrepAgainstPlaneFn>(env, exports, "classifyBrepAgainstPlane");
    ExportTraced<GetCombinedBoundingBoxFn>(env, exports, "getCombinedBoundingBox");
    ExportTraced<CreateCircle3PtFn>(env, exports, "createCircle3Pt");
    ExportTraced<CreateCircle2PtFn>(env, exports, "createCircle2Pt");
    ExportTraced<CreateArcCenterStartEndFn>(env, exports, "createArcCenterStartEnd");
    ExportTraced<CreateEllipseFromPointsFn>(env, exports, "createEllipseFromPoints");
    ExportTraced<CreateRectangle3PtFn>(env, exports, "createRectangle3Pt");
    ExportTraced<CreateRectangleFromCornersFn>(env, exports, "createRectangleFromCorners");
    ExportTraced<CreatePolygonFromCenterPointFn>(env, exports, "createPolygonFromCenterPoint");
    ExportTraced<CreateSpiralFromPointsFn>(env, exports, "createSpiralFromPoints");
    ExportTraced<GetContourCornerInfoFn>(env, exports, "getContourCornerInfo");
    ExportTraced<FilletContourVerticesFn>(env, exports, "filletContourVertices");
    ExportTraced<OffsetContourSegmentFn>(env, exports, "offsetContourSegment");
    ExportTraced<TransformCurveControlPointsFn>(env, exports, "transformCurveControlPoints");
    ExportTraced<CreateBoxFromCornersFn>(env, exports, "createBoxFromCorners");
    ExportTraced<CreateCylinderFromPointsFn>(env, exports, "createCylinderFromPoints");
    ExportTraced<CutBrepByCurveFn>(env, exports, "cutBrepByCurve");
    ExportTraced<ImprintBrepByPlaneFn>(env, exports, "imprintBrepByPlane");
    ExportTraced<ImprintBrepByCurveFn>(env, exports, "imprintBrepByCurve");
    ExportTraced<CreateSlotOnFaceFn>(env, exports, "createSlotOnFace");
    ExportTraced<SymmetryMirrorSolidFn>(env, exports, "symmetryMirrorSolid");
    ExportTraced<TranslateHandleFn>(env, exports, "translateHandle");
    ExportTraced<RotateHandleFn>(env, exports, "rotateHandle");
    ExportTraced<ScaleHandleFn>(env, exports, "scaleHandle");
    ExportTraced<PlaceHandleFn>(env, exports, "placeHandle");
    ExportTraced<ArrayLinearFn>(env, exports, "arrayLinear");
    ExportTraced<ArrayRadialFn>(env, exports, "arrayRadial");
    return exports;
}

}  // namespace

NODE_API_MODULE(smlib, InitAddon)
