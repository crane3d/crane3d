#pragma once

#include "error_mapper.h"

#include <cstddef>
#include <cstdint>
#include <vector>

class SmBrep;

namespace crane::smlib {

// Serializes an SmBrep to a self-describing binary payload containing the
// native SMLib .smb stream plus its CraneTopologyIdAttr table ("CSMB" v1).
bool SerializeBrepToSmb(
    const SmBrep* brep,
    std::vector<uint8_t>& outBytes,
    MappedError& outError
);

// Deserializes either a "CSMB" v1 enveloped payload (restoring exact topology IDs)
// or a raw native SMLib .smb binary/ASCII buffer (assigning fresh topology IDs).
bool DeserializeBrepFromSmb(
    const uint8_t* data,
    size_t length,
    SmBrep*& outBrep,
    MappedError& outError
);

}  // namespace crane::smlib
