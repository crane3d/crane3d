#include "ops_io.h"

#include "ownership_guard.h"
#include "topology_id.h"

#include <SmApiImportExport.h>
#include <SmBrep.h>

#include <atomic>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>

namespace crane::smlib {

namespace {

constexpr char kEnvelopeMagic[4] = {'C', 'S', 'M', 'B'};
constexpr uint32_t kEnvelopeVersion = 1;

std::atomic<uint64_t> gTempFileCounter{1};

struct ScopedTempFile {
    std::filesystem::path path;

    explicit ScopedTempFile(const std::string& suffix) {
        auto dir = std::filesystem::temp_directory_path();
        uint64_t seq = gTempFileCounter.fetch_add(1, std::memory_order_relaxed);
        path = dir / ("crane_smlib_" + std::to_string(seq) + suffix);
    }

    ~ScopedTempFile() {
        std::error_code ec;
        std::filesystem::remove(path, ec);
    }
};

void AppendU32(std::vector<uint8_t>& buf, uint32_t val) {
    uint8_t b[4];
    std::memcpy(b, &val, 4);
    buf.insert(buf.end(), b, b + 4);
}

bool ReadU32(const uint8_t* data, size_t len, size_t& offset, uint32_t& outVal) {
    if (offset + 4 > len) return false;
    std::memcpy(&outVal, data + offset, 4);
    offset += 4;
    return true;
}

}  // namespace

bool SerializeBrepToSmb(
    const SmBrep* brep,
    std::vector<uint8_t>& outBytes,
    MappedError& outError
) {
    if (brep == nullptr) {
        outError = {"INVALID_HANDLE", "serializeToSmb: invalid brep handle", 0};
        return false;
    }

    ScopedTempFile temp(".smb");
    std::string pathStr = temp.path.string();

    SmApiStatus status = SmApiWriteBrepToFile(brep, pathStr.c_str(), FALSE);
    if (status != SM_SUCCESS) {
        outError = {"IO_ERROR", "serializeToSmb: SmApiWriteBrepToFile failed", static_cast<int>(status)};
        return false;
    }

    std::ifstream in(temp.path, std::ios::binary | std::ios::ate);
    if (!in.is_open()) {
        outError = {"IO_ERROR", "serializeToSmb: failed to read serialized temp file", 0};
        return false;
    }
    const std::streamsize smbSize = in.tellg();
    if (smbSize <= 0) {
        outError = {"IO_ERROR", "serializeToSmb: serialized .smb file is empty", 0};
        return false;
    }
    in.seekg(0, std::ios::beg);

    std::vector<uint8_t> smbBytes(static_cast<size_t>(smbSize));
    if (!in.read(reinterpret_cast<char*>(smbBytes.data()), smbSize)) {
        outError = {"IO_ERROR", "serializeToSmb: failed to read .smb bytes", 0};
        return false;
    }
    in.close();

    TopologyIdTable table = ExportTopologyIdTable(brep);

    outBytes.clear();
    outBytes.reserve(
        4 + 4 + 4 + smbBytes.size() +
        4 * (3 + table.faceIds.size() + table.edgeIds.size() + table.vertexIds.size())
    );

    outBytes.insert(outBytes.end(), kEnvelopeMagic, kEnvelopeMagic + 4);
    AppendU32(outBytes, kEnvelopeVersion);
    AppendU32(outBytes, static_cast<uint32_t>(smbBytes.size()));
    outBytes.insert(outBytes.end(), smbBytes.begin(), smbBytes.end());

    AppendU32(outBytes, static_cast<uint32_t>(table.faceIds.size()));
    for (uint32_t id : table.faceIds) AppendU32(outBytes, id);

    AppendU32(outBytes, static_cast<uint32_t>(table.edgeIds.size()));
    for (uint32_t id : table.edgeIds) AppendU32(outBytes, id);

    AppendU32(outBytes, static_cast<uint32_t>(table.vertexIds.size()));
    for (uint32_t id : table.vertexIds) AppendU32(outBytes, id);

    return true;
}

bool DeserializeBrepFromSmb(
    const uint8_t* data,
    size_t length,
    SmBrep*& outBrep,
    MappedError& outError
) {
    outBrep = nullptr;
    if (data == nullptr || length == 0) {
        outError = {"INVALID_INPUT", "deserializeFromSmb: empty buffer", 0};
        return false;
    }

    const uint8_t* smbPtr = data;
    size_t smbLen = length;
    bool hasTable = false;
    TopologyIdTable table;

    // Check for "CSMB" v1 envelope
    if (length >= 12 && std::memcmp(data, kEnvelopeMagic, 4) == 0) {
        size_t offset = 4;
        uint32_t version = 0;
        uint32_t payloadSize = 0;
        if (!ReadU32(data, length, offset, version) || version != kEnvelopeVersion) {
            outError = {"IO_ERROR", "deserializeFromSmb: unsupported CSMB envelope version", 0};
            return false;
        }
        if (!ReadU32(data, length, offset, payloadSize) || offset + payloadSize > length) {
            outError = {"IO_ERROR", "deserializeFromSmb: truncated CSMB payload", 0};
            return false;
        }
        smbPtr = data + offset;
        smbLen = payloadSize;
        offset += payloadSize;

        uint32_t fCount = 0, eCount = 0, vCount = 0;
        if (ReadU32(data, length, offset, fCount)) {
            table.faceIds.resize(fCount);
            bool ok = true;
            for (uint32_t i = 0; i < fCount && ok; ++i) ok = ReadU32(data, length, offset, table.faceIds[i]);
            if (ok && ReadU32(data, length, offset, eCount)) {
                table.edgeIds.resize(eCount);
                for (uint32_t i = 0; i < eCount && ok; ++i) ok = ReadU32(data, length, offset, table.edgeIds[i]);
                if (ok && ReadU32(data, length, offset, vCount)) {
                    table.vertexIds.resize(vCount);
                    for (uint32_t i = 0; i < vCount && ok; ++i) ok = ReadU32(data, length, offset, table.vertexIds[i]);
                    if (ok) hasTable = true;
                }
            }
        }
    }

    ScopedTempFile temp(".smb");
    {
        std::ofstream out(temp.path, std::ios::binary | std::ios::trunc);
        if (!out.is_open()) {
            outError = {"IO_ERROR", "deserializeFromSmb: failed to open temp file for writing", 0};
            return false;
        }
        out.write(reinterpret_cast<const char*>(smbPtr), static_cast<std::streamsize>(smbLen));
        if (!out.good()) {
            outError = {"IO_ERROR", "deserializeFromSmb: failed to write temp .smb file", 0};
            return false;
        }
    }

    SmBrep* raw = nullptr;
    std::string pathStr = temp.path.string();
    SmApiStatus status = SmApiReadBrepFromFile(pathStr.c_str(), FALSE, TRUE, raw);
    if (status != SM_SUCCESS || raw == nullptr) {
        // Fallback to ASCII .smb in case an external ASCII file was passed
        status = SmApiReadBrepFromFile(pathStr.c_str(), TRUE, TRUE, raw);
    }
    if (status != SM_SUCCESS || raw == nullptr) {
        outError = {"IO_ERROR", "deserializeFromSmb: SmApiReadBrepFromFile failed", static_cast<int>(status)};
        return false;
    }

    ScopedBrep guard(raw);
    if (hasTable) {
        ApplyTopologyIdTable(guard.get(), table);
    } else {
        AssignInitialTopologyIds(guard.get());
    }

    outBrep = guard.release();
    return true;
}

}  // namespace crane::smlib
