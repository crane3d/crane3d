#pragma once

#include <SmApiTypes.h>

#include <cstdint>
#include <string>
#include <vector>

namespace crane::smlib {

struct MappedError {
    std::string code;
    std::string message;
    int smStatus = 0;
    std::vector<uint32_t> failingTopologyIds;
};

MappedError MapSmStatus(
    SmApiStatus status,
    const std::string& operation,
    const std::string& defaultCode = "INTERNAL_ERROR"
);

}  // namespace crane::smlib
