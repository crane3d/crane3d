#pragma once

#include <SmApiTypes.h>

#include <string>

namespace crane::smlib {

struct MappedError {
    std::string code;
    std::string message;
    int smStatus = 0;
};

MappedError MapSmStatus(
    SmApiStatus status,
    const std::string& operation,
    const std::string& defaultCode = "INTERNAL_ERROR"
);

}  // namespace crane::smlib
