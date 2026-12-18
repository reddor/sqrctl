#pragma once
#include "render.hpp"

namespace sqrctl {
struct TinyExport {
    std::string source, header;
    std::vector<SampleInfo> samples; // Dense getSamplePtr indices, never PCM.
    uint32_t frames{}, operations{}, events{}, control_events{}, data_bytes{};
    uint64_t state_instances{}, delay_samples{};
    uint32_t wavetable_banks{}, wavetable_description_bytes{}, wavetable_table_bytes{};
};
// Offline only. Fixed tempo/rate, stereo output, external sample buffers,
// no live inputs and an explicit finite rendering horizon.
TinyExport export_tiny(const PlanSpec&, uint32_t frames);
} // namespace sqrctl
