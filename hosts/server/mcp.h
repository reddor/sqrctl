#pragma once

#include "sqrctl/engine.hpp"
#include <functional>
#include <string>

namespace sqrctl::mcp {
// Stateless Streamable HTTP: one JSON response per request, no SSE or
// long-lived engine sessions. The callback runs on the server control loop.
struct Response {
    int status = 200;
    Json body;
};
using Call = std::function<Json(const std::string&, const Json&)>;
bool supportedVersion(const std::string& version);
Response dispatch(const std::string& body, const Call& call);
} // namespace sqrctl::mcp
