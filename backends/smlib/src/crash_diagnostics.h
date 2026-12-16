#pragma once

#include <cstddef>
#include <cstdint>

namespace crane::smlib {

static constexpr size_t kNativeCallRingCapacity = 64;

struct NativeCallRecord {
    uint64_t seq;
    uint64_t startTimeMs;
    uint64_t durationUs;
    char opName[48];
    int64_t primaryHandleId;  // -1 if no handle
    int32_t statusCode;       // 0 = in-flight, 1 = ok, -1 = error
};

struct ProcessMemoryStats {
    uint64_t rssBytes;
    uint64_t privateBytes;
    uint64_t virtualBytes;
};

// Initializes cross-platform native crash handler and resolves native-crash.log path
// from CRANE3D_SESSION_DIR (or overrideCrashLogPath if provided).
void InitCrashDiagnostics(const char* overrideCrashLogPath = nullptr);

// Returns the currently configured native-crash.log path.
const char* GetCrashLogPath();

// Flight recorder low-level API (zero dynamic allocation).
uint64_t BeginNativeCall(const char* opName, int64_t primaryHandleId, uint64_t* outStartUs);
void EndNativeCall(uint64_t seq, uint64_t startUs, int32_t statusCode);

// Copies up to maxCount recent records (oldest -> newest) into outBuffer.
// Returns the number of records copied.
size_t GetRecentNativeCalls(NativeCallRecord* outBuffer, size_t maxCount);

// Resets the ring buffer (for unit tests).
void ResetNativeCallHistory();

// Cross-platform process memory query (RSS, private, virtual bytes).
ProcessMemoryStats GetProcessMemoryStats();

// Lightweight RAII guard for tracing N-API calls into the 64-slot ring buffer.
class NativeCallScope {
public:
    explicit NativeCallScope(const char* opName, int64_t primaryHandleId = -1)
        : startUs_(0), statusCode_(1) {
        seq_ = BeginNativeCall(opName, primaryHandleId, &startUs_);
    }

    ~NativeCallScope() {
        EndNativeCall(seq_, startUs_, statusCode_);
    }

    NativeCallScope(const NativeCallScope&) = delete;
    NativeCallScope& operator=(const NativeCallScope&) = delete;

    void MarkOk() { statusCode_ = 1; }
    void MarkError() { statusCode_ = -1; }

private:
    uint64_t seq_;
    uint64_t startUs_;
    int32_t statusCode_;
};

}  // namespace crane::smlib
