// Stateful DSP cases. All storage is sized during plan preparation.
case Kernel::max_abs:
each([&](uint32_t j) { return std::max(std::abs(in[0][j]), std::abs(in[1][j])); });
break;
case Kernel::to_db:
each([&](uint32_t j) { return amplitude_db(in[0][j]); });
break;
case Kernel::from_db:
each([&](uint32_t j) { return db_amplitude(in[0][j]); });
break;
case Kernel::follower:
case Kernel::slew:
each([&](uint32_t j) {
    float target = in[0][j];
    if (op.kernel == Kernel::follower)
        target = op.arg ? target * target : std::abs(target);
    const float coefficient = smoothing(target > s.current ? in[1][j] : in[2][j], sr);
    s.current = target + coefficient * (s.current - target);
    return op.kernel == Kernel::follower && op.arg ? std::sqrt(std::max(0.0f, s.current)) : s.current;
});
break;
case Kernel::dynamics_curve:
each([&](uint32_t j) {
    const float over = amplitude_db(in[0][j]) - std::clamp(in[1][j], -120.0f, 24.0f);
    const float slope = 1 / std::clamp(in[2][j], 1.0f, 100.0f) - 1;
    const float knee = std::clamp(in[3][j], 0.0f, 48.0f);
    const float reduction = over <= -knee * .5f ? 0
                            : over >= knee * .5f
                                ? slope * over
                                : slope * (over + knee * .5f) * (over + knee * .5f) / (2 * knee);
    return db_amplitude(reduction);
});
break;
case Kernel::limiter_gain:
each([&](uint32_t j) {
    const float desired = std::min(1.0f, db_amplitude(in[1][j]) / std::max(in[0][j], 1e-20f));
    if (!s.cache[7]) {
        s.current = s.cache[0] = 1;
        s.cache[1] = 0;
        s.cache[7] = 1;
    }
    if (desired < s.cache[0]) {
        s.cache[0] = desired;
        if (!s.cursor)
            s.cursor = op.arg;
    }
    if (desired <= s.cache[0])
        s.cache[1] = float(op.arg + 1);
    else if (s.cache[1] > 0)
        --s.cache[1];
    if (s.cursor) {
        s.current += (s.cache[0] - s.current) / float(s.cursor);
        --s.cursor;
    } else if (s.cache[1] > 0 || desired <= s.cache[0])
        s.current = s.cache[0];
    else {
        s.current = desired + smoothing(in[2][j], sr) * (s.current - desired);
        s.cache[0] = s.current;
    }
    return s.current;
});
break;
case Kernel::fixed_delay:
each([&](uint32_t j) {
    const auto next = (s.cursor + 1) % uint32_t(s.memory.size());
    const float value = memory_sample(s, next);
    s.memory[s.cursor] = in[0][j];
    s.stamps[s.cursor] = s.epoch;
    s.cursor = next;
    return value;
});
break;
case Kernel::saturator:
each([&](uint32_t j) {
    const float x = std::clamp(in[0][j] * db_amplitude(in[1][j]) + in[2][j], -1000.0f, 1000.0f);
    if (!s.cache[7]) {
        s.current = x;
        s.aux = in[0][j];
        s.cache[7] = 1;
    }
    const auto integral = [&](double v) {
        return op.arg ? -std::cos(v) : std::abs(v) + std::log1p(std::exp(-2 * std::abs(v)));
    };
    const double delta = double(x) - s.current;
    const float wet = std::abs(delta) < 1e-5
                          ? (op.arg ? std::sin((x + s.current) * .5f) : std::tanh((x + s.current) * .5f))
                          : float((integral(x) - integral(s.current)) / delta);
    const float dry = (in[0][j] + s.aux) * .5f;
    s.current = x;
    s.aux = in[0][j];
    const float mix = std::clamp(in[4][j], 0.0f, 1.0f);
    return (dry * (1 - mix) + wet * mix) * db_amplitude(in[3][j]);
});
break;
case Kernel::dc_block:
each([&](uint32_t j) {
    const float value =
        in[0][j] - s.aux + std::exp(-float(2 * pi) * std::clamp(in[1][j], 1.0f, sr * .1f) / sr) * s.current;
    s.aux = in[0][j];
    s.current = value;
    return value;
});
break;
case Kernel::crossfade:
each([&](uint32_t j) {
    const float mix = std::clamp(in[2][j], 0.0f, 1.0f);
    return in[0][j] * (1 - mix) + in[1][j] * mix;
});
break;
case Kernel::allpass:
each([&](uint32_t j) {
    const float t = std::tan(float(pi) * std::clamp(in[1][j], 1.0f, sr * .45f) / sr);
    const float a = (t - 1) / (t + 1);
    const float value = a * in[0][j] + s.current;
    s.current = in[0][j] - a * value;
    return value;
});
break;
case Kernel::lfo:
each([&](uint32_t j) {
    if (in[3][j] > 0 && s.aux <= 0)
        s.phase = 0;
    s.aux = in[3][j];
    const float p = float(s.phase);
    const float value = op.arg == 1   ? 1 - 4 * std::abs(p - .5f)
                        : op.arg == 2 ? 2 * p - 1
                        : op.arg == 3 ? (p < .5f ? 1.0f : -1.0f)
                                      : std::sin(float(2 * pi) * p);
    s.phase += std::clamp(in[0][j], -100.0f, 100.0f) / sr;
    s.phase -= std::floor(s.phase);
    return value * in[1][j] + in[2][j];
});
break;
case Kernel::sample_hold:
each([&](uint32_t j) {
    if (in[1][j] > 0 && s.aux <= 0)
        s.current = in[0][j];
    s.aux = in[1][j];
    return s.current;
});
break;
case Kernel::random_smooth:
each([&](uint32_t j) {
    if (!s.cache[7]) {
        s.current = noise_sample(s);
        s.aux = noise_sample(s);
        s.cache[7] = 1;
    }
    const float p = float(s.phase), blend = p * p * (3 - 2 * p);
    const float value = s.current * (1 - blend) + s.aux * blend;
    s.phase += std::clamp(in[0][j], 0.0f, 100.0f) / sr;
    if (s.phase >= 1) {
        s.phase -= 1;
        s.current = s.aux;
        s.aux = noise_sample(s);
    }
    return value * in[1][j] + in[2][j];
});
break;
case Kernel::string_resonator:
each([&](uint32_t j) {
    if (!s.cache[7]) {
        s.cache[0] = s.cache[1] = 0;
        s.cache[7] = 1;
    }
    const float frequency = std::clamp(in[1][j], 20.0f, sr * .2f), period = sr / frequency;
    const float b = .5f * (1 - std::clamp(in[4][j], 0.0f, 1.0f));
    const float w = float(2 * pi) / period;
    const float correction = std::atan2(b * std::sin(w), 1 - b + b * std::cos(w)) / w;
    const float delayed =
        fractional_read(s, std::clamp(period - correction, 1.0f, float(s.memory.size() - 1)));
    const float filtered = (1 - b) * delayed + b * s.current;
    s.current = delayed;
    if (in[2][j] > 0 && s.cache[0] <= 0)
        s.cache[1] = std::ceil(period);
    s.cache[0] = in[2][j];
    float excitation = in[0][j];
    if (s.cache[1] > 0) {
        excitation += noise_sample(s) * std::clamp(in[5][j], 0.0f, 1.0f);
        --s.cache[1];
    }
    const float feedback = std::exp(-6.907755f / (frequency * std::clamp(in[3][j], .01f, 30.0f)));
    s.memory[s.cursor] = excitation + filtered * feedback;
    s.stamps[s.cursor] = s.epoch;
    s.cursor = (s.cursor + 1) % uint32_t(s.memory.size());
    return delayed;
});
break;
case Kernel::reverb:
each([&](uint32_t j) {
    constexpr std::array<float, 4> seconds{.0297f, .0371f, .0411f, .0437f};
    std::array<uint32_t, 4> positions{}, lengths{};
    std::array<float, 4> values{};
    uint32_t offset = 0;
    const float damping = std::clamp(in[2][j], 0.0f, .98f);
    if (!s.cache[7]) {
        std::fill_n(s.cache.begin(), 4, 0);
        s.cache[7] = 1;
    }
    for (size_t k = 0; k < 4; ++k) {
        lengths[k] = uint32_t(sr * (seconds[k] + .000013f * std::fmod(op.value, 32.0f) * float(k + 1))) | 1u;
        positions[k] = offset + s.cursor % lengths[k];
        offset += lengths[k];
        const float value = memory_sample(s, positions[k]);
        s.cache[k] = (1 - damping) * value + damping * s.cache[k];
        values[k] = s.cache[k];
    }
    const std::array<float, 4> mixed{
        values[0] + values[1] + values[2] + values[3], values[0] - values[1] + values[2] - values[3],
        values[0] + values[1] - values[2] - values[3], values[0] - values[1] - values[2] + values[3]};
    for (size_t k = 0; k < 4; ++k) {
        const float gain = std::exp(-6.907755f * float(lengths[k]) / (sr * std::clamp(in[1][j], .1f, 30.0f)));
        s.memory[positions[k]] = in[0][j] * .25f + mixed[k] * .5f * gain;
        s.stamps[positions[k]] = s.epoch;
    }
    ++s.cursor;
    const float wet = (values[0] + values[1] - values[2] + values[3]) * .5f;
    const float mix = std::clamp(in[3][j], 0.0f, 1.0f);
    return in[0][j] * (1 - mix) + wet * mix;
});
break;
