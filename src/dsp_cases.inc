// Shared DSP bodies: the editor enables all cases; tiny exports select used kernels.
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_constant)
case Kernel::constant:
std::fill_n(out, frames, op.value);
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_parameter)
case Kernel::parameter:
#ifdef SQRCTL_TINY
*out = automation_values[op.arg];
#else
// Shared parameter buffers are prepared once, before any voice executes.
#endif
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_transport_beats)
case Kernel::transport_beats: {
#ifdef SQRCTL_TINY
    const double start = beat, step = 0;
#else
    const double start = beat_, step = playing_ ? double(tempo_) / (60.0 * sr) : 0;
#endif
    each([&](uint32_t j) {
        const double position = start + j * step;
        // Wrap before narrowing so long timelines retain sub-beat precision.
        return float(op.arg ? position - std::floor(position) : position);
    });
    break;
}
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_frac)
case Kernel::frac:
each([&](uint32_t j) { return in[0][j] - std::floor(in[0][j]); });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_add)
case Kernel::add:
each([&](uint32_t j) { return in[0][j] + in[1][j]; });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_multiply)
case Kernel::multiply:
each([&](uint32_t j) { return in[0][j] * in[1][j]; });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_mixer_level)
case Kernel::mixer_level:
each([&](uint32_t j) { return in[0][j] * std::clamp(in[1][j], 0.f, 4.f); });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_mixer_send)
case Kernel::mixer_send:
each([&](uint32_t j) { return in[0][j] * std::clamp(in[1][j], 0.f, 1.f); });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_mixer_solo)
case Kernel::mixer_solo:
each([&](uint32_t j) { return in[0][j] >= .5f || in[1][j] >= .5f ? 1.f : 0.f; });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_mixer_pan)
case Kernel::mixer_pan:
each([&](uint32_t j) {
    const float pan = std::clamp(in[1][j], -1.f, 1.f);
    const bool right = op.arg & 1, stereo = op.arg & 2;
    const float position = stereo ? std::max(0.f, right ? -pan : pan) : (right ? 1 - pan : 1 + pan) * .5f;
    const float amount = position >= 1 ? 0.f : std::cos(position * 1.5707963267948966f);
    return in[0][j] * amount;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_mixer_gate)
case Kernel::mixer_gate:
each([&](uint32_t j) {
    const float target = in[0][j] < .5f && (in[1][j] < .5f || in[2][j] >= .5f) ? 1.f : 0.f;
    if (!s.cursor) {
        s.current = target;
        s.cursor = 1;
    }
    s.current += std::clamp(target - s.current, -1.f / (.003f * sr), 1.f / (.003f * sr));
    return s.current;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_sine) || defined(SQR_KERNEL_saw) || defined(SQR_KERNEL_pulse)
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_sine)
case Kernel::sine:
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_saw)
case Kernel::saw:
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_pulse)
case Kernel::pulse:
#endif
each([&](uint32_t j) {
    const float increment = std::clamp(in[0][j], -sr * 0.49f, sr * 0.49f) / sr;
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_saw) || defined(SQR_KERNEL_pulse)
    const float phase = float(s.phase), dt = std::abs(increment);
#endif
    float value;
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_sine)
    if (op.kernel == Kernel::sine) {
        const double position = s.phase * 4096;
        const auto index = uint32_t(position);
        const float frac = float(position - index);
        value = sine_table[index] + (sine_table[index + 1] - sine_table[index]) * frac;
    } else
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_saw)
    if (op.kernel == Kernel::saw) {
        value = float(2 * s.phase - 1) - poly_blep(phase, dt);
    } else
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_pulse)
    {
        const float width = std::clamp(in[2][j], 0.01f, 0.99f);
        float edge = phase - width;
        if (edge < 0)
            edge += 1;
        value = (phase < width ? 1.0f : -1.0f) + poly_blep(phase, dt) - poly_blep(edge, dt);
    }
#else
        return 0.f;
#endif
    s.phase += increment;
    s.phase -= std::floor(s.phase);
    return value * in[1][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_wavetable)
case Kernel::wavetable:
each([&](uint32_t j) {
    const auto& bank = wavetable_banks[op.arg];
    const float increment = std::clamp(in[0][j], -sr * .49f, sr * .49f) / sr;
    const float rate = std::abs(increment);
    uint32_t band = 0;
    while (band < 5 && rate * float(32u >> band) > .45f) ++band;
    // Fade the brighter level out before its highest harmonic reaches Nyquist.
    const float blend = band < 5 ? std::clamp(rate * float(32u >> band) / .225f - 1, 0.0f, 1.0f) : 0;
    const float position = std::clamp(in[2][j], 0.0f, 1.0f) * float(bank.frames - 1);
    const auto first = uint32_t(position), second = std::min(first + 1, bank.frames - 1);
    const double phase = s.phase * 2048;
    const auto index = uint32_t(phase);
    const float fraction = float(phase - index);
    auto read = [&](uint32_t frame) {
        const auto* table = bank.samples.data() + (frame * wavetable_bands + band) * wavetable_stride;
        const float a = read_wavetable(table, index, fraction);
        const float b = read_wavetable(table + (band < 5 ? wavetable_stride : 0), index, fraction);
        return a + blend * (b - a);
    };
    const float a = read(first), value = a + (position - first) * (read(second) - a);
    s.phase += increment;
    s.phase -= std::floor(s.phase);
    return value * in[1][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_phase_oscillator)
case Kernel::phase_oscillator:
each([&](uint32_t j) {
    // Phase and feedback are in cycles. Feedback uses the preceding two raw
    // samples, independently of output amplitude and graph feedback quantum.
    double phase = s.phase + double(in[2][j]) + std::clamp(in[3][j], -1.0f, 1.0f) * .5f * (s.current + s.aux);
    phase -= std::floor(phase);
    const double position = phase * 4096;
    const auto index = uint32_t(position);
    const float fraction = float(position - index);
    const float value = sine_table[index] + (sine_table[index + 1] - sine_table[index]) * fraction;
    s.aux = s.current;
    s.current = value;
    s.phase += std::clamp(in[0][j], -sr * .49f, sr * .49f) / sr;
    s.phase -= std::floor(s.phase);
    return value * in[1][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_morph_oscillator)
case Kernel::morph_oscillator:
each([&](uint32_t j) {
    const float increment = std::clamp(in[0][j], -sr * .49f, sr * .49f) / sr;
    const float p = float(s.phase), dt = std::abs(increment);
    float half = p - .5f;
    if (half < 0) half += 1;
    const float triangle = 1 - 4 * std::abs(p - .5f) + 4 * dt * (poly_blamp(p, dt) - poly_blamp(half, dt));
    const float saw = 2 * p - 1 - poly_blep(p, dt);
    const float width = std::clamp(in[3][j], .01f, .99f);
    float edge = p - width;
    if (edge < 0) edge += 1;
    const float pulse = (p < width ? 1.0f : -1.0f) + poly_blep(p, dt) - poly_blep(edge, dt);
    const float shape = 2 * std::clamp(in[2][j], 0.0f, 1.0f);
    const float value = shape <= 1 ? triangle + shape * (saw - triangle) : saw + (shape - 1) * (pulse - saw);
    s.phase += increment;
    s.phase -= std::floor(s.phase);
    return value * in[1][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_burst)
case Kernel::burst:
each([&](uint32_t j) {
    if (in[0][j] > 0 && s.current <= 0) {
        s.cursor = uint32_t(std::max(1.0f, std::round(std::clamp(in[1][j], 0.0f, .1f) * sr)));
        s.cache[0] = float(s.cursor);
        s.aux = 0;
    }
    s.current = in[0][j];
    if (!s.cursor) return 0.0f;
    const float brightness = std::clamp(in[2][j], 0.0f, 1.0f);
    if (!s.cache[7] || brightness != s.cache[2] || sr != s.cache[3]) {
        s.cache[1] = 1 - std::exp(-float(2 * pi) * (200 / sr + .45f * brightness * brightness));
        s.cache[2] = brightness; s.cache[3] = sr; s.cache[7] = 1;
    }
    s.aux += s.cache[1] * (noise_sample(s) - s.aux);
    const float envelope = float(s.cursor--) / s.cache[0];
    return s.aux * envelope * envelope * in[3][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_modal_resonator)
case Kernel::modal_resonator:
each([&](uint32_t j) {
    const float frequency = std::clamp(in[1][j], 20.0f, sr * .45f);
    const float decay = std::clamp(in[2][j], .01f, 30.0f);
    const float structure = std::clamp(in[3][j], 0.0f, 1.0f);
    const float brightness = std::clamp(in[4][j], 0.0f, 1.0f);
    const float damping = std::clamp(in[5][j], 0.0f, 1.0f);
    if (!s.cache[7] || frequency != s.cache[0] || decay != s.cache[1] || structure != s.cache[2] ||
        brightness != s.cache[3] || damping != s.cache[4] || sr != s.cache[5]) {
        float gain = 1.0f / float(op.arg);
        for (uint32_t k = 0; k < op.arg; ++k) {
            auto* mode = &s.memory[5 * k];
            if (!s.cache[7]) mode[0] = mode[1] = 0;
            const float n = float(k + 1), ratio = n * std::sqrt((1 + structure * n * n) / (1 + structure));
            const float f = frequency * ratio;
            const float angle = float(2 * pi) * std::min(f / sr, .49f);
            const float radius = std::exp(-6.907755f * (1 + damping * (ratio - 1)) / (decay * sr));
            mode[2] = radius * std::cos(angle);
            mode[3] = radius * std::sin(angle);
            // Fade modes before Nyquist rather than folding them into the bass.
            mode[4] = gain * std::clamp((.49f * sr - f) / (.04f * sr), 0.0f, 1.0f);
            gain *= .25f + .75f * brightness;
        }
        s.cache[0] = frequency; s.cache[1] = decay; s.cache[2] = structure;
        s.cache[3] = brightness; s.cache[4] = damping; s.cache[5] = sr; s.cache[7] = 1;
    }
    float result = 0;
    for (uint32_t k = 0; k < op.arg; ++k) {
        auto* mode = &s.memory[5 * k];
        const float x = mode[2] * mode[0] - mode[3] * mode[1] + in[0][j] * mode[4];
        const float y = mode[3] * mode[0] + mode[2] * mode[1];
        mode[0] = mode[4] > 0 && std::abs(x) > 1e-20f ? x : 0;
        mode[1] = mode[4] > 0 && std::abs(y) > 1e-20f ? y : 0;
        result += mode[1];
    }
    return result;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_colored_noise)
case Kernel::colored_noise:
each([&](uint32_t j) {
    const float white = noise_sample(s);
    float value = white;
    if (op.arg == 1 || op.arg == 3) {
        // Eight Voss octave rows plus fresh white noise fill the top octave.
        if (!s.phase) { for (uint32_t k = 0; k < 8; ++k) s.cache[k] = noise_sample(s); s.phase = 1; }
        uint32_t bits = ++s.cursor, row = 0;
        while (!(bits & 1) && row < 8) { ++row; bits >>= 1; }
        if (row < 8) s.cache[row] = noise_sample(s);
        for (uint32_t k = 0; k < 8; ++k) value += s.cache[k];
        value /= 9;
    }
    if (op.arg == 2) {
        const float a = 1 / (1 + sr / float(40 * pi));
        s.current += a * (white - s.current);
        value = std::clamp(s.current * std::sqrt((2 - a) / a) / 3, -1.0f, 1.0f);
    } else if (op.arg == 3) {
        // Differencing pink (rather than white) gives an approximate +3 dB/octave slope.
        const float pink = value; value = (pink - s.current) * .5f; s.current = pink;
    }
    return value * in[0][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_dust)
case Kernel::dust:
each([&](uint32_t j) {
    const float probability = std::clamp(in[0][j] / sr, 0.0f, 1.0f);
    const float draw = (noise_sample(s) + 1) * .5f;
    return probability > 0 && draw < probability ? (2 * draw / probability - 1) * in[1][j] : 0;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_percussion_envelope)
case Kernel::percussion_envelope:
each([&](uint32_t j) {
    const bool trigger = in[0][j] > 0;
    if (trigger && s.cache[0] <= 0) {
        s.cursor = 1; s.phase = 0; s.aux = s.current;
        // Latch the hit: short triggers and later edits cannot truncate it.
        s.cache[1] = std::round(std::clamp(in[1][j], 0.0f, 10.0f) * sr);
        s.cache[2] = std::round(std::clamp(in[2][j], 0.0f, 30.0f) * sr);
        s.cache[3] = in[3][j]; s.cache[4] = in[4][j];
    }
    s.cache[0] = trigger ? 1.f : 0.f;
    for (unsigned transition = 0; transition < 2 && s.cursor; ++transition) {
        const float duration = s.cache[s.cursor];
        const float progress = duration == 0 ? 1.f : float(std::min(++s.phase / duration, 1.0));
        const float target = s.cursor == 1 ? 1.f : 0.f;
        s.current = s.aux + (target - s.aux) * curve_progress(progress, s.cache[s.cursor + 2]);
        if (progress < 1) break;
        s.cursor = s.cursor == 1 ? 2 : 0; s.phase = 0; s.aux = s.current;
        if (duration > 0) break;
    }
    return s.current;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_noise)
case Kernel::noise:
each([&](uint32_t j) {
    s.random ^= s.random << 13;
    s.random ^= s.random >> 17;
    s.random ^= s.random << 5;
    return (float(s.random) / 2147483648.0f - 1) * in[0][j];
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_clip)
case Kernel::clip:
each([&](uint32_t j) {
    const float limit = std::abs(in[1][j]);
    return std::clamp(in[0][j], -limit, limit);
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_filter)
case Kernel::filter: {
#ifndef SQRCTL_TINY
    const auto slot = coefficients.slots[i];
    if (slot >= 0) {
        auto& group = coefficients.groups[size_t(slot)];
        prepare_coefficients(group, in[1], in[2], sr, frames, render_frame_);
        if (group.constant) {
            const float coefficient = group.values[0][0];
            each([&](uint32_t j) {
                s.current += coefficient * (in[0][j] - s.current);
                return s.current;
            });
        } else
            each([&](uint32_t j) {
                s.current += group.values[0][j] * (in[0][j] - s.current);
                return s.current;
            });
    } else
#endif
    {
        each([&](uint32_t j) {
            filter_coefficients(s, Kernel::filter, in[1][j], 0, sr);
            s.current += s.cache[1] * (in[0][j] - s.current);
            return s.current;
        });
    }
    break;
}
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_delay)
case Kernel::delay:
each([&](uint32_t j) {
    const float target = std::clamp(in[1][j] * sr, 1.0f, float(s.memory.size() - 1));
    if (!s.cache[7]) {
        s.current = target;
        s.cache[7] = 1;
    }
    // A moving tape head: interpolate one read position, never crossfade taps.
    s.current = target + smoothing(.05f, sr) * (s.current - target);
    const float value = fractional_read(s, s.current);
    s.memory[s.cursor] = in[0][j] + value * std::clamp(in[2][j], -0.999f, 0.999f);
    s.stamps[s.cursor] = s.epoch;
    s.cursor = (s.cursor + 1) % s.memory.size();
    return value;
});
break;
// Stateful DSP cases. All storage is sized during plan preparation.
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_max_abs)
case Kernel::max_abs:
each([&](uint32_t j) { return std::max(std::abs(in[0][j]), std::abs(in[1][j])); });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_to_db)
case Kernel::to_db:
each([&](uint32_t j) { return amplitude_db(in[0][j]); });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_from_db)
case Kernel::from_db:
each([&](uint32_t j) { return db_amplitude(in[0][j]); });
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_follower) || defined(SQR_KERNEL_slew)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_dynamics_curve)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_limiter_gain)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_fixed_delay)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_saturator)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_dc_block)
case Kernel::dc_block:
each([&](uint32_t j) {
    const float value =
        in[0][j] - s.aux + std::exp(-float(2 * pi) * std::clamp(in[1][j], 1.0f, sr * .1f) / sr) * s.current;
    s.aux = in[0][j];
    s.current = value;
    return value;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_crossfade)
case Kernel::crossfade:
each([&](uint32_t j) {
    const float mix = std::clamp(in[2][j], 0.0f, 1.0f);
    return in[0][j] * (1 - mix) + in[1][j] * mix;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_allpass)
case Kernel::allpass:
each([&](uint32_t j) {
    const float t = std::tan(float(pi) * std::clamp(in[1][j], 1.0f, sr * .45f) / sr);
    const float a = (t - 1) / (t + 1);
    const float value = a * in[0][j] + s.current;
    s.current = in[0][j] - a * value;
    return value;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_lfo)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_sample_hold)
case Kernel::sample_hold:
each([&](uint32_t j) {
    if (in[1][j] > 0 && s.aux <= 0)
        s.current = in[0][j];
    s.aux = in[1][j];
    return s.current;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_random_smooth)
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
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_string_resonator) || defined(SQR_KERNEL_stiff_string)
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_string_resonator)
case Kernel::string_resonator:
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_stiff_string)
case Kernel::stiff_string:
#endif
each([&](uint32_t j) {
    if (!s.cache[7]) {
        s.cache[0] = s.cache[1] = 0;
        s.cache[7] = 1;
    }
    const float frequency = std::clamp(in[1][j], 20.0f, sr * .2f), period = sr / frequency;
    const float b = .5f * (1 - std::clamp(in[4][j], 0.0f, 1.0f));
    const float w = float(2 * pi) / period;
    float correction = std::atan2(b * std::sin(w), 1 - b + b * std::cos(w)) / w;
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_stiff_string)
    const float dispersion = op.kernel == Kernel::stiff_string ? -.85f * std::clamp(in[6][j], 0.0f, 1.0f) : 0;
    if (op.kernel == Kernel::stiff_string)
        correction += std::atan2((1 - dispersion * dispersion) * std::sin(w),
                                (1 + dispersion * dispersion) * std::cos(w) + 2 * dispersion) / w;
#endif
    const float loop_delay = std::clamp(period - correction, 1.0f, float(s.memory.size() - 1));
    const float delayed =
        fractional_read(s, loop_delay);
    float filtered = (1 - b) * delayed + b * s.current;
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
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_stiff_string)
    float output = delayed;
    if (op.kernel == Kernel::stiff_string) {
        // A single allpass gives compact dispersion, with fundamental
        // phase-delay compensation above. It is a timbre model, not a piano fit.
        const float dispersed = dispersion * filtered + s.aux;
        s.aux = filtered - dispersion * dispersed;
        filtered = dispersed;
        output = .5f * (delayed - fractional_read(s, loop_delay + period * std::clamp(in[7][j], .02f, .5f)));
    }
#endif
    s.memory[s.cursor] = excitation + filtered * feedback;
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_stiff_string)
    if (op.kernel == Kernel::stiff_string) s.memory[s.cursor] = std::clamp(s.memory[s.cursor], -4.0f, 4.0f);
#endif
    s.stamps[s.cursor] = s.epoch;
    s.cursor = (s.cursor + 1) % uint32_t(s.memory.size());
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_stiff_string)
    return output;
#else
    return delayed;
#endif
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_reverb)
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

#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_svf)
case Kernel::svf: {
    auto integrate = [&](uint32_t j, float a1, float a2, float a3, float k) {
        const float v3 = in[0][j] - s.aux;
        const float band = a1 * s.current + a2 * v3;
        const float low = s.aux + a2 * s.current + a3 * v3;
        s.current = 2 * band - s.current;
        s.aux = 2 * low - s.aux;
        if (std::abs(s.current) < 1e-20f)
            s.current = 0;
        if (std::abs(s.aux) < 1e-20f)
            s.aux = 0;
        const float high = in[0][j] - k * band - low;
        return op.arg == 1 ? high : op.arg == 2 ? band : op.arg == 3 ? low + high : low;
    };
#ifndef SQRCTL_TINY
    const auto slot = coefficients.slots[i];
    if (slot >= 0) {
        auto& group = coefficients.groups[size_t(slot)];
        prepare_coefficients(group, in[1], in[2], sr, frames, render_frame_);
        if (group.constant) {
            const float a1 = group.values[0][0], a2 = group.values[1][0], a3 = group.values[2][0],
                        k = group.values[3][0];
            each([&](uint32_t j) { return integrate(j, a1, a2, a3, k); });
        } else
            each([&](uint32_t j) {
                return integrate(j, group.values[0][j], group.values[1][j], group.values[2][j],
                                 group.values[3][j]);
            });
    } else
#endif
    {
        each([&](uint32_t j) {
            filter_coefficients(s, Kernel::svf, in[1][j], in[2][j], sr);
            return integrate(j, s.cache[2], s.cache[3], s.cache[4], s.cache[5]);
        });
    }
    break;
}
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_adsr) || defined(SQR_KERNEL_curved_adsr)
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_adsr)
case Kernel::adsr:
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_curved_adsr)
case Kernel::curved_adsr:
#endif
each([&](uint32_t j) {
    const bool gate = in[0][j] > 0;
    if (gate != (s.cache[6] > 0)) {
        s.cursor = gate ? 1 : 4;
        s.phase = 0;
        s.aux = s.current;
    }
    s.cache[6] = gate ? 1.0f : 0.0f;
    const float sustain = std::clamp(in[3][j], 0.0f, 1.0f);
    for (unsigned transition = 0; transition < 3; ++transition) {
        if (s.cursor == 0) {
            s.current = 0;
            break;
        }
        if (s.cursor == 3) {
            s.current = sustain;
            break;
        }
        const float target = s.cursor == 1 ? 1.0f : s.cursor == 2 ? sustain : 0;
        const uint32_t port = s.cursor == 1 ? 1 : s.cursor == 2 ? 2 : 4;
        const double duration = std::round(std::clamp(in[port][j], 0.0f, 10.0f) * sr);
        const float progress = duration == 0 ? 1.0f : float(std::min(++s.phase / duration, 1.0));
        float shaped = progress;
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_curved_adsr)
        if (op.kernel == Kernel::curved_adsr && progress < 1) {
            const auto curve_port = s.cursor == 1 ? 5 : s.cursor == 2 ? 6 : 7;
            shaped = curve_progress(progress, in[curve_port][j]);
        }
#endif
        s.current = s.aux + (target - s.aux) * shaped;
        if (progress < 1)
            break;
        s.cursor = s.cursor == 4 ? 0 : s.cursor + 1;
        s.phase = 0;
        s.aux = s.current;
        if (duration > 0)
            break;
    }
    return s.current;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_note_pitch)
case Kernel::note_pitch:
std::fill_n(out, frames, voice ? 440 * std::exp2((float(voice->note) - 69 + voice->bend * voice->bend_range) / 12) : 0);
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_note_gate)
case Kernel::note_gate:
std::fill_n(out, frames, voice && voice->gate ? 1.0f : 0.0f);
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_note_velocity)
case Kernel::note_velocity:
std::fill_n(out, frames, voice ? voice->velocity : 0);
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_envelope)
case Kernel::envelope:
each([&](uint32_t j) {
    const float target = in[0][j] > 0 ? 1.0f : 0.0f;
    const float seconds = std::clamp(target > 0 ? in[1][j] : in[2][j], 0.0f, 10.0f);
    s.current += (target - s.current) / std::max(1.0f, seconds * sr);
    if (std::abs(s.current) < 1e-12f)
        s.current = 0;
    return s.current;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_external)
case Kernel::external:
#ifdef SQRCTL_TINY
*out = root_values[program.inputs[op.arg]];
#else
if (external && external[op.arg])
    std::copy_n(external[op.arg], frames, out);
else
    std::fill_n(out, frames, 0);
#endif
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_instrument)
case Kernel::instrument:
#ifdef SQRCTL_TINY
run_instrument(op.arg);
*out = instruments[op.arg].output[uint32_t(op.value)];
#else
run_instrument(op.arg, inputs, input_channels, offset, frames);
std::copy_n(active_->instruments[op.arg].output.data() + uint32_t(op.value) * render_quantum, frames, out);
#endif
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_audio_input)
case Kernel::audio_input:
if (inputs && op.arg < input_channels && inputs[op.arg])
    each([&](uint32_t j) { return inputs[op.arg][offset + j]; });
else
    std::fill_n(out, frames, 0);
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_sample)
case Kernel::sample:
// The first operation owns the cursor and fills both outputs of a validated pair.
if (op.value == 0) {
#ifdef SQRCTL_TINY
    const auto& region = sample_regions[op.arg];
    const auto& sample = samples[region.sample];
    const auto* pcm = sample.pcm;
    if (!pcm) {
        std::fill_n(out, sample.info.channels, 0.f);
        break;
    }
    float* buffers[] = {out, out + 1};
    constexpr uint32_t first = 0;
#else
    const auto& region = active_->spec.sample_regions[op.arg];
    const auto& sample = active_->spec.samples[region.sample];
    const auto& pcm = *sample.pcm;
    const auto first = i;
#endif
    const auto width = sample.info.channels;
    const double ratio = (sample.info.rate ? double(sample.info.rate) / sr : 1.0) * region.tuning;
    const float release = 1.f / (.003f * sr);
    auto wrap = [&](double position) {
        return region.loop_start + std::fmod(position - region.loop_end, region.loop_end - region.loop_start);
    };
    for (uint32_t j = 0; j < frames; ++j) {
        const float gate = in[0][j];
        if (gate > 0 && s.aux <= 0) {
            s.phase = region.start;
            s.current = 1;
        }
        s.aux = gate;
        const bool held = gate > 0 && (!voice || voice->gate);
        const bool looping = region.mode == SampleMode::loop && held;
        // A live edit can move either boundary around a running cursor.
        if (s.phase < region.start) s.phase = region.start;
        if (looping && s.phase >= region.loop_end) s.phase = wrap(s.phase);
        if (s.current > 0 && s.phase >= region.start && s.phase < region.end) {
            const auto frame = size_t(s.phase);
            const auto next = looping && frame + 1 == region.loop_end ? region.loop_start : frame + 1;
            const float frac = float(s.phase - double(frame));
            for (uint32_t c = 0; c < width; ++c) {
                const float a = pcm[frame * width + c];
                const float b = next < region.end ? pcm[next * width + c] : 0;
                const float v = (a * (1 - frac) + b * frac) * region.gain * s.current;
                buffers[first + c][j] = std::isfinite(v) ? v : 0;
            }
            const double pitch = in[2][j] > 0 ? double(in[2][j]) / region.root_hz : 1.0;
            s.phase += std::clamp(in[1][j], 0.0f, 16.0f) * ratio * pitch;
            if (looping && s.phase >= region.loop_end) s.phase = wrap(s.phase);
            if (region.mode == SampleMode::gated && !held) s.current = std::max(0.f, s.current - release);
            if (s.phase >= region.end || (voice && !voice->gate && in[1][j] <= 0))
                s.current = 0;
        } else {
            s.current = 0;
            for (uint32_t c = 0; c < width; ++c) buffers[first + c][j] = 0;
        }
    }
}
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_feedback_read)
case Kernel::feedback_read:
each([&](uint32_t j) {
    auto pos = (s.cursor + j) % feedback_quantum;
    return s.stamps[pos] == s.epoch ? s.memory[pos] : 0;
});
break;
#endif
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_feedback_write)
case Kernel::feedback_write: {
    auto& dest = states[op.arg];
    for (uint32_t j = 0; j < frames; ++j) {
        dest.memory[dest.cursor] = in[0][j];
        dest.stamps[dest.cursor] = dest.epoch;
        dest.cursor = (dest.cursor + 1) % feedback_quantum;
        out[j] = 0;
    }
    break;
}
#endif
