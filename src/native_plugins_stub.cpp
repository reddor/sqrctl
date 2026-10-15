#include "sqrctl/native_plugins.hpp"
namespace sqrctl {
std::unique_ptr<NativePlugins> make_native_plugins(float) { return {}; }
}
