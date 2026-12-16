#include "crash_diagnostics.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <dbghelp.h>
#include <psapi.h>
#include <direct.h>
#elif defined(__APPLE__)
#include <execinfo.h>
#include <fcntl.h>
#include <mach/mach.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#else
#include <execinfo.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace crane::smlib {

namespace {

// Static zero-allocation flight recorder ring buffer.
NativeCallRecord gRingBuffer[kNativeCallRingCapacity] = {};
std::atomic<uint64_t> gNextSeq{1};

// Pre-resolved crash log path (never allocated in signal/exception handler).
char gCrashLogPath[1024] = {};
std::atomic<bool> gHandlersInstalled{false};
std::atomic<bool> gCrashInProgress{false};

uint64_t NowEpochMs() {
    using namespace std::chrono;
    return static_cast<uint64_t>(
        duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count());
}

uint64_t NowMonotonicUs() {
    using namespace std::chrono;
    return static_cast<uint64_t>(
        duration_cast<microseconds>(steady_clock::now().time_since_epoch()).count());
}

void CopyCString(char* dst, size_t dstSize, const char* src) {
    if (dstSize == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    size_t i = 0;
    for (; i + 1 < dstSize && src[i] != '\0'; ++i) {
        dst[i] = src[i];
    }
    dst[i] = '\0';
}

// Async-signal-safe formatting helpers (no malloc, no stdio).
size_t CStrLen(const char* s) {
    if (!s) return 0;
    size_t n = 0;
    while (s[n] != '\0') ++n;
    return n;
}

size_t FormatUInt64(uint64_t val, char* buf, size_t bufSize) {
    if (bufSize < 2) return 0;
    char tmp[32];
    size_t len = 0;
    if (val == 0) {
        tmp[len++] = '0';
    } else {
        while (val > 0 && len < sizeof(tmp)) {
            tmp[len++] = static_cast<char>('0' + (val % 10));
            val /= 10;
        }
    }
    size_t out = 0;
    while (len > 0 && out + 1 < bufSize) {
        buf[out++] = tmp[--len];
    }
    buf[out] = '\0';
    return out;
}

size_t FormatInt64(int64_t val, char* buf, size_t bufSize) {
    if (bufSize < 2) return 0;
    if (val < 0) {
        buf[0] = '-';
        uint64_t mag = static_cast<uint64_t>(-(val + 1)) + 1;
        return 1 + FormatUInt64(mag, buf + 1, bufSize - 1);
    }
    return FormatUInt64(static_cast<uint64_t>(val), buf, bufSize);
}

size_t FormatHex64(uint64_t val, char* buf, size_t bufSize) {
    static const char kHex[] = "0123456789ABCDEF";
    if (bufSize < 4) return 0;
    buf[0] = '0';
    buf[1] = 'x';
    char tmp[16];
    size_t len = 0;
    if (val == 0) {
        tmp[len++] = '0';
    } else {
        while (val > 0 && len < sizeof(tmp)) {
            tmp[len++] = kHex[val & 0xF];
            val >>= 4;
        }
    }
    size_t out = 2;
    while (len > 0 && out + 1 < bufSize) {
        buf[out++] = tmp[--len];
    }
    buf[out] = '\0';
    return out;
}

#if defined(_WIN32)

void WriteRaw(HANDLE hFile, const char* s) {
    if (hFile == INVALID_HANDLE_VALUE || !s) return;
    DWORD written = 0;
    WriteFile(hFile, s, static_cast<DWORD>(CStrLen(s)), &written, nullptr);
}

void WriteFlightRecorderWin(HANDLE hFile) {
    WriteRaw(hFile, "\n--- Flight Recorder (Recent N-API Calls, newest last) ---\n");
    uint64_t nextSeq = gNextSeq.load(std::memory_order_relaxed);
    if (nextSeq <= 1) {
        WriteRaw(hFile, "(no native calls recorded)\n");
        return;
    }
    uint64_t total = nextSeq - 1;
    uint64_t startSeq = (total > kNativeCallRingCapacity) ? (total - kNativeCallRingCapacity + 1) : 1;
    char numBuf[32];
    for (uint64_t s = startSeq; s <= total; ++s) {
        const NativeCallRecord& rec = gRingBuffer[s % kNativeCallRingCapacity];
        if (rec.seq != s) continue;
        WriteRaw(hFile, "  #");
        FormatUInt64(rec.seq, numBuf, sizeof(numBuf));
        WriteRaw(hFile, numBuf);
        WriteRaw(hFile, " op=");
        WriteRaw(hFile, rec.opName[0] ? rec.opName : "<unknown>");
        WriteRaw(hFile, " handle=");
        FormatInt64(rec.primaryHandleId, numBuf, sizeof(numBuf));
        WriteRaw(hFile, numBuf);
        WriteRaw(hFile, " status=");
        if (rec.statusCode == 0) {
            WriteRaw(hFile, "IN_FLIGHT");
        } else if (rec.statusCode == 1) {
            WriteRaw(hFile, "OK");
        } else {
            WriteRaw(hFile, "ERROR");
        }
        WriteRaw(hFile, " durationUs=");
        FormatUInt64(rec.durationUs, numBuf, sizeof(numBuf));
        WriteRaw(hFile, numBuf);
        WriteRaw(hFile, "\n");
    }
}

const char* ExceptionCodeName(DWORD code) {
    switch (code) {
        case EXCEPTION_ACCESS_VIOLATION: return "EXCEPTION_ACCESS_VIOLATION";
        case EXCEPTION_ARRAY_BOUNDS_EXCEEDED: return "EXCEPTION_ARRAY_BOUNDS_EXCEEDED";
        case EXCEPTION_FLT_DIVIDE_BY_ZERO: return "EXCEPTION_FLT_DIVIDE_BY_ZERO";
        case EXCEPTION_ILLEGAL_INSTRUCTION: return "EXCEPTION_ILLEGAL_INSTRUCTION";
        case EXCEPTION_INT_DIVIDE_BY_ZERO: return "EXCEPTION_INT_DIVIDE_BY_ZERO";
        case EXCEPTION_STACK_OVERFLOW: return "EXCEPTION_STACK_OVERFLOW";
        case EXCEPTION_IN_PAGE_ERROR: return "EXCEPTION_IN_PAGE_ERROR";
        default: return "UNKNOWN_EXCEPTION";
    }
}

LPTOP_LEVEL_EXCEPTION_FILTER gPrevExceptionFilter = nullptr;

LONG WINAPI CraneUnhandledExceptionFilter(EXCEPTION_POINTERS* ep) {
    if (gCrashInProgress.exchange(true)) {
        return EXCEPTION_CONTINUE_SEARCH;
    }

    if (gCrashLogPath[0] != '\0') {
        HANDLE hFile = CreateFileA(
            gCrashLogPath,
            GENERIC_WRITE,
            FILE_SHARE_READ,
            nullptr,
            CREATE_ALWAYS,
            FILE_ATTRIBUTE_NORMAL,
            nullptr);
        if (hFile != INVALID_HANDLE_VALUE) {
            char buf[256];
            WriteRaw(hFile, "=== CRANE3D NATIVE CRASH LOG (Windows) ===\n");
            if (ep && ep->ExceptionRecord) {
                DWORD code = ep->ExceptionRecord->ExceptionCode;
                std::snprintf(buf, sizeof(buf), "Exception Code : 0x%08lX (%s)\n",
                              static_cast<unsigned long>(code), ExceptionCodeName(code));
                WriteRaw(hFile, buf);
                std::snprintf(buf, sizeof(buf), "Exception Addr : 0x%p\n",
                              ep->ExceptionRecord->ExceptionAddress);
                WriteRaw(hFile, buf);
            }

            WriteRaw(hFile, "\n--- Native Stack Trace ---\n");
            HANDLE process = GetCurrentProcess();
            HANDLE thread = GetCurrentThread();
            SymSetOptions(SYMOPT_LOAD_LINES | SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS);
            if (SymInitialize(process, nullptr, TRUE) && ep && ep->ContextRecord) {
                CONTEXT ctx = *ep->ContextRecord;
                STACKFRAME64 frame = {};
                DWORD machineType = 0;
#if defined(_M_X64) || defined(__x86_64__)
                machineType = IMAGE_FILE_MACHINE_AMD64;
                frame.AddrPC.Offset = ctx.Rip;
                frame.AddrPC.Mode = AddrModeFlat;
                frame.AddrFrame.Offset = ctx.Rbp;
                frame.AddrFrame.Mode = AddrModeFlat;
                frame.AddrStack.Offset = ctx.Rsp;
                frame.AddrStack.Mode = AddrModeFlat;
#elif defined(_M_ARM64) || defined(__aarch64__)
                machineType = IMAGE_FILE_MACHINE_ARM64;
                frame.AddrPC.Offset = ctx.Pc;
                frame.AddrPC.Mode = AddrModeFlat;
                frame.AddrFrame.Offset = ctx.Fp;
                frame.AddrFrame.Mode = AddrModeFlat;
                frame.AddrStack.Offset = ctx.Sp;
                frame.AddrStack.Mode = AddrModeFlat;
#else
                machineType = IMAGE_FILE_MACHINE_I386;
                frame.AddrPC.Offset = ctx.Eip;
                frame.AddrPC.Mode = AddrModeFlat;
                frame.AddrFrame.Offset = ctx.Ebp;
                frame.AddrFrame.Mode = AddrModeFlat;
                frame.AddrStack.Offset = ctx.Esp;
                frame.AddrStack.Mode = AddrModeFlat;
#endif
                alignas(SYMBOL_INFO) char symStorage[sizeof(SYMBOL_INFO) + 256];
                SYMBOL_INFO* sym = reinterpret_cast<SYMBOL_INFO*>(symStorage);
                for (int i = 0; i < 32; ++i) {
                    if (!StackWalk64(machineType, process, thread, &frame, &ctx, nullptr,
                                     SymFunctionTableAccess64, SymGetModuleBase64, nullptr)) {
                        break;
                    }
                    if (frame.AddrPC.Offset == 0) break;

                    std::memset(symStorage, 0, sizeof(symStorage));
                    sym->SizeOfStruct = sizeof(SYMBOL_INFO);
                    sym->MaxNameLen = 255;

                    DWORD64 displacement = 0;
                    const char* funcName = "<unknown>";
                    if (SymFromAddr(process, frame.AddrPC.Offset, &displacement, sym)) {
                        funcName = sym->Name;
                    }

                    IMAGEHLP_LINE64 lineInfo = {};
                    lineInfo.SizeOfStruct = sizeof(IMAGEHLP_LINE64);
                    DWORD lineDisp = 0;
                    if (SymGetLineFromAddr64(process, frame.AddrPC.Offset, &lineDisp, &lineInfo)) {
                        std::snprintf(buf, sizeof(buf), "  #%02d %s (%s:%lu) [0x%llX]\n",
                                      i, funcName, lineInfo.FileName,
                                      static_cast<unsigned long>(lineInfo.LineNumber),
                                      static_cast<unsigned long long>(frame.AddrPC.Offset));
                    } else {
                        std::snprintf(buf, sizeof(buf), "  #%02d %s [0x%llX]\n",
                                      i, funcName,
                                      static_cast<unsigned long long>(frame.AddrPC.Offset));
                    }
                    WriteRaw(hFile, buf);
                }
                SymCleanup(process);
            } else {
                WriteRaw(hFile, "(SymInitialize failed or missing context)\n");
            }

            WriteFlightRecorderWin(hFile);
            FlushFileBuffers(hFile);
            CloseHandle(hFile);
        }
    }

    if (gPrevExceptionFilter) {
        return gPrevExceptionFilter(ep);
    }
    return EXCEPTION_CONTINUE_SEARCH;
}

#else  // POSIX (Linux / macOS)

alignas(16) uint8_t gAltSignalStack[65536];
struct sigaction gPrevSigActions[32] = {};

void WriteRawFd(int fd, const char* s) {
    if (fd < 0 || !s) return;
    size_t len = CStrLen(s);
    while (len > 0) {
        ssize_t n = ::write(fd, s, len);
        if (n <= 0) break;
        s += n;
        len -= static_cast<size_t>(n);
    }
}

const char* SignalName(int sig) {
    switch (sig) {
        case SIGSEGV: return "SIGSEGV";
        case SIGABRT: return "SIGABRT";
        case SIGBUS:  return "SIGBUS";
        case SIGFPE:  return "SIGFPE";
        case SIGILL:  return "SIGILL";
        default:      return "UNKNOWN_SIGNAL";
    }
}

void WriteFlightRecorderFd(int fd) {
    WriteRawFd(fd, "\n--- Flight Recorder (Recent N-API Calls, newest last) ---\n");
    uint64_t nextSeq = gNextSeq.load(std::memory_order_relaxed);
    if (nextSeq <= 1) {
        WriteRawFd(fd, "(no native calls recorded)\n");
        return;
    }
    uint64_t total = nextSeq - 1;
    uint64_t startSeq = (total > kNativeCallRingCapacity) ? (total - kNativeCallRingCapacity + 1) : 1;
    char numBuf[32];
    for (uint64_t s = startSeq; s <= total; ++s) {
        const NativeCallRecord& rec = gRingBuffer[s % kNativeCallRingCapacity];
        if (rec.seq != s) continue;
        WriteRawFd(fd, "  #");
        FormatUInt64(rec.seq, numBuf, sizeof(numBuf));
        WriteRawFd(fd, numBuf);
        WriteRawFd(fd, " op=");
        WriteRawFd(fd, rec.opName[0] ? rec.opName : "<unknown>");
        WriteRawFd(fd, " handle=");
        FormatInt64(rec.primaryHandleId, numBuf, sizeof(numBuf));
        WriteRawFd(fd, numBuf);
        WriteRawFd(fd, " status=");
        if (rec.statusCode == 0) {
            WriteRawFd(fd, "IN_FLIGHT");
        } else if (rec.statusCode == 1) {
            WriteRawFd(fd, "OK");
        } else {
            WriteRawFd(fd, "ERROR");
        }
        WriteRawFd(fd, " durationUs=");
        FormatUInt64(rec.durationUs, numBuf, sizeof(numBuf));
        WriteRawFd(fd, numBuf);
        WriteRawFd(fd, "\n");
    }
}

void CranePosixSignalHandler(int sig, siginfo_t* info, void* /*ucontext*/) {
    if (!gCrashInProgress.exchange(true)) {
        if (gCrashLogPath[0] != '\0') {
            int fd = ::open(gCrashLogPath, O_WRONLY | O_CREAT | O_TRUNC, 0644);
            if (fd >= 0) {
                char numBuf[32];
                WriteRawFd(fd, "=== CRANE3D NATIVE CRASH LOG (POSIX) ===\n");
                WriteRawFd(fd, "Signal       : ");
                FormatInt64(sig, numBuf, sizeof(numBuf));
                WriteRawFd(fd, numBuf);
                WriteRawFd(fd, " (");
                WriteRawFd(fd, SignalName(sig));
                WriteRawFd(fd, ")\n");

                if (info) {
                    WriteRawFd(fd, "Fault Addr   : ");
                    FormatHex64(reinterpret_cast<uintptr_t>(info->si_addr), numBuf, sizeof(numBuf));
                    WriteRawFd(fd, numBuf);
                    WriteRawFd(fd, "\n");
                }

                WriteRawFd(fd, "\n--- Native Stack Trace (Raw Frames) ---\n");
                void* frames[32];
                int count = ::backtrace(frames, 32);
                if (count > 0) {
                    ::backtrace_symbols_fd(frames, count, fd);
                } else {
                    WriteRawFd(fd, "(no frames captured)\n");
                }

                WriteFlightRecorderFd(fd);
                ::close(fd);
            }
        }
    }

    // Restore default / previous handler and re-raise so the OS terminates with the original signal.
    struct sigaction defAction = {};
    defAction.sa_handler = SIG_DFL;
    sigemptyset(&defAction.sa_mask);
    sigaction(sig, &defAction, nullptr);
    ::raise(sig);
}

#endif

void EnsureParentDir(const char* filePath) {
    if (!filePath || !filePath[0]) return;
    char dirBuf[1024];
    CopyCString(dirBuf, sizeof(dirBuf), filePath);
    char* lastSep = nullptr;
    for (char* p = dirBuf; *p != '\0'; ++p) {
        if (*p == '/' || *p == '\\') lastSep = p;
    }
    if (!lastSep) return;
    *lastSep = '\0';
    if (dirBuf[0] == '\0') return;
#if defined(_WIN32)
    _mkdir(dirBuf);
#else
    ::mkdir(dirBuf, 0755);
#endif
}

}  // namespace

void InitCrashDiagnostics(const char* overrideCrashLogPath) {
    if (overrideCrashLogPath && overrideCrashLogPath[0] != '\0') {
        CopyCString(gCrashLogPath, sizeof(gCrashLogPath), overrideCrashLogPath);
    } else {
        const char* sessionDir = std::getenv("CRANE3D_SESSION_DIR");
        if (sessionDir && sessionDir[0] != '\0') {
            std::snprintf(gCrashLogPath, sizeof(gCrashLogPath), "%s/native-crash.log", sessionDir);
        } else {
#if defined(_WIN32)
            const char* tmp = std::getenv("TEMP");
            if (!tmp || !tmp[0]) tmp = ".";
            std::snprintf(gCrashLogPath, sizeof(gCrashLogPath), "%s\\crane3d\\native-crash-%lu.log",
                          tmp, static_cast<unsigned long>(GetCurrentProcessId()));
#else
            const char* tmp = std::getenv("TMPDIR");
            if (!tmp || !tmp[0]) tmp = "/tmp";
            std::snprintf(gCrashLogPath, sizeof(gCrashLogPath), "%s/crane3d/native-crash-%ld.log",
                          tmp, static_cast<long>(::getpid()));
#endif
        }
    }

    EnsureParentDir(gCrashLogPath);

    if (gHandlersInstalled.exchange(true)) {
        return;
    }

#if defined(_WIN32)
    gPrevExceptionFilter = SetUnhandledExceptionFilter(CraneUnhandledExceptionFilter);
#else
    stack_t ss = {};
    ss.ss_sp = gAltSignalStack;
    ss.ss_size = sizeof(gAltSignalStack);
    ss.ss_flags = 0;
    ::sigaltstack(&ss, nullptr);

    struct sigaction sa = {};
    sa.sa_sigaction = CranePosixSignalHandler;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_SIGINFO | SA_ONSTACK;

    const int kSignals[] = {SIGSEGV, SIGABRT, SIGBUS, SIGFPE, SIGILL};
    for (int sig : kSignals) {
        if (sig >= 0 && sig < 32) {
            sigaction(sig, &sa, &gPrevSigActions[sig]);
        }
    }
#endif
}

const char* GetCrashLogPath() {
    return gCrashLogPath;
}

uint64_t BeginNativeCall(const char* opName, int64_t primaryHandleId, uint64_t* outStartUs) {
    uint64_t seq = gNextSeq.fetch_add(1, std::memory_order_relaxed);
    uint64_t startUs = NowMonotonicUs();
    if (outStartUs) *outStartUs = startUs;

    NativeCallRecord& rec = gRingBuffer[seq % kNativeCallRingCapacity];
    rec.seq = seq;
    rec.startTimeMs = NowEpochMs();
    rec.durationUs = 0;
    CopyCString(rec.opName, sizeof(rec.opName), opName);
    rec.primaryHandleId = primaryHandleId;
    rec.statusCode = 0;  // in-flight
    return seq;
}

void EndNativeCall(uint64_t seq, uint64_t startUs, int32_t statusCode) {
    uint64_t endUs = NowMonotonicUs();
    NativeCallRecord& rec = gRingBuffer[seq % kNativeCallRingCapacity];
    if (rec.seq == seq) {
        rec.durationUs = (endUs >= startUs) ? (endUs - startUs) : 0;
        rec.statusCode = statusCode;
    }
}

size_t GetRecentNativeCalls(NativeCallRecord* outBuffer, size_t maxCount) {
    if (!outBuffer || maxCount == 0) return 0;
    uint64_t nextSeq = gNextSeq.load(std::memory_order_relaxed);
    if (nextSeq <= 1) return 0;

    uint64_t total = nextSeq - 1;
    uint64_t available = (total > kNativeCallRingCapacity) ? kNativeCallRingCapacity : total;
    if (available > maxCount) available = maxCount;
    uint64_t startSeq = total - available + 1;

    size_t count = 0;
    for (uint64_t s = startSeq; s <= total && count < maxCount; ++s) {
        const NativeCallRecord& rec = gRingBuffer[s % kNativeCallRingCapacity];
        if (rec.seq == s) {
            outBuffer[count++] = rec;
        }
    }
    return count;
}

void ResetNativeCallHistory() {
    std::memset(gRingBuffer, 0, sizeof(gRingBuffer));
    gNextSeq.store(1, std::memory_order_relaxed);
}

ProcessMemoryStats GetProcessMemoryStats() {
    ProcessMemoryStats stats{0, 0, 0};

#if defined(_WIN32)
    PROCESS_MEMORY_COUNTERS_EX pmc = {};
    if (GetProcessMemoryInfo(GetCurrentProcess(),
                             reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&pmc),
                             sizeof(pmc))) {
        stats.rssBytes = static_cast<uint64_t>(pmc.WorkingSetSize);
        stats.privateBytes = static_cast<uint64_t>(pmc.PrivateUsage);
        stats.virtualBytes = static_cast<uint64_t>(pmc.PagefileUsage);
    }
#elif defined(__APPLE__)
    mach_task_basic_info_data_t info = {};
    mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
    if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO,
                  reinterpret_cast<task_info_t>(&info), &count) == KERN_SUCCESS) {
        stats.rssBytes = static_cast<uint64_t>(info.resident_size);
        stats.virtualBytes = static_cast<uint64_t>(info.virtual_size);
        stats.privateBytes = stats.rssBytes;
    }
#else
    FILE* f = std::fopen("/proc/self/statm", "r");
    if (f) {
        unsigned long sizePages = 0;
        unsigned long residentPages = 0;
        unsigned long sharedPages = 0;
        if (std::fscanf(f, "%lu %lu %lu", &sizePages, &residentPages, &sharedPages) >= 2) {
            long pageSize = ::sysconf(_SC_PAGESIZE);
            if (pageSize > 0) {
                uint64_t ps = static_cast<uint64_t>(pageSize);
                stats.virtualBytes = static_cast<uint64_t>(sizePages) * ps;
                stats.rssBytes = static_cast<uint64_t>(residentPages) * ps;
                uint64_t privPages = (residentPages > sharedPages) ? (residentPages - sharedPages) : 0;
                stats.privateBytes = privPages * ps;
            }
        }
        std::fclose(f);
    }
#endif

    return stats;
}

}  // namespace crane::smlib
