#pragma once
#include <cstdint>
#include <map>
#include <memory>
#include <span>
#include <string>
#include <vector>

namespace sqrctl {
// One immutable interleaved buffer per sound. A control-only engine can hold
// just the descriptor. Empty IDs are the original inline, engine-rate mono PCM.
struct SampleInfo {
    std::string id;
    uint32_t rate{}, channels{1}, frames{};
    uint64_t bytes() const {
        return uint64_t(frames) * channels * sizeof(float);
    }
    bool operator==(const SampleInfo&) const = default;
    static bool valid_id(const std::string& id) {
        return id.size() == 71 && id.starts_with("sha256:") &&
               id.find_first_not_of("0123456789abcdef", 7) == std::string::npos;
    }
    bool valid() const {
        return (channels == 1 || channels == 2) && rate >= 8000 && rate <= 192000 && frames && valid_id(id);
    }
};
struct Sample {
    SampleInfo info;
    std::shared_ptr<const std::vector<float>> pcm;
    Sample() = default;
    Sample(std::vector<float> mono)
        : info{"", 0, 1, uint32_t(mono.size())},
          pcm(std::make_shared<const std::vector<float>>(std::move(mono))) {}
    Sample(std::initializer_list<float> mono) : Sample(std::vector<float>(mono)) {}
};
using Assets = std::map<std::string, Sample>;
#ifdef __EMSCRIPTEN__
inline constexpr uint32_t sample_budget = 16u << 20;
#else
inline constexpr uint32_t sample_budget = 256u << 20;
#endif
inline constexpr uint32_t max_samples = 128;
Sample make_sample(uint32_t rate, uint32_t channels, std::vector<float> interleaved);
Sample decode_wav(std::span<const uint8_t> wav);
} // namespace sqrctl
