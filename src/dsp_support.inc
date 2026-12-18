#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_wave)
// One placed region. The block renderer and the exported scalar player
// reconstruct the same phase from beats, even for an offset inside a loop.
struct WaveSpan {
    uint32_t start, end;
    double length, offset, duration, fade;
    bool loop, cut_in, cut_out;

    void read(const float* pcm, uint32_t width, double elapsed, double step,
              float& left, float& right) const noexcept {
        constexpr double epsilon = 1e-10;
        double phase = std::max(0., elapsed) + offset;
        if (loop && phase + epsilon >= length) {
            phase = std::fmod(phase, length);
            if (phase + epsilon >= length) phase = 0;
        }
        const double pos = start + phase / length * (end - start);
        const auto frame = std::min(uint32_t(pos), end - 1);
        const auto next = frame + 1 == end && loop ? start : frame + 1;
        const auto fraction = float(pos - frame);
        float gain = 1;
        if (fade > step) {
            if (cut_in && elapsed < fade) gain = float(std::max(0., elapsed) / fade);
            if (cut_out && duration - elapsed < fade) gain = float((duration - elapsed) / fade);
        }
        const auto channel = [&](uint32_t c) {
            const float a = pcm[frame * width + c];
            const float b = next < end ? pcm[next * width + c] : 0;
            return gain * (a + fraction * (b - a));
        };
        left = channel(0);
        right = width == 1 ? left : channel(1);
    }
};
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_wavetable)
constexpr uint32_t wavetable_stride = 2049, wavetable_bands = 6;
// Generate six mip levels (32,16,8,4,2,1 harmonics) with no FFT or stored PCM.
// The same normalization across levels prevents level jumps as pitch changes.
void generate_wavetable(float* out, const int16_t* harmonics, const float* sine) noexcept {
    float norm = 0;
    for (uint32_t h = 0; h < 32; ++h) norm += std::abs(float(harmonics[h]));
    norm = std::max(norm, 1.0f);
    for (uint32_t i = 0; i < wavetable_stride; ++i) {
        float sum = 0;
        uint32_t band = 5;
        for (uint32_t h = 0; h < 32; ++h) {
            sum += float(harmonics[h]) * sine[(i * (h + 1) * 2) & 4095];
            if ((h & (h + 1)) == 0) out[band-- * wavetable_stride + i] = sum / norm;
        }
    }
}
float read_wavetable(const float* table, uint32_t index, float fraction) noexcept {
    return table[index] + (table[index + 1] - table[index]) * fraction;
}
#endif
float amplitude_db(float x) noexcept {
    return 20 * std::log10(std::max(std::abs(x), 1e-6f));
}
float db_amplitude(float x) noexcept {
    return std::pow(10.0f, std::clamp(x, -120.0f, 60.0f) * .05f);
}
float smoothing(float seconds, float sr) noexcept {
    return seconds <= 0 ? 0 : std::exp(-1 / (std::max(seconds, 1e-6f) * sr));
}
float noise_sample(State& s) noexcept {
    s.random ^= s.random << 13;
    s.random ^= s.random >> 17;
    s.random ^= s.random << 5;
    return float(s.random) / 2147483648.0f - 1;
}
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_percussion_envelope) || defined(SQR_KERNEL_curved_adsr)
float curve_progress(float progress, float curve) noexcept {
    const float c = .95f * std::clamp(curve, -1.0f, 1.0f);
    return progress >= 1 ? 1 : (1 - c) * progress / (1 + c - 2 * c * progress);
}
#endif
float memory_sample(const State& s, uint32_t pos) noexcept {
    return s.stamps[pos] == s.epoch ? s.memory[pos] : 0;
}
float fractional_read(const State& s, float delay) noexcept {
    if (std::abs(delay - std::round(delay)) < .0001f)
        delay = std::round(delay);
    const auto size = uint32_t(s.memory.size());
    const auto whole = uint32_t(delay);
    const float fraction = delay - float(whole);
    const auto pos = (s.cursor + size - whole) % size;
    return memory_sample(s, pos) * (1 - fraction) + memory_sample(s, (pos + size - 1) % size) * fraction;
}
float poly_blep(float phase, float step) noexcept {
    if (step <= 0)
        return 0;
    if (phase < step) {
        const float x = phase / step;
        return x + x - x * x - 1;
    }
    if (phase > 1 - step) {
        const float x = (phase - 1) / step;
        return x * x + x + x + 1;
    }
    return 0;
}
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_morph_oscillator)
// Integral of the PolyBLEP residual, for the triangle's slope discontinuities.
float poly_blamp(float phase, float step) noexcept {
    if (step <= 0) return 0;
    const float x = phase < step ? 1 - phase / step : phase > 1 - step ? 1 + (phase - 1) / step : 0;
    return x * x * x / 3;
}
#endif
void filter_coefficients(State& s, Kernel kernel, float cutoff, float q, float sr) noexcept {
    cutoff = std::clamp(cutoff, 0.0f, sr * 0.49f);
    if (kernel == Kernel::filter) {
#ifndef SQRCTL_TINY
        if (!s.coefficients_valid || cutoff != s.cache[0]) {
#endif
            s.cache[0] = cutoff;
            s.cache[1] = 1 - std::exp(-float(2 * pi) * cutoff / sr);
#ifndef SQRCTL_TINY
        }
#endif
    } else {
        q = std::clamp(q, 0.5f, 20.0f);
#ifndef SQRCTL_TINY
        if (!s.coefficients_valid || cutoff != s.cache[0] || q != s.cache[1]) {
#endif
            const float g = std::tan(float(pi) * cutoff / sr), k = 1 / q;
            s.cache[0] = cutoff;
            s.cache[1] = q;
            s.cache[2] = 1 / (1 + g * (g + k));
            s.cache[3] = g * s.cache[2];
            s.cache[4] = g * s.cache[3];
            s.cache[5] = k;
#ifndef SQRCTL_TINY
        }
#endif
    }
#ifndef SQRCTL_TINY
    s.coefficients_valid = true;
#endif
}
