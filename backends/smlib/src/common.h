#pragma once

#include <array>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#ifdef CRANE_SMLIB_NAPI
#include <napi.h>
#endif

namespace crane::smlib {

enum class HandleKind : uint8_t {
    Brep = 1,
    Curve = 2,
    Surface = 3,
};

struct KernelHandle {
    uint32_t index = 0;
    uint32_t generation = 0;
    HandleKind kind = HandleKind::Brep;
};

using Vec3 = std::array<double, 3>;
using BoundingBox3 = std::array<double, 6>;

inline const char* HandleKindToString(HandleKind kind) {
    switch (kind) {
        case HandleKind::Brep:
            return "solid";
        case HandleKind::Curve:
            return "curve";
        case HandleKind::Surface:
            return "sheet";
        default:
            return "solid";
    }
}

inline HandleKind StringToHandleKind(const std::string& s) {
    if (s == "curve") return HandleKind::Curve;
    if (s == "sheet" || s == "region") return HandleKind::Brep;
    return HandleKind::Brep;
}

#ifdef CRANE_SMLIB_NAPI

// The only permitted ArrayBuffer constructor: V8 managed memory via copy.
// External ArrayBuffers are strictly forbidden due to Electron V8 Memory Cage.
inline Napi::ArrayBuffer CreateManagedBuffer(
    Napi::Env env,
    const void* src,
    size_t byteLength
) {
    auto buf = Napi::ArrayBuffer::New(env, byteLength);
    if (byteLength > 0 && src != nullptr) {
        std::memcpy(buf.Data(), src, byteLength);
    }
    return buf;
}

inline Napi::Object MakeErrorResult(
    Napi::Env env,
    const std::string& code,
    const std::string& operation,
    const std::string& message,
    int smStatus = 0,
    const std::vector<uint32_t>& failingTopoIds = {}
) {
    Napi::Object err = Napi::Object::New(env);
    err.Set("code", Napi::String::New(env, code));
    err.Set("operation", Napi::String::New(env, operation));
    err.Set("message", Napi::String::New(env, message));
    if (smStatus != 0) {
        err.Set("smStatus", Napi::Number::New(env, smStatus));
    }
    if (!failingTopoIds.empty()) {
        Napi::Array arr = Napi::Array::New(env, failingTopoIds.size());
        for (size_t i = 0; i < failingTopoIds.size(); ++i) {
            arr.Set(static_cast<uint32_t>(i), Napi::Number::New(env, failingTopoIds[i]));
        }
        err.Set("failingTopologyIds", arr);
    }
    Napi::Object res = Napi::Object::New(env);
    res.Set("ok", Napi::Boolean::New(env, false));
    res.Set("error", err);
    return res;
}

inline Napi::Object MakeOkResult(Napi::Env env, Napi::Value value) {
    Napi::Object res = Napi::Object::New(env);
    res.Set("ok", Napi::Boolean::New(env, true));
    res.Set("value", value);
    return res;
}

inline Napi::Object HandleToNapi(
    Napi::Env env,
    const KernelHandle& handle,
    const char* entityKind = nullptr
) {
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("id", Napi::Number::New(env, handle.index));
    obj.Set("generation", Napi::Number::New(env, handle.generation));
    obj.Set(
        "kind",
        Napi::String::New(
            env,
            entityKind != nullptr ? entityKind : HandleKindToString(handle.kind)
        )
    );
    return obj;
}

inline bool NapiToHandle(Napi::Value val, KernelHandle& out) {
    if (!val.IsObject()) return false;
    Napi::Object obj = val.As<Napi::Object>();
    if (!obj.Has("id") || !obj.Has("generation")) return false;
    Napi::Value idVal = obj.Get("id");
    Napi::Value genVal = obj.Get("generation");
    if (!idVal.IsNumber() || !genVal.IsNumber()) return false;
    out.index = idVal.As<Napi::Number>().Uint32Value();
    out.generation = genVal.As<Napi::Number>().Uint32Value();
    if (obj.Has("kind") && obj.Get("kind").IsString()) {
        out.kind = StringToHandleKind(obj.Get("kind").As<Napi::String>().Utf8Value());
    } else {
        out.kind = HandleKind::Brep;
    }
    return true;
}

inline bool NapiToVec3(Napi::Value val, Vec3& out) {
    if (!val.IsArray()) return false;
    Napi::Array arr = val.As<Napi::Array>();
    if (arr.Length() != 3) return false;
    for (uint32_t i = 0; i < 3; ++i) {
        Napi::Value elem = arr.Get(i);
        if (!elem.IsNumber()) return false;
        out[i] = elem.As<Napi::Number>().DoubleValue();
    }
    return true;
}

inline Napi::Array Vec3ToNapi(Napi::Env env, const Vec3& v) {
    Napi::Array arr = Napi::Array::New(env, 3);
    arr.Set(0u, Napi::Number::New(env, v[0]));
    arr.Set(1u, Napi::Number::New(env, v[1]));
    arr.Set(2u, Napi::Number::New(env, v[2]));
    return arr;
}

inline Napi::Array BoundingBoxToNapi(Napi::Env env, const BoundingBox3& b) {
    Napi::Array arr = Napi::Array::New(env, 6);
    for (uint32_t i = 0; i < 6; ++i) {
        arr.Set(i, Napi::Number::New(env, b[i]));
    }
    return arr;
}

#endif  // CRANE_SMLIB_NAPI

}  // namespace crane::smlib
