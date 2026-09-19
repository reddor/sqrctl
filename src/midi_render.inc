// MIDI processors run on the audio thread with bounded, preallocated state.
void Renderer::release_midi(uint32_t index, uint64_t frame) noexcept {
    auto& state = active_->midi_processors[index];
    if (!state.gate) return;
    state.gate = false;
    auto off = state.sounding;
    off.frame = frame;
    off.data = (off.data & 0x7f0f) | 0x80;
    if (frame > render_frame_) schedule(off);
    else midi(off);
}

void Renderer::midi_processor(uint32_t index, const Event& input) noexcept {
    const auto& spec = active_->spec.midi_processors[index];
    auto& state = active_->midi_processors[index];
    const uint32_t status = input.data & 0xf0, channel = input.data & 15;
    const uint32_t note = (input.data >> 8) & 127, value = (input.data >> 16) & 127;
    if (spec.channel >= 0 && channel != uint32_t(spec.channel)) return;
    const bool on = status == 0x90 && value;
    const bool off = status == 0x80 || (status == 0x90 && !value);
    const bool clear = status == 0xb0 && (note == 120 || note == 123);
    const auto belongs = [&](const Event& held) {
        return held.source == input.source && held.origin == input.origin && (held.data & 15) == channel;
    };
    if (on) {
        if (state.held_count == state.held.size()) { ++dropped_; panic(); return; }
        state.held[state.held_count] = input;
        state.held[state.held_count++].value = 0;
    } else if (off) {
        for (uint32_t i = 0; i < state.held_count; ++i) {
            auto& held = state.held[i];
            if (belongs(held) && !held.value && ((held.data >> 8) & 127) == note && (!input.key || input.key == held.key)) {
                const bool sustained = spec.kind == MidiProcessorKind::arpeggiator &&
                    std::any_of(state.pedals.begin(), state.pedals.end(), [&](const auto& pedal) {
                        return pedal.source == input.source && pedal.origin == input.origin && pedal.channel == channel && pedal.down;
                    });
                if (sustained) held.value = 1;
                else {
                    std::move(state.held.begin() + i + 1, state.held.begin() + state.held_count, state.held.begin() + i);
                    --state.held_count;
                }
                break;
            }
        }
    } else if (clear) {
        auto end = std::remove_if(state.held.begin(), state.held.begin() + state.held_count, belongs);
        state.held_count = uint32_t(end - state.held.begin());
    }
    if (spec.kind == MidiProcessorKind::chord) {
        auto event = input;
        event.source = spec.source;
        // Keep upstream ownership even when several chords share output pitches.
        event.key = input.key ^ (input.source * 0x9e3779b97f4a7c15ull) ^ (uint64_t(note) << 32);
        if (!event.key) event.key = 1;
        if (on || off || status == 0xa0) {
            for (auto interval : spec.intervals) {
                const int pitch = int(note) + interval;
                if (pitch < 0 || pitch > 127) continue;
                event.data = (input.data & ~uint32_t(127 << 8)) | uint32_t(pitch << 8);
                midi(event);
            }
        } else {
            event.key = 0;
            midi(event); // Controllers and system messages pass through once.
        }
    } else if (spec.kind == MidiProcessorKind::control) {
        if (spec.mode == 0 && status == 0xb0 && note == uint32_t(spec.controller)) state.value = float(value) / 127;
        else if (spec.mode == 4 && status == 0xe0) {
            const int bend = int(note + (value << 7)) - 8192;
            state.value = float(bend) / (bend < 0 ? 8192 : 8191);
        } else if (spec.mode == 5 && status == 0xd0) state.value = float(note) / 127;
        else if ((on || off || clear) && spec.mode >= 1 && spec.mode <= 3) {
            if (spec.mode == 3) state.value = state.held_count ? 1.0f : 0.0f;
            else if (state.held_count) {
                const auto data = state.held[state.held_count - 1].data;
                state.value = spec.mode == 1 ? float((data >> 8) & 127) : float((data >> 16) & 127) / 127;
            } else if (spec.mode == 2) state.value = 0;
        }
    } else if (spec.kind == MidiProcessorKind::arpeggiator) {
        if (status == 0xb0 && (note == 64 || clear)) {
            auto pedal = std::find_if(state.pedals.begin(), state.pedals.end(), [&](const auto& p) {
                return p.source == input.source && p.origin == input.origin && p.channel == channel;
            });
            if (pedal == state.pedals.end()) pedal = std::find_if(state.pedals.begin(), state.pedals.end(), [](const auto& p) { return !p.source; });
            const bool down = note == 64 && value >= 64;
            if (pedal != state.pedals.end()) *pedal = down ? MidiProcessorRuntime::Pedal{input.source, input.origin, channel, true} : MidiProcessorRuntime::Pedal{};
            else if (down) { ++dropped_; panic(); }
            if (!down) {
                auto end = std::remove_if(state.held.begin(), state.held.begin() + state.held_count,
                    [&](const auto& held) { return belongs(held) && held.value != 0; });
                state.held_count = uint32_t(end - state.held.begin());
            }
        } else if (!on && !off && status != 0xa0) {
            auto event = input;
            event.source = spec.source;
            midi(event);
        }
        if (!state.held_count) {
            release_midi(index, input.frame);
            state.initialized = false;
            state.step = 0;
        }
    }
}

void Renderer::midi_tick() noexcept {
    if (!playing_) return;
    for (uint32_t i = 0; i < active_->midi_processors.size(); ++i) {
        const auto& spec = active_->spec.midi_processors[i];
        auto& state = active_->midi_processors[i];
        if (spec.kind != MidiProcessorKind::note && spec.kind != MidiProcessorKind::arpeggiator) continue;
        const auto signal = [&](size_t port) { return active_->buffers[size_t(spec.inputs[port])][0]; };
        // Control samples affect MIDI and instrument voices at the next sample.
        const auto frame = render_frame_ + 1;
        if (spec.kind == MidiProcessorKind::note) {
            const int pitch = int(std::lround(std::clamp(signal(0), 0.0f, 127.0f)));
            const auto velocity = uint32_t(std::lround(std::clamp(signal(2), 0.0f, 127.0f)));
            const bool gate = signal(1) > .5f && velocity;
            if (!gate) state.inhibited = false;
            if (state.inhibited) continue;
            if (state.gate && (!gate || int((state.sounding.data >> 8) & 127) != pitch)) release_midi(i, frame);
            if (gate && !state.gate) {
                state.sounding = {};
                state.sounding.source = spec.source;
                state.sounding.frame = frame;
                state.sounding.key = ++state.step;
                state.sounding.data = uint32_t(0x90 | spec.channel | (pitch << 8)) | (velocity << 16);
                state.gate = true;
                schedule(state.sounding);
            }
            continue;
        }
        if (state.gate && beat_ + 1e-10 >= state.off_beat) release_midi(i, frame);
        if (!state.held_count) continue;
        if (!state.initialized) { state.next_beat = beat_; state.initialized = true; }
        if (beat_ + 1e-10 < state.next_beat) continue;
        release_midi(i, frame);
        struct Candidate { const Event* event; uint32_t pitch; };
        std::array<Candidate, 1024> notes{};
        size_t count = 0;
        for (uint32_t n = 0; n < state.held_count; ++n)
            for (uint32_t octave = 0; octave < spec.octaves; ++octave) {
                const uint32_t pitch = ((state.held[n].data >> 8) & 127) + 12 * octave;
                if (pitch <= 127) notes[count++] = {&state.held[n], pitch};
            }
        std::sort(notes.begin(), notes.begin() + count, [](const auto& a, const auto& b) {
            return a.pitch != b.pitch ? a.pitch < b.pitch : a.event < b.event;
        });
        size_t selected = state.step % count;
        if (spec.mode == 1) selected = count - 1 - selected;
        if (spec.mode == 2 && count > 1) {
            const size_t step = state.step % (2 * count - 2);
            selected = step < count ? step : 2 * count - 2 - step;
        }
        const auto& chosen = notes[selected];
        state.sounding = *chosen.event;
        state.sounding.source = spec.source;
        state.sounding.key = ++state.step;
        state.sounding.frame = frame;
        state.sounding.data = (state.sounding.data & ~uint32_t(127 << 8)) | (chosen.pitch << 8);
        state.gate = true;
        const double rate = std::clamp(double(signal(0)), 1.0 / 64, 64.0);
        state.off_beat = beat_ + rate * std::clamp(double(signal(1)), .01, 1.0);
        state.next_beat += rate;
        schedule(state.sounding);
    }
}
