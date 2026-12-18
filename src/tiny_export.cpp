#include "sqrctl/tiny_export.hpp"
#include "tiny_sources.hpp"
#include <algorithm>
#include <bit>
#include <cmath>
#include <iomanip>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>

namespace sqrctl {
namespace {
constexpr const char* names[] = {"constant",      "parameter",
                                 "add",           "multiply",
                                 "sine",          "saw",
                                 "noise",         "clip",
                                 "filter",        "delay",
                                 "note_pitch",    "note_gate",
                                 "note_velocity", "envelope",
                                 "external",      "instrument",
                                 "audio_input",   "sample",
                                 "feedback_read", "feedback_write",
                                 "pulse",         "svf",
                                 "adsr",          "follower",
                                 "slew",          "to_db",
                                 "from_db",       "dynamics_curve",
                                 "max_abs",       "limiter_gain",
                                 "fixed_delay",   "saturator",
                                 "dc_block",      "string_resonator",
                                 "lfo",           "sample_hold",
                                 "random_smooth", "crossfade",
                                 "allpass",       "reverb",
                                 "mixer_pan",     "mixer_level",
                                 "mixer_gate",    "mixer_solo",
                                 "mixer_send", "phase_oscillator", "morph_oscillator", "burst", "modal_resonator", "wavetable", "curved_adsr", "colored_noise", "dust", "percussion_envelope", "stiff_string",
                                 "native_plugin", "transport_beats", "frac", "wave"};
static_assert(std::size(names) == size_t(Kernel::wave) + 1 && std::size(names) < 64);
void require(bool value, const char* message) {
    if (!value)
        throw std::runtime_error(message);
}
void replace(std::string& text, const std::string& from, const std::string& to) {
    for (size_t pos = 0; (pos = text.find(from, pos)) != std::string::npos; pos += to.size())
        text.replace(pos, from.size(), to);
}
// Keep the source ZIP small too. Strip only complete, unused outer blocks
// with an exact single-kernel guard. Leave shared guards to the C++ compiler.
std::string selected_cases(const std::set<Kernel>& kernels) {
    std::set<std::string> unused;
    for (size_t k = 0; k < std::size(names); ++k)
        if (!kernels.contains(Kernel(k)))
            unused.emplace(std::string("#if !defined(SQRCTL_TINY) || defined(SQR_KERNEL_") + names[k] + ")");

    std::istringstream input(tiny_sources::cases);
    std::string result, line;
    size_t block = 0;
    int depth = 0;
    bool omit = false;
    while (std::getline(input, line)) {
        if (depth == 0) {
            block = result.size();
            omit = unused.contains(line);
        }
        result += line;
        result += '\n';
        if (line.starts_with("#if"))
            ++depth;
        else if (line.starts_with("#endif")) {
            if (--depth == 0 && omit)
                result.resize(block);
        } else if (depth == 1 && (line.starts_with("#else") || line.starts_with("#elif")))
            omit = false;
    }
    return result;
}
struct Bytes {
    std::vector<uint8_t> data;
    void byte(uint8_t b) {
        data.push_back(b);
    }
    void integer(uint32_t value) {
        do {
            byte(uint8_t(value & 127) | (value >= 128 ? 128 : 0));
            value >>= 7;
        } while (value);
    }
    void real(double value) {
        auto bits = std::bit_cast<uint64_t>(value);
        for (unsigned i = 0; i < 8; ++i) {
            byte(uint8_t(bits));
            bits >>= 8;
        }
    }
    void stream(const Bytes& bytes) {
        integer(uint32_t(bytes.data.size()));
        data.insert(data.end(), bytes.data.begin(), bytes.data.end());
    }
};
struct Note {
    uint32_t frame, sequence, order, instrument, key, data;
};
// The player compares keys only among gated voices of the same instrument.
// Keep overlapping uses of an identity together, even across voice stealing.
struct NoteSlots {
    struct Active {
        uint32_t slot, count;
    };
    std::map<uint32_t, Active> held;
    std::set<uint32_t> available;
    uint32_t next{};

    uint32_t assign(uint32_t key, bool on) {
        auto it = held.find(key);
        if (it == held.end()) {
            if (!on)
                return next; // An unmatched release must never match a reused slot.
            const auto slot = available.empty() ? next++ : available.extract(available.begin()).value();
            it = held.emplace(key, Active{slot, 0}).first;
        }
        const auto slot = it->second.slot;
        if (on)
            ++it->second.count;
        else if (!--it->second.count) {
            available.insert(slot);
            held.erase(it);
        }
        return slot;
    }
};

Bytes encode_notes(const std::vector<Note>& notes, size_t instruments, unsigned instrument_bits, bool split) {
    struct Part {
        NoteSlots slots;
        uint32_t previous{};
        Bytes times, tags, pitches, velocities;
    };
    std::vector<Part> parts(instruments);
    Bytes events;
    uint32_t previous = 0;
    for (const auto& note : notes) {
        auto& part = parts[note.instrument];
        const bool on = (note.data & 0xf0) == 0x90 && (note.data >> 16) != 0;
        const uint32_t slot = part.slots.assign(note.key, on);
        if (split) {
            // Preserve global order, including ties that affect note-age seeds.
            events.byte(uint8_t(note.instrument));
            part.times.integer(note.frame - part.previous);
            part.previous = note.frame;
            part.tags.integer(slot * 2 + on);
        } else {
            events.integer(note.frame - previous);
            previous = note.frame;
            events.integer(((slot << instrument_bits) | note.instrument) * 2 + on);
        }
        if (on) {
            (split ? part.pitches : events).byte(uint8_t((note.data >> 8) & 127));
            (split ? part.velocities : events).byte(uint8_t((note.data >> 16) & 127));
        }
    }
    if (split) {
        for (const auto& part : parts) {
            events.stream(part.times);
            events.stream(part.tags);
            events.stream(part.pitches);
            events.stream(part.velocities);
        }
    }
    return events;
}
struct Control {
    uint32_t frame, target;
    float value;
};
// Baking evaluates MIDI generators, not the audio output. Silence unavailable
// readers only if their audio cannot affect the captured MIDI performance.
void prepare_midi_capture(PlanSpec& capture) {
    if (std::all_of(capture.samples.begin(), capture.samples.end(), [](const Sample& s) { return bool(s.pcm); }))
        return;
    std::vector<uint32_t> pending;
    for (const auto& processor : capture.midi_processors)
        for (auto input : processor.inputs)
            if (input >= 0) pending.push_back(uint32_t(input));
    std::set<uint32_t> visited;
    for (; !pending.empty();) {
        const auto i = pending.back();
        pending.pop_back();
        if (!visited.insert(i).second) continue;
        const auto& op = capture.root.ops.at(i);
        bool reader = op.kernel == Kernel::sample || op.kernel == Kernel::wave;
        if (op.kernel == Kernel::instrument) {
            const auto& instrument = capture.instruments.at(op.arg);
            for (const auto& voice : instrument.program.ops) reader |= voice.kernel == Kernel::sample;
            pending.insert(pending.end(), instrument.inputs.begin(), instrument.inputs.end());
        }
        require(!reader, "MIDI generator inputs driven by sample audio require PCM during export");
        if (op.kernel == Kernel::feedback_read)
            for (const auto& write : capture.root.ops)
                if (write.kernel == Kernel::feedback_write && write.arg == i && write.in[0] >= 0)
                    pending.push_back(uint32_t(write.in[0]));
        for (auto source : op.in)
            if (source >= 0) pending.push_back(uint32_t(source));
    }
    auto silence = [](Program& program) {
        for (auto& op : program.ops)
            if (op.kernel == Kernel::sample || op.kernel == Kernel::wave) op = Op{};
    };
    silence(capture.root);
    for (auto& instrument : capture.instruments) silence(instrument.program);
    capture.samples.clear();
    capture.sample_regions.clear();
    capture.waves.clear();
}
// MIDI processors may be driven by any root signal, including audio feedback.
// Evaluate the finite arrangement with the real renderer, then retain only its
// routed notes and changes to the converter buffers consumed by DSP.
void bake_midi(const PlanSpec& input, uint32_t frames, const std::map<uint64_t, uint32_t>& targets,
               std::vector<Note>& notes, std::vector<Control>& controls) {
    auto capture = input;
    capture.probes.clear();
    prepare_midi_capture(capture);
    for (size_t i = 0; i < capture.routes.size(); ++i) {
        auto& route = capture.routes[i];
        route.endpoint = route.instrument >= 0 && !route.capture && route.processor < 0 ? i + 1 : 0;
    }
    auto prepared = std::make_unique<PreparedPlan>(std::move(capture), false);
    const auto* state = prepared.get(); // Offline, read only between process() calls.
    auto renderer = std::make_unique<Renderer>(true, 1);
    renderer->submit(std::move(prepared));
    Event play;
    play.kind = EventKind::play;
    require(renderer->enqueue(play), "Cannot start MIDI export");
    std::map<std::tuple<uint64_t, uint64_t, uint64_t, uint32_t>, uint32_t> keys;
    std::map<uint32_t, float> previous;
    for (uint32_t frame = 0; frame < frames; ++frame) {
        renderer->process(nullptr, 0, nullptr, 0, 1);
        require(!renderer->dropped_events(), "Tiny MIDI export exceeds the core's event or held-note/controller capacity");
        Event event;
        while (renderer->poll_midi(event)) {
            const auto& route = input.routes[size_t(event.source - 1)];
            const auto identity = std::tuple(route.source, event.origin, event.key, event.data & 0x7f0f);
            const auto [key, inserted] = keys.try_emplace(identity, uint32_t(keys.size() + 1));
            (void)inserted;
            notes.push_back({frame, 0, 0, uint32_t(route.instrument), key->second, event.data});
        }
        for (const auto& processor : state->midi_processors) {
            if (processor.parameter == UINT32_MAX) continue;
            const auto& parameter = state->parameters[processor.parameter];
            const auto target = targets.find(parameter.key);
            if (target == targets.end()) continue;
            const float value = parameter.values[0];
            if (!previous.contains(target->second) ||
                std::bit_cast<uint32_t>(previous.at(target->second)) != std::bit_cast<uint32_t>(value)) {
                controls.push_back({frame, target->second, value});
                previous[target->second] = value;
            }
        }
        require(notes.size() + controls.size() <= 1000000,
                "Tiny export exceeds one million MIDI note/control events; shorten the horizon");
    }
}
uint32_t memory_size(const Op& op) {
    return op.kernel == Kernel::delay || op.kernel == Kernel::fixed_delay ||
                   op.kernel == Kernel::string_resonator || op.kernel == Kernel::stiff_string || op.kernel == Kernel::reverb
               ? op.arg
           : op.kernel == Kernel::modal_resonator ? op.arg * 5
           : op.kernel == Kernel::feedback_read ? feedback_quantum
                                                : 0;
}
std::string literal(float value) {
    std::ostringstream out;
    out << std::hexfloat << double(value) << 'f';
    return out.str();
}
void bytes_source(std::ostream& out, const char* name, const std::vector<uint8_t>& data) {
    out << "const uint8_t " << name << "[] = {";
    if (data.empty())
        out << '0';
    for (size_t i = 0; i < data.size(); ++i) {
        if (i % 24 == 0)
            out << '\n';
        out << unsigned(data[i]) << ',';
    }
    out << "\n};\n";
}
} // namespace

TinyExport export_tiny(const PlanSpec& input, uint32_t frames) {
    require(input.native_plugins.empty(), "VST3 plugins cannot be included in a tiny export");
    require(frames > 0, "Tiny export needs a positive, finite frame count");
    // Apply the existing plan validator before generating trusted, unchecked data.
    {
        PreparedPlan validate(input, false, true);
    }
    require(!input.root.outputs.empty() && input.root.outputs.size() <= 2,
            "Tiny export requires mono or stereo output");
    for (const auto& sample : input.samples)
        require(sample.info.valid(), "Tiny export requires content IDs for external sample assets");
    PlanSpec plan = input;
    plan.probes.clear();
    std::vector<Program*> programs{&plan.root};
    for (auto& instrument : plan.instruments)
        programs.push_back(&instrument.program);
    std::set<uint64_t> parameter_keys;
    for (const auto* p : programs)
        for (const auto& op : p->ops)
            if (op.kernel == Kernel::parameter)
                parameter_keys.insert(op.key);
    std::erase_if(plan.automation, [&](const auto& lane) {
        return std::none_of(lane.targets.begin(), lane.targets.end(),
                            [&](uint64_t k) { return parameter_keys.contains(k); });
    });
    std::map<uint64_t, uint32_t> targets;
    uint32_t target_count = 0;
    for (const auto& lane : plan.automation)
        for (auto key : lane.targets) {
            require(!targets.contains(key), "Duplicate automation output in tiny export");
            targets[key] = target_count++;
        }
    for (const auto& processor : plan.midi_processors)
        if (processor.kind == MidiProcessorKind::control && parameter_keys.contains(processor.target) &&
            !targets.contains(processor.target))
            targets[processor.target] = target_count++;
    uint8_t arities[std::size(names)]{};
    std::set<Kernel> kernels;
    std::vector<WavetableSpec> wave_banks;
    TinyExport result;
    result.frames = frames;
    // Drop Live-only patterns, placements outside the horizon and disconnected
    // lanes. A shared buffer gets one index even across instruments and lanes.
    const double horizon = double(frames) * plan.tempo / (60.0 * plan.sample_rate);
    std::map<uint32_t, uint32_t> region_ids, lane_ids;
    std::vector<uint32_t> regions, lanes;
    auto remap = [](uint32_t arg, auto& ids, auto& ordered) {
        const auto [it, added] = ids.emplace(arg, uint32_t(ordered.size()));
        if (added) ordered.push_back(arg);
        return it->second;
    };
    uint64_t index_count = 0, voice_count = 0;
    uint32_t max_outputs = 1;
    for (size_t n = 0; n < programs.size(); ++n) {
        auto& p = *programs[n];
        const uint32_t voices = n ? plan.instruments[n - 1].voices : 1;
        if (n)
            voice_count += voices;
        max_outputs = std::max(max_outputs, uint32_t(p.outputs.size()));
        index_count += p.outputs.size() + (n ? plan.instruments[n - 1].inputs.size() : 0);
        result.operations += uint32_t(p.ops.size());
        result.state_instances += p.ops.size() * voices;
        for (auto& op : p.ops) {
            if (op.kernel == Kernel::wavetable) {
                const auto& bank = input.wavetables[op.arg];
                const auto found = std::find(wave_banks.begin(), wave_banks.end(), bank);
                op.arg = uint32_t(found - wave_banks.begin());
                if (found == wave_banks.end()) wave_banks.push_back(bank);
            }
            require(op.kernel != Kernel::audio_input, "Tiny export cannot depend on live audio input");
            if (op.kernel == Kernel::sample)
                op.arg = remap(op.arg, region_ids, regions);
            if (op.kernel == Kernel::wave) {
                const auto& clips = input.waves[op.arg].clips;
                if (clips.empty() || clips.front().beat >= horizon) {
                    op.kernel = Kernel::constant;
                    op.value = 0;
                } else op.arg = remap(op.arg, lane_ids, lanes);
            }
            if (op.kernel == Kernel::parameter) {
                if (targets.contains(op.key))
                    op.arg = targets.at(op.key);
                else
                    op.kernel = Kernel::constant;
            }
            if ((op.kernel == Kernel::add || op.kernel == Kernel::multiply) && op.in[0] >= 0 &&
                op.in[1] >= 0) {
                const auto& a = p.ops[size_t(op.in[0])];
                const auto& b = p.ops[size_t(op.in[1])];
                if (a.kernel == Kernel::constant && b.kernel == Kernel::constant) {
                    op.value = op.kernel == Kernel::add ? a.value + b.value : a.value * b.value;
                    if (!std::isfinite(op.value))
                        op.value = 0;
                    op.kernel = Kernel::constant;
                }
            }
            if (op.kernel == Kernel::constant) {
                op.in.fill(-1);
                op.arg = 0;
            }
            for (uint8_t k = 0; k < 8; ++k)
                if (op.in[k] >= 0)
                    arities[size_t(op.kernel)] = std::max(arities[size_t(op.kernel)], uint8_t(k + 1));
            kernels.insert(op.kernel);
            result.delay_samples += uint64_t(memory_size(op)) * voices;
        }
    }
    float tempo = plan.tempo;
    if (plan.bpm >= 0) {
        const auto& bpm = plan.root.ops[size_t(plan.bpm)];
        require(bpm.kernel == Kernel::constant,
                "Tiny export currently requires fixed tempo (master BPM must reduce to a constant)");
        tempo = std::clamp(bpm.value, 1.f, 1000.f);
        require(tempo == plan.tempo,
                "Tiny export requires the initial tempo and compiled master BPM to agree");
    }
    std::set<uint64_t> sources;
    for (const auto& sequence : plan.sequences)
        sources.insert(sequence.source);
    for (const auto& processor : plan.midi_processors)
        sources.insert(processor.source);
    for (const auto& route : plan.routes)
        require((route.instrument < 0 && route.processor < 0) || sources.contains(route.source),
                "Tiny export cannot depend on live MIDI input; connect a sequencer instead");
    const double scale = 60.0 * plan.sample_rate / tempo;
    const double end_beat = frames / scale;
    std::vector<Note> notes;
    std::vector<Control> controls;
    for (const auto& sequence : plan.sequences)
        if (!sequence.events.empty()) {
            const double cycles = sequence.loop ? std::floor(end_beat / sequence.length) + 1 : 1;
            require(cycles <= 1000000 / sequence.events.size(),
                    "Tiny export exceeds one million expanded sequence events; shorten the horizon");
        }
    if (!plan.midi_processors.empty())
        bake_midi(input, frames, targets, notes, controls);
    std::map<std::tuple<uint64_t, uint64_t, uint32_t>, uint32_t> keys;
    std::vector<std::set<std::pair<uint64_t, uint32_t>>> controllers(plan.instruments.size());
    uint32_t next_key = 0;
    for (uint32_t seq = 0; plan.midi_processors.empty() && seq < plan.sequences.size(); ++seq) {
        const auto& sequence = plan.sequences[seq];
        if (sequence.events.empty())
            continue;
        std::multiset<uint64_t> held;
        uint32_t order = 0;
        const double cycle_count = sequence.loop ? std::floor(end_beat / sequence.length) + 1 : 1;
        require(cycle_count <= 1000000 / sequence.events.size(),
                "Tiny export exceeds one million expanded sequence events; shorten the horizon");
        const uint64_t cycles = uint64_t(cycle_count);
        for (uint64_t cycle = 0; cycle < cycles; ++cycle)
            for (const auto& event : sequence.events) {
                const double position = cycle * sequence.length + event.beat;
                const double sample =
                    std::max(0.0, std::ceil(position * scale - std::max(1e-7, 1e-10 * scale)));
                if (sample >= frames)
                    continue;
                if ((event.data & 0xf0) == 0x90) {
                    held.insert(event.note_key);
                    require(held.size() <= std::tuple_size_v<decltype(SequenceRuntime::held)>,
                            "Tiny export exceeds the core's held-note capacity");
                } else {
                    const auto found = held.find(event.note_key);
                    if (found == held.end())
                        continue;
                    held.erase(found);
                }
                for (const auto& route : plan.routes) {
                    if (route.instrument < 0 || route.source != sequence.source || route.capture)
                        continue;
                    int pitch = int((event.data >> 8) & 127);
                    bool accepted = true;
                    for (const auto& step : route.steps) {
                        if ((step.channel >= 0 && uint32_t(step.channel) != (event.data & 15)) ||
                            pitch < step.low || pitch > step.high) {
                            accepted = false;
                            break;
                        }
                        pitch += step.transpose;
                        if (pitch < 0 || pitch > 127) {
                            accepted = false;
                            break;
                        }
                    }
                    if (accepted) {
                        auto& controls = controllers[size_t(route.instrument)];
                        controls.emplace(sequence.source, event.data & 15);
                        require(controls.size() <=
                                    std::tuple_size_v<decltype(InstrumentRuntime::controllers)>,
                                "Tiny export exceeds the core's controller capacity");
                        const auto identity = std::tuple(sequence.source, event.note_key,
                                                         (event.data & 15) | uint32_t(pitch << 8));
                        if (!keys.contains(identity))
                            keys[identity] = ++next_key;
                        notes.push_back({uint32_t(sample), seq, order++, uint32_t(route.instrument),
                                         keys.at(identity),
                                         (event.data & ~uint32_t(127 << 8)) | uint32_t(pitch << 8)});
                    }
                    require(notes.size() <= 1000000, "Tiny export exceeds one million routed events");
                }
            }
    }
    std::stable_sort(notes.begin(), notes.end(), [](const auto& a, const auto& b) {
        return std::tie(a.frame, a.sequence, a.order) < std::tie(b.frame, b.sequence, b.order);
    });
    // Per-instrument deltas expose repeating rhythms to the compressor. On short
    // songs the extra cursors and decoder cost more than they save.
    const bool split_events = notes.size() >= 2048 && plan.instruments.size() > 1;
    // At most 32 instruments and one million routed events fit in a 32-bit tag.
    const unsigned instrument_bits =
        plan.instruments.empty() ? 0 : std::bit_width(uint32_t(plan.instruments.size() - 1));
    const auto events = encode_notes(notes, plan.instruments.size(), instrument_bits, split_events);
    result.events = uint32_t(notes.size());
    Bytes data;
    std::map<uint32_t, uint32_t> constant_indices;
    std::vector<float> constants;
    auto constant_index = [&](float value) {
        auto bits = std::bit_cast<uint32_t>(value);
        if (!constant_indices.contains(bits)) {
            constant_indices[bits] = uint32_t(constants.size());
            constants.push_back(value);
        }
        return constant_indices.at(bits);
    };
    auto constant = [&](float value) { data.integer(constant_index(value)); };
    Bytes control_events;
    uint32_t previous = 0;
    for (const auto& control : controls) {
        control_events.integer(control.frame - previous);
        previous = control.frame;
        control_events.integer(control.target);
        control_events.integer(constant_index(control.value));
    }
    result.control_events = uint32_t(controls.size());
    std::map<std::string, uint32_t> indices;
    auto index_sample = [&](uint32_t source) {
        require(source < input.samples.size(), "Missing Wave sample descriptor");
        const auto& info = input.samples[source].info;
        const auto [entry, added] = indices.emplace(info.id, uint32_t(result.samples.size()));
        if (added) result.samples.push_back(info);
        else require(result.samples[entry->second] == info, "Conflicting sample descriptors");
        data.integer(entry->second);
    };
    for (auto index : regions) {
        const auto& r = input.sample_regions[index];
        index_sample(r.sample);
        data.integer(r.start); data.integer(r.end);
        data.integer(r.loop_start); data.integer(r.loop_end);
        data.byte(uint8_t(r.mode));
        constant(r.root_hz); constant(r.tuning); constant(r.gain);
    }
    uint32_t placements = 0;
    for (auto index : lanes) {
        const auto& lane = input.waves[index];
        const auto end = std::lower_bound(lane.clips.begin(), lane.clips.end(), horizon,
            [](const ClipPlacement& clip, double limit) { return clip.beat < limit; });
        const auto count = uint32_t(end - lane.clips.begin());
        data.integer(count);
        placements += count;
        std::map<uint64_t, const WavePattern*> patterns;
        for (const auto& pattern : lane.patterns) patterns.emplace(pattern.key, &pattern);
        for (auto it = lane.clips.begin(); it != end; ++it) {
            const auto& clip = *it;
            const auto& pattern = *patterns.at(clip.pattern);
            index_sample(pattern.sample);
            data.real(clip.beat);
            data.integer(pattern.start); data.integer(pattern.end);
            const auto duration = clip.loop ? clip.length : std::min(clip.length, pattern.length - clip.offset);
            data.real(pattern.length); data.real(clip.offset); data.real(duration);
            const bool cut_in = pattern.start > 0 || clip.offset > 1e-10;
            const bool cut_out = pattern.end < input.samples[pattern.sample].info.frames ||
                std::abs(std::remainder(duration + clip.offset, pattern.length)) > 1e-10;
            data.byte(uint8_t(clip.loop | (cut_in << 1) | (cut_out << 2)));
        }
    }
    if (!result.samples.empty()) {
        Bytes descriptors;
        for (const auto& info : result.samples) {
            descriptors.integer(info.rate);
            descriptors.byte(uint8_t(info.channels));
        }
        data.data.insert(data.data.begin(), descriptors.data.begin(), descriptors.data.end());
    }
    bool seeds = false;
    for (size_t n = 0; n < programs.size(); ++n) {
        const auto& p = *programs[n];
        data.integer(uint32_t(p.ops.size()));
        for (uint32_t i = 0; i < p.ops.size(); ++i) {
            const auto& op = p.ops[i];
            const bool value = std::bit_cast<uint32_t>(op.value) != 0;
            data.byte(uint8_t(op.kernel) | (value ? 64 : 0) | (op.arg ? 128 : 0));
            // Backward distances repeat across similar subgraphs. An absent
            // input (-1) is encoded as i and decodes to the usual 65535 sentinel.
            for (uint8_t k = 0; k < arities[size_t(op.kernel)]; ++k)
                data.integer(i - uint32_t(op.in[k] + 1));
            if (value)
                constant(op.value);
            if (op.arg)
                data.integer(op.arg);
            if (op.kernel == Kernel::noise || op.kernel == Kernel::string_resonator ||
                op.kernel == Kernel::random_smooth || op.kernel == Kernel::burst ||
                op.kernel == Kernel::colored_noise || op.kernel == Kernel::dust ||
                op.kernel == Kernel::stiff_string) {
                data.integer(uint32_t(op.key ^ (op.key >> 32)));
                seeds = true;
            }
        }
        data.integer(uint32_t(p.outputs.size()));
        for (auto index : p.outputs)
            data.integer(index);
        data.integer(n ? uint32_t(plan.instruments[n - 1].inputs.size()) : 0);
        if (n) {
            for (auto index : plan.instruments[n - 1].inputs)
                data.integer(index);
            data.integer(plan.instruments[n - 1].voices);
        }
    }
    uint32_t curve_count = 0, point_count = 0, value_count = 0, clip_count = 0;
    const bool banks = std::any_of(plan.automation.begin(), plan.automation.end(),
                                   [](const auto& lane) { return !lane.patterns.empty(); });
    bool grids = false;
    std::vector<uint32_t> first_curve;
    auto curve = [&](double length, bool linear, const auto& points, uint32_t width) {
        // Only pay for the grid decoder on dense curves. Verify every timestamp
        // with the same multiplication as the generated player.
        bool grid = points.size() >= 64;
        const double step = grid ? points[1].beat : 0;
        for (size_t i = 0; grid && i < points.size(); ++i)
            grid = std::bit_cast<uint64_t>(double(i) * step) == std::bit_cast<uint64_t>(points[i].beat);
        grids |= grid;
        data.real(length);
        data.byte(uint8_t(linear | (grid ? 2 : 0)));
        data.integer(uint32_t(points.size()));
        data.integer(width);
        if (grid)
            data.real(step);
        for (const auto& point : points) {
            if (!grid)
                data.real(point.beat);
            for (auto value : point.values)
                constant(value);
        }
        ++curve_count;
        point_count += uint32_t(points.size());
        value_count += uint32_t(points.size()) * width;
    };
    for (const auto& lane : plan.automation) {
        first_curve.push_back(curve_count);
        const uint32_t width = uint32_t(lane.targets.size());
        if (lane.patterns.empty())
            curve(lane.length, lane.linear, lane.points, width);
        else
            for (const auto& pattern : lane.patterns)
                curve(pattern.length, pattern.linear, pattern.points, width);
    }
    for (uint32_t i = 0; i < plan.automation.size(); ++i) {
        const auto& lane = plan.automation[i];
        const uint32_t width = uint32_t(lane.targets.size());
        data.integer(targets.at(lane.targets.front()));
        data.integer(width);
        data.byte(lane.loop);
        if (!banks)
            continue;
        data.byte(!lane.patterns.empty());
        data.integer(first_curve[i]);
        for (float value : lane.idle.empty() ? lane.points.front().values : lane.idle)
            constant(value);
        value_count += width;
        data.integer(uint32_t(lane.clips.size()));
        clip_count += uint32_t(lane.clips.size());
        for (const auto& clip : lane.clips) {
            auto pattern = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                        [&](const auto& p) { return p.key == clip.pattern; });
            data.integer(first_curve[i] + uint32_t(pattern - lane.patterns.begin()));
            data.real(clip.beat);
            data.real(clip.length);
            data.real(clip.offset);
            data.byte(clip.loop);
        }
    }
    require(curve_count <= 65535 && target_count <= 65535, "Tiny export exceeds curve/parameter capacity");
    // Trailing entries for unused kernel families need not ship with a song.
    const size_t arity_count = kernels.empty() ? 1 : size_t(*kernels.rbegin()) + 1;
    Bytes wave_data;
    for (const auto& bank : wave_banks) {
        wave_data.byte(uint8_t(bank.frames.size()));
        result.wavetable_description_bytes += uint32_t(bank.frames.size()) * 64;
        result.wavetable_table_bytes += uint32_t(bank.frames.size()) * 2049 * 6 * sizeof(float);
        for (const auto& frame : bank.frames)
            for (auto harmonic : frame) {
                const auto bits = uint16_t(harmonic);
                wave_data.byte(uint8_t(bits)); wave_data.byte(uint8_t(bits >> 8));
            }
    }
    result.wavetable_banks = uint32_t(wave_banks.size());
    result.data_bytes = uint32_t(wave_data.data.size() + data.data.size() + events.data.size() + control_events.data.size() + constants.size() * sizeof(float) +
                                 arity_count);
    std::ostringstream definitions;
    definitions << "#define SQRCTL_TINY 1\n";
    for (auto kernel : kernels)
        definitions << "#define SQR_KERNEL_" << names[size_t(kernel)] << " 1\n";
    auto define = [&](const char* name, uint64_t value) {
        definitions << "#define SONG_" << name << ' ' << value << "u\n";
    };
    auto storage = [&](const char* name, uint64_t value) { define(name, std::max(uint64_t(1), value)); };
    definitions << "#define SONG_RATE " << literal(plan.sample_rate) << "\n#define SONG_TEMPO "
                << literal(tempo) << '\n';
    define("FRAMES", frames);
    define("PROGRAMS", programs.size());
    define("EVENTS", notes.size());
    define("SPLIT_EVENTS", split_events);
    define("INSTRUMENT_MASK", (1u << instrument_bits) - 1);
    define("CONTROL_EVENTS", controls.size());
    define("LANE_COUNT", plan.automation.size());
    define("CURVE_COUNT", curve_count);
    define("BANKS", banks);
    define("GRIDS", grids);
    define("WAVETABLES", wave_banks.size());
    define("SAMPLE_COUNT", result.samples.size());
    define("REGIONS", regions.size());
    define("WAVES", lanes.size());
    define("PLACEMENTS", placements);
    define("WAVE_SAMPLES", result.wavetable_table_bytes / sizeof(float));
    storage("OPS", result.operations);
    storage("INDICES", index_count);
    storage("STATES", result.state_instances);
    define("MEMORY", result.delay_samples);
    define("SEEDS", seeds);
    storage("VOICES", voice_count);
    storage("INSTRUMENTS", plan.instruments.size());
    storage("MAX_OUTPUTS", max_outputs);
    storage("CURVES", curve_count);
    storage("POINTS", point_count);
    storage("CURVE_VALUES", value_count);
    storage("CLIPS", clip_count);
    storage("LANES", plan.automation.size());
    storage("TARGETS", target_count);
    std::ostringstream tables;
    tables << "const uint8_t arities[] = {";
    for (size_t k = 0; k < arity_count; ++k)
        tables << unsigned(arities[k]) << ',';
    tables << "};\n";
    tables << "const float constants[] = {";
    if (constants.empty())
        tables << "0.f";
    for (auto value : constants)
        tables << literal(value) << ',';
    tables << "};\n";
    bytes_source(tables, "song_data", data.data);
    bytes_source(tables, "song_events", events.data);
    if (!wave_banks.empty()) bytes_source(tables, "wave_data", wave_data.data);
    if (!controls.empty()) bytes_source(tables, "song_controls", control_events.data);
    result.source = tiny_sources::runtime;
    std::string support = tiny_sources::support, cases = selected_cases(kernels),
                enumeration = tiny_sources::kernels;
    replace(support, "std::", "dsp::");
    replace(cases, "std::", "dsp::");
    replace(enumeration, "uint32_t", "uint8_t");
    replace(result.source, "/*@DEFINITIONS@*/", definitions.str());
    replace(result.source, "/*@KERNELS@*/", enumeration);
    replace(result.source, "/*@DATA@*/", tables.str());
    replace(result.source, "/*@SUPPORT@*/", support);
    replace(result.source, "/*@CASES@*/", cases);
    std::ostringstream header;
    header << "/* Generated SQRCTL track: single instance, interleaved stereo float32.\n"
              "   Initialize before rendering. Reinitialization restarts the song.\n"
              "   The caller supplies 2*frames writable floats; zero frames is a no-op.\n"
              "   Calls on this instance must not overlap. Frames after SONG_FRAMES are silent. */\n#pragma "
              "once\n";
    header << "#define SONG_SAMPLE_RATE " << literal(plan.sample_rate) << "\n#define SONG_FRAMES " << frames
           << "u\n";
    header << "#define SONG_SAMPLE_COUNT " << result.samples.size() << "u\n";
    if (!result.samples.empty()) header << "#include <stdint.h>\n";
    header << "#ifdef __cplusplus\nextern \"C\" {\n#endif\n";
    if (!result.samples.empty())
        header << "/* Called once per index by song_init. Return immutable interleaved float32 PCM\n"
                  "   matching samples.json, valid until the next init, or NULL for silence. */\n"
                  "const float* getSamplePtr(uint32_t index);\n";
    header << "void song_init(void);\nvoid song_render(float* "
              "interleaved_stereo, unsigned frames);\n#ifdef __cplusplus\n}\n#endif\n";
    result.header = header.str();
    return result;
}
} // namespace sqrctl
