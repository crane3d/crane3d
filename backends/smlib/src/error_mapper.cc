#include "error_mapper.h"

#include <SmTypes.h>
#include <SmMessages.h>

namespace crane::smlib {

MappedError MapSmStatus(
    SmApiStatus status,
    const std::string& operation,
    const std::string& defaultCode
) {
    MappedError err;
    err.smStatus = static_cast<int>(status);
    if (status == SM_ERR_INVALID_INPUT) {
        err.code = "INVALID_INPUT";
        err.message = operation + " failed: invalid input (SM_ERR_INVALID_INPUT)";
        return err;
    }
    err.code = defaultCode;
    err.message = operation + " failed with SmApiStatus=" + std::to_string(static_cast<long>(status));
    return err;
}

}  // namespace crane::smlib
