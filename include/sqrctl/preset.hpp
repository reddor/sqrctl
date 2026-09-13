#pragma once
#include "engine.hpp"

namespace sqrctl {
// Version 1 is synthesis-only. The bound also guarantees transactional editor undo/redo.
constexpr size_t max_preset_operations = 480;
Json capture_preset(const Document&, const Json& options);
Json validate_preset(const Json&, float sample_rate = 48000);
struct PresetInsertion {
    Document document;
    Json result;
};
PresetInsertion insert_preset(const Document&, const Json& preset, const Json& options);
} // namespace sqrctl
