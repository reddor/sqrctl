#pragma once
#include "render.hpp"

namespace sqrctl {
struct TinyExport {
    std::string source, header;
    uint32_t frames{}, operations{}, events{}, control_events{}, data_bytes{};
    uint64_t state_instances{}, delay_samples{};
    uint32_t wavetable_banks{}, wavetable_description_bytes{}, wavetable_table_bytes{};
};
// Offline only. The first profile has fixed tempo/rate, stereo output, no live
// inputs or sample assets, and an explicit finite rendering horizon.
TinyExport export_tiny(const PlanSpec&, uint32_t frames);
} // namespace sqrctl
