#pragma once
#include "sqrctl/sample.hpp"

// Integer fractions give the two test hosts identical, asymmetric PCM.
inline sqrctl::Sample fixture_sound(uint32_t channels) {
    std::vector<float> pcm;
    for (int i = 0; i < 8192; ++i) {
        pcm.push_back(float(i % 91 - 45) / 256);
        if (channels == 2) pcm.push_back(float(i % 63 - 31) / 128);
    }
    return sqrctl::make_sample(channels == 1 ? 32000 : 24000, channels, std::move(pcm));
}
