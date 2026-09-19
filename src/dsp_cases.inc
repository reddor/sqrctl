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
case Kernel::sine:
case Kernel::saw:
case Kernel::pulse:
each([&](uint32_t j) {
    const float increment = std::clamp(in[0][j], -sr * 0.49f, sr * 0.49f) / sr;
    const float phase = float(s.phase), dt = std::abs(increment);
    float value;
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_sine)
    if (op.kernel == Kernel::sine) {
        const double position = s.phase * 4096;
        const auto index = uint32_t(position);
        const float frac = float(position - index);
        value = sine_table[index] + (sine_table[index + 1] - sine_table[index]) * frac;
    } else
#endif
        if (op.kernel == Kernel::saw) {
        value = float(2 * s.phase - 1) - poly_blep(phase, dt);
    } else {
        const float width = std::clamp(in[2][j], 0.01f, 0.99f);
        float edge = phase - width;
        if (edge < 0)
            edge += 1;
        value = (phase < width ? 1.0f : -1.0f) + poly_blep(phase, dt) - poly_blep(edge, dt);
    }
    s.phase += increment;
    s.phase -= std::floor(s.phase);
    return value * in[1][j];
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
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_string_resonator)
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
#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_adsr)
case Kernel::adsr:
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
        s.current = s.aux + (target - s.aux) * progress;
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
#ifdef SQRCTL_TINY
/* Sample assets are rejected by the initial tiny export profile. */
#else
each([&](uint32_t j) {
    const float gate = in[0][j];
    if (gate > 0 && s.aux <= 0) {
        s.phase = 0;
        s.current = 1;
    }
    s.aux = gate;
    const auto& sample = active_->spec.samples[op.arg];
    if (s.current > 0 && s.phase >= 0 && s.phase < double(sample.size())) {
        const auto index = size_t(s.phase);
        const float frac = float(s.phase - double(index));
        const float value =
            sample[index] * (1 - frac) + (index + 1 < sample.size() ? sample[index + 1] : 0) * frac;
        s.phase += std::clamp(in[1][j], 0.0f, 16.0f);
        return value;
    }
    s.current = 0;
    return 0.0f;
});
#endif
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
