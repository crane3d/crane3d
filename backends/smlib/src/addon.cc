#include "common.h"
#include "error_mapper.h"
#include "handle_table.h"
#include "ops_primitives.h"
#include "ops_queries.h"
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
    return exports;
}

}  // namespace

NODE_API_MODULE(smlib, InitAddon)
