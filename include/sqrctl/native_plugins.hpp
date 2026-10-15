#pragma once
#include "engine.hpp"

namespace sqrctl {
class NativePlugins {
  public:
    virtual ~NativePlugins() = default;
    virtual Json list() = 0;
    virtual Json describe(const std::string& id) = 0;
    virtual void prepare(PlanSpec&, const Document&) = 0;
    virtual void service() = 0;
};
// Windows VST3 host, or nullptr on builds without the native adapter.
std::unique_ptr<NativePlugins> make_native_plugins(float sample_rate);
}
