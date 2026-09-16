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
