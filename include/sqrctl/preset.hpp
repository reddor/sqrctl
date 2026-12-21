#pragma once
#include "engine.hpp"

namespace sqrctl {
constexpr size_t max_preset_bytes = 900000;
Json capture_preset(const Document&, const Json& options);
Json validate_preset(const Json&, float sample_rate = 48000);
struct PresetInsertion {
    Document document;
    Json result;
};
PresetInsertion insert_preset(const Document&, const Json& preset, const Json& options);
} // namespace sqrctl
