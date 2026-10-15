#pragma once
#include "engine.hpp"

namespace sqrctl {
class NativePlugins {
  public:
    virtual ~NativePlugins() = default;
    virtual Json list() = 0;
    virtual Json describe(const std::string& id) = 0;
    virtual void prepare(PlanSpec&, const Document&) = 0;
    virtual Json editor(const std::string& session, const std::string& action, const Json&, const Document&) = 0;
    virtual void disconnect(const std::string& session) = 0;
    // Return coalesced editor edits as normal document operations, on the control thread.
    virtual Json service(const Document&) = 0;
    virtual void edit_error(const std::string&) = 0;
};
// Windows VST3 host, or nullptr on builds without the native adapter.
std::unique_ptr<NativePlugins> make_native_plugins(float sample_rate);
}
