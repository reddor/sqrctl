#include "sqrctl/render.hpp"
#include "sqrctl/monitor.hpp"
#include <algorithm>
#include <cmath>
#include <limits>
#include <set>
#include <stdexcept>
#include <utility>
#include <functional>

namespace sqrctl {
namespace {
constexpr double pi = 3.14159265358979323846;
#include "dsp_support.inc"
bool later(const Event& a, const Event& b) {
    return a.frame > b.frame || (a.frame == b.frame && a.order > b.order);
}
void prepare_coefficients(CoefficientRuntime& group, const float* cutoff, const float* q, float sr,
                          uint32_t frames, uint64_t frame) noexcept {
    if (group.rendered_frame == frame)
        return;
    group.rendered_frame = frame;
    group.constant = true;
    const uint32_t count = group.spec.kernel == Kernel::filter ? 1 : 4;
    const uint32_t first = count == 1 ? 1 : 2;
    bool settled = true;
    for (uint32_t j = 1; j < frames; ++j)
        if (cutoff[j] != cutoff[0] || (count == 4 && q[j] != q[0])) {
            settled = false;
            break;
        }
    if (settled) {
        filter_coefficients(group.cache, group.spec.kernel, cutoff[0], q[0], sr);
        for (uint32_t k = 0; k < count; ++k)
            group.values[k][0] = group.cache.cache[first + k];
        return;
    }
    for (uint32_t j = 0; j < frames; ++j) {
        filter_coefficients(group.cache, group.spec.kernel, cutoff[j], q[j], sr);
        for (uint32_t k = 0; k < count; ++k) {
            group.values[k][j] = group.cache.cache[first + k];
            group.constant &= group.values[k][j] == group.values[k][0];
        }
    }
}
void init_states(const Program& p, std::vector<State>& states, size_t& memory) {
    states.resize(p.ops.size());
    for (size_t i = 0; i < p.ops.size(); ++i) {
        const auto& op = p.ops[i];
        auto& s = states[i];
        s.current = op.value;
        s.random = uint32_t(op.key ^ (op.key >> 32)) | 1;
        const size_t count = (op.kernel == Kernel::delay || op.kernel == Kernel::fixed_delay ||
                             op.kernel == Kernel::string_resonator || op.kernel == Kernel::stiff_string || op.kernel == Kernel::reverb) ? op.arg
                             : op.kernel == Kernel::modal_resonator ? op.arg * 5
                             : op.kernel == Kernel::feedback_read ? feedback_quantum
                                                                  : 0;
        memory += count * 3;
        if (memory > 8 * 1024 * 1024)
            throw std::runtime_error("DSP memory exceeds 32 MiB");
        s.memory.resize(count);
        s.stamps.resize(count);
    }
}
void validate_program(const Program& p, size_t instruments, const PlanSpec& spec, uint64_t& ops, size_t plugins = 0) {
    const auto sr = spec.sample_rate;
    ops += p.ops.size();
    if (ops > max_operations || p.outputs.size() > max_channels)
        throw std::runtime_error("Invalid plan capacity");
    for (size_t i = 0; i < p.ops.size(); ++i) {
        const auto& op = p.ops[i];
        if (uint32_t(op.kernel) > uint32_t(Kernel::wave) || !std::isfinite(op.value))
            throw std::runtime_error("Invalid instruction");
        if (op.kernel == Kernel::parameter && !op.key)
            throw std::runtime_error("Missing parameter identity");
        if (op.kernel == Kernel::native_plugin && (op.arg >= plugins || (op.value != 0 && op.value != 1)))
            throw std::runtime_error("Invalid native plugin reference");
        for (auto input : op.in)
            if (input < -1 || input >= int64_t(i))
                throw std::runtime_error("Invalid instruction dependency");
        if (op.kernel == Kernel::delay && (op.arg < 2 || op.arg > 384001))
            throw std::runtime_error("Invalid delay capacity");
        if ((op.kernel == Kernel::fixed_delay || op.kernel == Kernel::string_resonator || op.kernel == Kernel::stiff_string || op.kernel == Kernel::reverb) && (op.arg < 2 || op.arg > 384001))
            throw std::runtime_error("Invalid effect capacity");
        if (op.kernel == Kernel::limiter_gain && op.arg > 3840)
            throw std::runtime_error("Invalid limiter lookahead");
        if ((op.kernel == Kernel::follower || op.kernel == Kernel::saturator) && op.arg > 1)
            throw std::runtime_error("Invalid effect mode");
        if ((op.kernel == Kernel::lfo || op.kernel == Kernel::colored_noise) && op.arg > 3)
            throw std::runtime_error("Invalid LFO mode");
        if (op.kernel == Kernel::modal_resonator && (op.arg < 1 || op.arg > 16))
            throw std::runtime_error("Invalid modal mode count");
        if (op.kernel == Kernel::mixer_pan && op.arg > 3)
            throw std::runtime_error("Invalid mixer pan layout");
        if (op.kernel == Kernel::reverb && (op.arg != uint32_t(sr * .2f) + 16 || op.value < 0 || op.value >= 32))
            throw std::runtime_error("Invalid reverb layout");
        if (op.kernel == Kernel::instrument && (op.arg >= instruments || op.value < 0 || op.value >= 32))
            throw std::runtime_error("Invalid instrument reference");
        if (op.kernel == Kernel::wave) {
            const auto other = op.value == 0 ? i + 1 : i - 1;
            if (&p != &spec.root || op.arg >= spec.waves.size() || (op.value != 0 && op.value != 1) ||
                other >= p.ops.size() || p.ops[other].kernel != Kernel::wave ||
                p.ops[other].arg != op.arg || p.ops[other].value != 1 - op.value)
                throw std::runtime_error("Invalid Wave lane pair");
        }
        if (op.kernel == Kernel::sample) {
            if (op.arg >= spec.sample_regions.size()) throw std::runtime_error("Invalid sample region");
            if (spec.samples[spec.sample_regions[op.arg].sample].info.channels == 2) {
                const auto other = op.value == 0 ? i + 1 : i - 1;
                if ((op.value != 0 && op.value != 1) || other >= p.ops.size() ||
                    p.ops[other].kernel != Kernel::sample || p.ops[other].arg != op.arg ||
                    p.ops[other].value != 1 - op.value || p.ops[other].in != op.in)
                    throw std::runtime_error("Invalid stereo sample pair");
            } else if (op.value != 0) throw std::runtime_error("Invalid mono sample channel");
        }
        if (op.kernel == Kernel::wavetable && op.arg >= spec.wavetables.size())
            throw std::runtime_error("Invalid wavetable reference");
        if (op.kernel == Kernel::svf && op.arg > 3)
            throw std::runtime_error("Invalid filter mode");
        if ((op.kernel == Kernel::external || op.kernel == Kernel::audio_input) && op.arg >= 32)
            throw std::runtime_error("Invalid channel reference");
        if (op.kernel == Kernel::feedback_write &&
            (op.arg >= i || p.ops[op.arg].kernel != Kernel::feedback_read))
            throw std::runtime_error("Invalid feedback reference");
    }
    for (auto output : p.outputs)
        if (output >= p.ops.size())
            throw std::runtime_error("Invalid output reference");
}
} // namespace
uint64_t stable_key(std::string_view text) noexcept {
    uint64_t hash = 14695981039346656037ull;
    for (unsigned char c : text) {
        hash ^= c;
        hash *= 1099511628211ull;
    }
    return hash ? hash : 1;
}
PreparedPlan::PreparedPlan(PlanSpec input, bool share_work, bool descriptors_only) : spec(std::move(input)) {
    for (size_t i = 0; i < sine_table.size(); ++i)
        sine_table[i] = float(std::sin(double(i) * 2 * pi / 4096));
    if (!std::isfinite(spec.tempo) || spec.tempo < 1 || spec.tempo > 1000)
        throw std::runtime_error("Invalid tempo");
    if (spec.bpm < -1 || (spec.bpm >= 0 && size_t(spec.bpm) >= spec.root.ops.size()))
        throw std::runtime_error("Invalid master BPM reference");
    if (!std::isfinite(spec.sample_rate) || spec.sample_rate < 8000 || spec.sample_rate > 192000 ||
        spec.instruments.size() > 32 || spec.routes.size() > 512 || spec.sequences.size() > 64 ||
        spec.samples.size() > max_samples || spec.wavetables.size() > 32)
        throw std::runtime_error("Invalid plan limits");
    uint64_t operations = 0;
    size_t memory = 0;
    if (spec.native_plugins.size() > 32) throw std::runtime_error("Too many native plugins");
    for (const auto& plugin : spec.native_plugins) {
        if (!plugin.processor) throw std::runtime_error("Native plugin is not prepared");
        for (const auto& [id, buffer] : plugin.parameters) {
            (void)id;
            if (buffer >= spec.root.ops.size()) throw std::runtime_error("Invalid native parameter buffer");
        }
    }
    native_plugins.resize(spec.native_plugins.size());
    if (spec.osc_outputs.size() > 64) throw std::runtime_error("Too many OSC outputs");
    for (const auto& output : spec.osc_outputs) {
        if (!output.key || output.values.empty() || output.values.size() > max_channels ||
            !output.interval || output.trigger >= spec.root.ops.size())
            throw std::runtime_error("Invalid OSC output");
        for (auto buffer : output.values)
            if (buffer >= spec.root.ops.size()) throw std::runtime_error("Invalid OSC value buffer");
    }
    osc_outputs.resize(spec.osc_outputs.size());
    for (const auto& r : spec.sample_regions) {
        if (r.sample >= spec.samples.size() || r.end > spec.samples[r.sample].info.frames ||
            r.start > r.loop_start || r.loop_start >= r.loop_end || r.loop_end > r.end ||
            r.mode > SampleMode::loop || !(r.root_hz >= 8 && r.root_hz <= 13000) ||
            !(r.tuning >= .5f && r.tuning <= 2) || !(r.gain >= 0 && r.gain <= 4))
            throw std::runtime_error("Invalid sample playback settings");
    }
    validate_program(spec.root, spec.instruments.size(), spec, operations, spec.native_plugins.size());
    for (const auto& instrument : spec.instruments) {
        if (!instrument.voices || instrument.voices > max_voices)
            throw std::runtime_error("Invalid instrument capacity");
        if (!std::isfinite(instrument.pitch_bend_range) || instrument.pitch_bend_range < 0 ||
            instrument.pitch_bend_range > 96)
            throw std::runtime_error("Invalid instrument pitch bend range");
        validate_program(instrument.program, 0, spec, operations);
        operations += uint64_t(instrument.program.ops.size()) * (instrument.voices - 1);
        if (operations > max_operations)
            throw std::runtime_error("Voice state capacity exceeded");
    }
    for (const auto& bank : spec.wavetables) {
        if (bank.frames.empty() || bank.frames.size() > 8)
            throw std::runtime_error("Invalid wavetable frame count");
        WavetableRuntime runtime;
        runtime.frames = uint32_t(bank.frames.size());
        runtime.samples.resize(bank.frames.size() * wavetable_stride * wavetable_bands);
        for (size_t frame = 0; frame < bank.frames.size(); ++frame) {
            for (auto harmonic : bank.frames[frame])
                if (harmonic == -32768) throw std::runtime_error("Invalid wavetable harmonic");
            generate_wavetable(runtime.samples.data() + frame * wavetable_stride * wavetable_bands,
                               bank.frames[frame].data(), sine_table.data());
        }
        wavetable_banks.push_back(std::move(runtime));
    }
    auto collect_parameters = [&](Program& program) {
        program.calls.clear();
        for (uint32_t i = 0; i < program.ops.size(); ++i) {
            const auto& op = program.ops[i];
            if (op.kernel == Kernel::parameter)
                parameters.push_back({op.key, spec.revision, op.value, op.value, op.value, {}, op.arg == 1});
            else
                program.calls.push_back(i);
        }
    };
    collect_parameters(spec.root);
    for (auto& instrument : spec.instruments)
        collect_parameters(instrument.program);
    std::sort(parameters.begin(), parameters.end(),
              [](const auto& a, const auto& b) { return a.key < b.key; });
    for (size_t i = 1; i < parameters.size(); ++i)
        if (parameters[i - 1].key == parameters[i].key &&
            parameters[i - 1].authored != parameters[i].authored)
            throw std::runtime_error("Conflicting parameter definitions");
    parameters.erase(std::unique(parameters.begin(), parameters.end(),
                                 [](const auto& a, const auto& b) { return a.key == b.key; }),
                     parameters.end());
    auto bind_buffers = [&](const Program& p, std::vector<float>& storage, std::vector<float*>& pointers,
                            std::span<const uint8_t> only_uniform = {}, std::span<float* const> shared = {}) {
        pointers.reserve(p.ops.size());
        size_t unshared = 0;
        for (size_t i = 0; i < p.ops.size(); ++i) {
            float* buffer;
            if (!only_uniform.empty() && !only_uniform[i])
                buffer = nullptr;
            else if (p.ops[i].kernel == Kernel::parameter) {
                const auto parameter =
                    std::lower_bound(parameters.begin(), parameters.end(), p.ops[i].key,
                                     [](const auto& item, uint64_t key) { return item.key < key; });
                buffer = parameter->values.data();
            } else if (!shared.empty() && shared[i])
                buffer = shared[i];
            else
                buffer = storage.data() + unshared++ * render_quantum;
            pointers.push_back(buffer);
        }
    };
    auto bind_coefficients = [](const ProgramAnalysis& analysis, CoefficientBank& bank) {
        bank.slots = analysis.coefficient_slots;
        bank.groups.resize(analysis.coefficients.size());
        for (size_t i = 0; i < bank.groups.size(); ++i)
            bank.groups[i].spec = analysis.coefficients[i];
    };
    auto root_analysis = analyze_program(spec.root, false, 1, share_work);
    spec.root.calls = std::move(root_analysis.calls);
    bind_coefficients(root_analysis, coefficients);
    uint64_t external_bytes = 0;
    for (const auto& sample : spec.samples) {
        const auto& info = sample.info;
        if (info.id.empty()) {
            if (info.channels != 1 || info.rate || !info.frames || !sample.pcm)
                throw std::runtime_error("Invalid inline sample");
            memory += info.frames;
            if (memory > 8 * 1024 * 1024) throw std::runtime_error("Sample capacity exceeded");
            for (float x : *sample.pcm)
                if (!std::isfinite(x)) throw std::runtime_error("Invalid sample value");
        } else {
            if (!info.valid() || (!descriptors_only && !sample.pcm))
                throw std::runtime_error("Unresolved sample descriptor");
            external_bytes += info.bytes();
            if (external_bytes > sample_budget) throw std::runtime_error("Sample budget exceeded");
        }
        if (sample.pcm && sample.pcm->size() != info.bytes() / sizeof(float))
            throw std::runtime_error("Sample size mismatch");
    }
    init_states(spec.root, states, memory);
    values.resize(spec.root.calls.size() * render_quantum);
    bind_buffers(spec.root, values, buffers);
    instruments.resize(spec.instruments.size());
    auto index_states = [&](const Program& p, std::vector<State>& s, uint64_t salt) {
        for (size_t i = 0; i < p.ops.size(); ++i)
            if (p.ops[i].key && p.ops[i].kernel != Kernel::parameter)
                locations.push_back({p.ops[i].key, salt, p.ops[i].kernel, &s[i]});
    };
    index_states(spec.root, states, 0);
    for (size_t i = 0; i < instruments.size(); ++i) {
        auto& def = spec.instruments[i];
        if (!def.voices || def.voices > max_voices || def.inputs.size() > 32)
            throw std::runtime_error("Invalid instrument capacity");
        for (auto ref : def.inputs)
            if (ref >= spec.root.ops.size())
                throw std::runtime_error("Invalid instrument input");
        for (const auto& op : def.program.ops)
            if (op.kernel == Kernel::instrument)
                throw std::runtime_error("Nested instrument instruction");
        auto& inst = instruments[i];
        auto analysis = analyze_program(def.program, true, def.voices, share_work);
        def.program.calls = std::move(analysis.calls);
        inst.shared_calls = std::move(analysis.shared_calls);
        bind_coefficients(analysis, inst.coefficients);
        if (!inst.shared_calls.empty()) {
            inst.shared_states.resize(def.program.ops.size());
            inst.shared_values.resize(inst.shared_calls.size() * render_quantum);
            bind_buffers(def.program, inst.shared_values, inst.shared_buffers, analysis.uniform);
        }
        for (uint32_t op = 0; op < def.program.ops.size(); ++op) {
            if (def.program.ops[op].kernel == Kernel::sample && def.program.ops[op].value == 0)
                inst.sample_readers.push_back(op);
            if (def.program.ops[op].kernel == Kernel::envelope || def.program.ops[op].kernel == Kernel::adsr ||
                def.program.ops[op].kernel == Kernel::curved_adsr || def.program.ops[op].kernel == Kernel::percussion_envelope)
                inst.envelopes.push_back(op);
        }
        for (const auto& op : def.program.ops)
            inst.has_tails |= op.kernel == Kernel::string_resonator || op.kernel == Kernel::stiff_string || op.kernel == Kernel::percussion_envelope || op.kernel == Kernel::delay || op.kernel == Kernel::reverb || op.kernel == Kernel::modal_resonator || op.kernel == Kernel::burst;
        inst.voices.resize(def.voices);
        for (uint32_t v = 0; v < def.voices; ++v) {
            auto& voice = inst.voices[v];
            voice.bend_range = def.pitch_bend_range;
            init_states(def.program, voice.states, memory);
            voice.values.resize(def.program.calls.size() * render_quantum);
            bind_buffers(def.program, voice.values, voice.buffers, {}, inst.shared_buffers);
            index_states(def.program, voice.states,
                         stable_key(std::to_string(def.key) + "/voice/" + std::to_string(v)));
        }
    }
    std::sort(locations.begin(), locations.end(),
              [](const auto& a, const auto& b) { return a.identity() < b.identity(); });
    for (size_t i = 1; i < locations.size(); ++i)
        if (locations[i - 1].identity() == locations[i].identity())
            throw std::runtime_error("Runtime identity collision");
    for (const auto& r : spec.routes) {
        if (r.instrument < -1 || r.instrument >= int64_t(instruments.size()) || r.steps.size() > 32 ||
            r.processor < -1 || r.processor >= int64_t(spec.midi_processors.size()) ||
            r.native_plugin < -1 || r.native_plugin >= int64_t(spec.native_plugins.size()))
            throw std::runtime_error("Invalid MIDI route");
        for (const auto& s : r.steps)
            if (s.channel < -1 || s.channel > 15 || s.low < 0 || s.high > 127 || s.low > s.high ||
                s.transpose < -127 || s.transpose > 127)
                throw std::runtime_error("Invalid MIDI transform");
    }
    if (spec.midi_processors.size() > 128) throw std::runtime_error("Too many MIDI processors");
    std::set<uint64_t> midi_sources;
    for (const auto& processor : spec.midi_processors) {
        if (!processor.source || !midi_sources.insert(processor.source).second ||
            uint32_t(processor.kind) > uint32_t(MidiProcessorKind::arpeggiator) ||
            processor.channel < -1 || processor.channel > 15 || processor.controller < 0 || processor.controller > 127 ||
            processor.octaves < 1 || processor.octaves > 4 || processor.mode > 5)
            throw std::runtime_error("Invalid MIDI processor");
        const auto input_count = processor.kind == MidiProcessorKind::note ? 3 : processor.kind == MidiProcessorKind::arpeggiator ? 2 : 0;
        for (size_t i = 0; i < processor.inputs.size(); ++i)
            if (int(i) < input_count ? processor.inputs[i] < 0 || size_t(processor.inputs[i]) >= spec.root.ops.size() : processor.inputs[i] != -1)
                throw std::runtime_error("Invalid MIDI signal input");
        if ((processor.kind == MidiProcessorKind::note && processor.channel < 0) ||
            (processor.kind == MidiProcessorKind::arpeggiator && processor.mode > 2) ||
            (processor.kind == MidiProcessorKind::control && !processor.target))
            throw std::runtime_error("Invalid MIDI processor settings");
        if (processor.intervals.size() > 16 || (processor.kind == MidiProcessorKind::chord && processor.intervals.empty()))
            throw std::runtime_error("Invalid chord intervals");
        std::set<int32_t> intervals;
        for (auto interval : processor.intervals)
            if (interval < -127 || interval > 127 || !intervals.insert(interval).second)
                throw std::runtime_error("Invalid chord interval");
        MidiProcessorRuntime runtime;
        if (processor.kind == MidiProcessorKind::control) {
            auto found = std::lower_bound(parameters.begin(), parameters.end(), processor.target,
                [](const auto& parameter, uint64_t key) { return parameter.key < key; });
            if (found != parameters.end() && found->key == processor.target)
                runtime.parameter = uint32_t(found - parameters.begin());
        }
        midi_clocked |= input_count != 0;
        midi_processors.push_back(runtime);
    }
    // Group boundaries can hide cycles from the document's direct-edge check.
    std::vector<uint8_t> visited(spec.midi_processors.size());
    std::function<void(size_t, uint32_t)> visit_midi = [&](size_t index, uint32_t depth) {
        if (visited[index] == 1 || depth > 32) throw std::runtime_error("MIDI processor cycle or depth exceeds 32");
        if (visited[index] == 2) return;
        visited[index] = 1;
        for (const auto& route : spec.routes)
            if (route.source == spec.midi_processors[index].source && route.processor >= 0)
                visit_midi(size_t(route.processor), depth + 1);
        visited[index] = 2;
    };
    for (size_t i = 0; i < visited.size(); ++i) visit_midi(i, 0);
    validate_sequences(spec.sequences);
    sequences.resize(spec.sequences.size());
    if (spec.waves.size() > 64) throw std::runtime_error("Wave lane capacity exceeded");
    std::set<uint64_t> wave_keys;
    for (const auto& lane : spec.waves) {
        if (!lane.key || !wave_keys.insert(lane.key).second || lane.patterns.size() > 64 || lane.clips.size() > 256)
            throw std::runtime_error("Invalid Wave lane");
        std::set<uint64_t> ids;
        for (const auto& p : lane.patterns) {
            if (!p.key || !ids.insert(p.key).second || !std::isfinite(p.length) || p.length <= 0 ||
                p.length > 1e6 || p.start >= p.end || (p.sample != UINT32_MAX &&
                (p.sample >= spec.samples.size() || p.end > spec.samples[p.sample].info.frames)))
                throw std::runtime_error("Invalid Wave source");
        }
        double end = 0;
        for (const auto& clip : lane.clips) {
            const auto pattern = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                              [&](const auto& p) { return p.key == clip.pattern; });
            if (pattern == lane.patterns.end() || !std::isfinite(clip.beat) || clip.beat < end - 1e-10 ||
                !std::isfinite(clip.length) || clip.length <= 0 || clip.beat + clip.length > 1e6 ||
                !std::isfinite(clip.offset) || clip.offset < 0 || clip.offset >= pattern->length || clip.transpose)
                throw std::runtime_error("Invalid Wave placement");
            end = clip.beat + clip.length;
        }
    }
    waves.resize(spec.waves.size());
    if (spec.automation.size() > 128)
        throw std::runtime_error("Automation lane capacity exceeded");
    std::set<uint64_t> bound;
    size_t points = 0, scalars = 0;
    for (const auto& lane : spec.automation) {
        if (!lane.key || !std::isfinite(lane.length) || lane.length <= 0 || lane.length > 1e6 ||
            lane.targets.empty() || lane.targets.size() > max_channels || lane.points.empty() ||
            lane.points.size() > 4096)
            throw std::runtime_error("Invalid automation lane");
        points += lane.points.size();
        scalars += lane.points.size() * lane.targets.size();
        if (points > 16384 || scalars > 262144)
            throw std::runtime_error("Automation point capacity exceeded");
        double previous = -1;
        for (const auto& point : lane.points) {
            if (!std::isfinite(point.beat) || point.beat <= previous || point.beat < 0 ||
                point.beat > lane.length || point.values.size() != lane.targets.size())
                throw std::runtime_error("Invalid automation point");
            for (float value : point.values)
                if (!std::isfinite(value) || std::abs(value) > 1e9f)
                    throw std::runtime_error("Invalid automation value");
            previous = point.beat;
        }
        if (lane.points.front().beat != 0)
            throw std::runtime_error("Automation must begin at zero");
        if (lane.patterns.size() > 64 || lane.clips.size() > 256 ||
            (!lane.patterns.empty() && lane.idle.size() != lane.targets.size()))
            throw std::runtime_error("Invalid curve bank");
        std::set<uint64_t> ids;
        for (const auto& pattern : lane.patterns) {
            if (!pattern.key || !ids.insert(pattern.key).second || !std::isfinite(pattern.length) ||
                pattern.length <= 0 || pattern.length > 1e6 || pattern.points.empty() ||
                pattern.points.front().beat != 0)
                throw std::runtime_error("Invalid curve pattern");
            points += pattern.points.size();
            scalars += pattern.points.size() * lane.targets.size();
            if (points > 32768 || scalars > 524288)
                throw std::runtime_error("Curve bank capacity exceeded");
            double last = -1;
            for (const auto& point : pattern.points) {
                if (!std::isfinite(point.beat) || point.beat <= last || point.beat > pattern.length ||
                    point.values.size() != lane.targets.size())
                    throw std::runtime_error("Invalid curve pattern point");
                for (float v : point.values)
                    if (!std::isfinite(v) || std::abs(v) > 1e9f)
                        throw std::runtime_error("Invalid curve value");
                last = point.beat;
            }
        }
        for (float v : lane.idle)
            if (!std::isfinite(v) || std::abs(v) > 1e9f)
                throw std::runtime_error("Invalid idle value");
        double end = 0;
        for (const auto& clip : lane.clips) {
            const auto pattern = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                              [&](const auto& p) { return p.key == clip.pattern; });
            if (pattern == lane.patterns.end() || !std::isfinite(clip.beat) || clip.beat < end - 1e-10 ||
                !std::isfinite(clip.length) || clip.length <= 0 || clip.beat + clip.length > 1e6 ||
                !std::isfinite(clip.offset) || clip.offset < 0 || clip.offset >= pattern->length ||
                clip.transpose)
                throw std::runtime_error("Invalid automation placement");
            end = clip.beat + clip.length;
        }
        AutomationRuntime runtime;
        // A shared source key binds derived curves to a single sequence player.
        // Derive this locally so serialized plans use the existing format.
        for (size_t i = 0; i < spec.sequences.size(); ++i)
            if (spec.sequences[i].source == lane.key) runtime.sequence = uint32_t(i);
        for (auto key : lane.targets) {
            if (!key || !bound.insert(key).second)
                throw std::runtime_error("Duplicate automation target");
            const auto it = std::lower_bound(parameters.begin(), parameters.end(), key,
                                             [](const auto& item, uint64_t key) { return item.key < key; });
            runtime.parameters.push_back(
                it != parameters.end() && it->key == key ? uint32_t(it - parameters.begin()) : UINT32_MAX);
        }
        automation.push_back(std::move(runtime));
    }
}
void validate_sequences(const std::vector<Sequence>& sequences) {
    if (sequences.size() > 64) throw std::runtime_error("Too many sequences");
    size_t sequence_count = 0;
    size_t bank_events = 0;
    for (const auto& s : sequences) {
        sequence_count += s.events.size();
        if (!std::isfinite(s.length) || s.length <= 0 || s.length > 1e6 || s.events.size() > 16384 ||
            sequence_count > 65536)
            throw std::runtime_error("Invalid sequence");
        double previous = -1;
        for (const auto& e : s.events) {
            if (!std::isfinite(e.beat) || e.beat < previous || e.beat < 0 || e.beat > s.length + 1e-10 ||
                !e.note_key || (e.data & 0xff808000u) || ((e.data & 0xf0) != 0x80 && (e.data & 0xf0) != 0x90))
                throw std::runtime_error("Invalid sequence event");
            previous = e.beat;
        }
        if (s.patterns.size() > 64)
            throw std::runtime_error("Too many note patterns");
        std::set<uint64_t> ids;
        for (const auto& p : s.patterns) {
            bank_events += p.events.size();
            if (!p.key || !ids.insert(p.key).second || !std::isfinite(p.length) || p.length < .015625 ||
                p.length > 65536 || p.events.size() > 2048 || bank_events > 65536)
                throw std::runtime_error("Invalid note pattern");
            double last = -1;
            for (const auto& e : p.events) {
                if (!std::isfinite(e.beat) || e.beat < last || e.beat < 0 || e.beat > p.length + 1e-10 ||
                    !e.note_key || (e.data & 0xff808000u) ||
                    ((e.data & 0xf0) != 0x80 && (e.data & 0xf0) != 0x90))
                    throw std::runtime_error("Invalid pattern event");
                last = e.beat;
            }
        }
    }
}
#include "recording.inc"
Renderer::Renderer(bool external_output, uint32_t quantum)
    : monitor_(std::make_unique<Monitor>()),
      performance_(std::make_unique<SpscQueue<PerformanceEvent, max_events>>()),
      midi_take_(std::make_unique<MidiTake>()),
      external_output_(external_output),
      quantum_(quantum > 0 && quantum <= render_quantum ? quantum : render_quantum) {
    replay_.events.reserve(2 * midi_take_->notes.size());
}
Renderer::~Renderer() {
    delete pending_sequences_.exchange(nullptr);
    delete retired_sequences_.exchange(nullptr);
    delete pending_.exchange(nullptr);
    delete retired_.exchange(nullptr);
    delete active_;
}
void Renderer::collect() {
    delete retired_sequences_.exchange(nullptr, std::memory_order_acq_rel);
    delete retired_.exchange(nullptr, std::memory_order_acq_rel);
}
void Renderer::submit_sequences(std::unique_ptr<SequenceUpdate> update) {
    collect();
    delete pending_sequences_.exchange(update.release(), std::memory_order_acq_rel);
}
void Renderer::submit(std::unique_ptr<PreparedPlan> plan) {
    for (const auto& sample : plan->spec.samples)
        if (!sample.pcm) throw std::runtime_error("Unresolved sample");
    monitor_->prepare(plan->spec);
    collect();
    delete pending_.exchange(plan.release(), std::memory_order_acq_rel);
}
bool Renderer::enqueue(const Event& event) noexcept {
    if (!std::isfinite(event.value) || !incoming_.push(event)) {
        ++dropped_;
        if (event.kind == EventKind::midi || event.kind == EventKind::control_midi)
            panic();
        return false;
    }
    return true;
}
void Renderer::all_notes_off(uint64_t source, uint64_t origin) noexcept {
    if (!active_)
        return;
    if (!source)
        for (auto op : active_->spec.root.calls)
            if (active_->spec.root.ops[op].kernel == Kernel::sample)
                active_->states[op].current = 0;
    // Include processor outputs so disconnected sources cannot leave sustained
    // voices or device controllers alive downstream of a chord/arp chain.
    std::array<uint64_t, 129> affected{};
    size_t affected_count = 0;
    if (source) affected[affected_count++] = source;
    const auto affected_source = [&](uint64_t key) {
        return !source || std::find(affected.begin(), affected.begin() + affected_count, key) != affected.begin() + affected_count;
    };
    for (size_t i = 0; i < affected_count; ++i)
        for (const auto& route : active_->spec.routes)
            if (route.source == affected[i] && route.processor >= 0) {
                const auto output = active_->spec.midi_processors[size_t(route.processor)].source;
                if (!affected_source(output)) affected[affected_count++] = output;
            }
    for (size_t i = 0; i < active_->spec.native_plugins.size(); ++i)
        if (!source || std::any_of(active_->spec.routes.begin(), active_->spec.routes.end(), [&](const Route& route) {
                return route.native_plugin == int32_t(i) && affected_source(route.source);
            })) active_->spec.native_plugins[i].processor->panic();
    if (!source) monitor_->silence(0, 0, render_frame_);
    else for (size_t i = 0; i < affected_count; ++i) monitor_->silence(affected[i], origin, render_frame_);
    const auto pending_end = std::remove_if(scheduled_.begin(), scheduled_.begin() + scheduled_count_, [&](const Event& event) {
        return (event.kind == EventKind::midi || event.kind == EventKind::control_midi) && affected_source(event.source) && (!source || event.origin == origin) &&
            std::any_of(active_->spec.midi_processors.begin(), active_->spec.midi_processors.end(),
                [&](const auto& processor) { return event.source == processor.source; });
    });
    scheduled_count_ = uint32_t(pending_end - scheduled_.begin());
    std::make_heap(scheduled_.begin(), scheduled_.begin() + scheduled_count_, later);
    for (uint32_t i = 0; i < active_->midi_processors.size(); ++i) {
        const auto& spec = active_->spec.midi_processors[i];
        auto& state = active_->midi_processors[i];
        bool removed = !source;
        for (uint32_t n = 0; n < state.held_count;) {
            if (source && (!affected_source(state.held[n].source) || state.held[n].origin != origin)) { ++n; continue; }
            removed = true;
            if (spec.kind == MidiProcessorKind::chord) {
                auto off = state.held[n];
                off.frame = render_frame_;
                off.data = (off.data & 0x7f0f) | 0x80;
                midi_processor(i, off);
            } else {
                std::move(state.held.begin() + n + 1, state.held.begin() + state.held_count, state.held.begin() + n);
                --state.held_count;
            }
        }
        for (auto& pedal : state.pedals)
            if (!source || (affected_source(pedal.source) && pedal.origin == origin)) pedal = {};
        if (!removed) continue;
        release_midi(i, render_frame_);
        state.initialized = false;
        if (!state.held_count) state.step = 0;
        if (spec.kind == MidiProcessorKind::control && spec.mode >= 1 && spec.mode <= 3) {
            if (state.held_count) {
                const auto data = state.held[state.held_count - 1].data;
                state.value = spec.mode == 1 ? float((data >> 8) & 127) : spec.mode == 2 ? float((data >> 16) & 127) / 127 : 1;
            } else if (spec.mode != 1) state.value = 0;
        }
    }
    for (auto& inst : active_->instruments) {
        for (auto& v : inst.voices)
            if (!source || (affected_source(v.source) && v.origin == origin)) {
                v.gate = false;
                v.sustained = false;
                v.active = false;
            }
        for (auto& c : inst.controllers)
            if (!source || (c.origin == origin && affected_source(c.source)))
                c = {};
    }
    // Virtual disconnects send their held note-offs through the control engine.
    if (external_output_ && !origin)
        for (const auto& route : active_->spec.routes)
            if (route.endpoint && affected_source(route.source))
                for (uint32_t channel = 0; channel < 16; ++channel) {
                    Event e;
                    e.kind = EventKind::midi;
                    e.source = route.endpoint;
                    e.frame = render_frame_;
                    e.data = (0xb0 | channel) | (120 << 8);
                    if (!outgoing_.push(e)) {
                        ++dropped_;
                        output_panic_.store(true, std::memory_order_release);
                    }
                }
}
void Renderer::activate() noexcept {
    if (retired_.load(std::memory_order_acquire))
        return;
    auto* next = pending_.exchange(nullptr, std::memory_order_acq_rel);
    if (!next)
        return;
    if (active_) {
        for (size_t i = 0; i < next->spec.osc_outputs.size(); ++i)
            for (size_t j = 0; j < active_->spec.osc_outputs.size(); ++j)
                if (next->spec.osc_outputs[i].key == active_->spec.osc_outputs[j].key)
                    next->osc_outputs[i] = active_->osc_outputs[j];
        // Sorted locations turn migration into bounded linear work, with vector swaps only.
        size_t a = 0, b = 0;
        while (a < active_->locations.size() && b < next->locations.size()) {
            auto& old = active_->locations[a];
            auto& fresh = next->locations[b];
            if (old.identity() < fresh.identity()) {
                ++a;
                continue;
            }
            if (fresh.identity() < old.identity()) {
                ++b;
                continue;
            }
            if (old.state->memory.size() == fresh.state->memory.size())
                std::swap(*old.state, *fresh.state);
            if (active_->spec.sample_rate != next->spec.sample_rate)
                fresh.state->coefficients_valid = false;
            ++a;
            ++b;
        }
        size_t old_parameter = 0, new_parameter = 0;
        while (old_parameter < active_->parameters.size() && new_parameter < next->parameters.size()) {
            const auto& old = active_->parameters[old_parameter];
            auto& fresh = next->parameters[new_parameter];
            if (old.key < fresh.key) {
                ++old_parameter;
                continue;
            }
            if (fresh.key < old.key) {
                ++new_parameter;
                continue;
            }
            fresh.current = old.current;
            if (old.authored == fresh.authored || old.target_revision > next->spec.revision) {
                fresh.target = old.target;
                fresh.target_revision = old.target_revision;
            }
            ++old_parameter;
            ++new_parameter;
        }
        // MIDI wiring changes reset note ownership; unrelated audio changes preserve voices.
        bool same_routes = active_->spec.routes.size() == next->spec.routes.size() &&
                           active_->spec.midi_processors == next->spec.midi_processors &&
                           active_->spec.native_plugins.size() == next->spec.native_plugins.size();
        if (same_routes)
            for (size_t i = 0; i < active_->spec.native_plugins.size(); ++i)
                if (active_->spec.native_plugins[i].processor != next->spec.native_plugins[i].processor)
                    same_routes = false;
        if (same_routes)
            for (size_t i = 0; i < active_->spec.routes.size(); ++i) {
                auto& x = active_->spec.routes[i];
                auto& y = next->spec.routes[i];
                if (x.source != y.source || x.instrument != y.instrument || x.endpoint != y.endpoint ||
                    x.capture != y.capture || x.processor != y.processor || x.native_plugin != y.native_plugin || x.steps.size() != y.steps.size()) {
                    same_routes = false;
                    break;
                }
                for (size_t j = 0; j < x.steps.size(); ++j)
                    if (x.steps[j].transpose != y.steps[j].transpose ||
                        x.steps[j].channel != y.steps[j].channel || x.steps[j].low != y.steps[j].low ||
                        x.steps[j].high != y.steps[j].high)
                        same_routes = false;
            }
        if (!same_routes) {
            all_notes_off();
            reset_players(true, true);
        }
        // Live selection belongs to the lane, independently of its MIDI routes
        // and compiled note cursors. Keep it through edits to surviving nodes.
        const auto migrate_player = [&](uint64_t source, ClipPlayer player, const auto& patterns) {
            bool changed = !same_routes;
            const auto exists = [&](uint64_t key) {
                return std::any_of(patterns.begin(), patterns.end(), [&](const auto& p) { return p.key == key; });
            };
            if (player.mode == 1 && !exists(player.pattern)) {
                changed = true;
                player.mode = 2;
                player.pattern = 0;
            }
            if (player.pending && player.pending_mode == 1 && !exists(player.pending_pattern)) {
                changed = true;
                player.pending_mode = 2;
                player.pending_pattern = 0;
            }
            if (!changed) return player;
            performance(PerformanceKind::applied, source, &player);
            if (player.pending && std::isfinite(player.pending_beat)) {
                ClipPlayer queued;
                queued.mode = player.pending_mode;
                queued.pattern = player.pending_pattern;
                queued.start = player.pending_beat;
                queued.loop = player.pending_loop;
                performance(PerformanceKind::queued, source, &queued);
            }
            return player;
        };
        for (size_t old = 0; old < active_->spec.sequences.size(); ++old) {
            const auto& source = active_->spec.sequences[old];
            auto& state = active_->sequences[old];
            const auto found = std::find_if(next->spec.sequences.begin(), next->spec.sequences.end(),
                                            [&](const auto& s) { return s.source == source.source; });
            if (found == next->spec.sequences.end()) {
                if (same_routes) release_sequence(source.source, state);
                continue;
            }
            auto& fresh = next->sequences[size_t(found - next->spec.sequences.begin())];
            const auto same_pattern = [&](uint64_t key) {
                const auto* a = playing_pattern(source, key);
                const auto b = std::find_if(found->patterns.begin(), found->patterns.end(), [&](const auto& p) { return p.key == key; });
                return a && b != found->patterns.end() && *a == *b;
            };
            // Keep held notes and timing when only slots, other patterns or the
            // overridden arrangement changed. Edited notes get fresh cursors.
            if (same_routes && (*found == source || state.player.mode == 2 ||
                                (state.player.mode == 1 && same_pattern(state.player.pattern))))
                fresh = state;
            else if (same_routes)
                release_sequence(source.source, state);
            fresh.player = migrate_player(source.source, state.player, found->patterns);
        }
        for (size_t old = 0; old < active_->spec.automation.size(); ++old) {
            if (active_->automation[old].sequence != UINT32_MAX) continue;
            const auto& source = active_->spec.automation[old];
            const auto found = std::find_if(next->spec.automation.begin(), next->spec.automation.end(),
                                            [&](const auto& a) { return a.key == source.key; });
            if (found != next->spec.automation.end())
                next->automation[size_t(found - next->spec.automation.begin())].player =
                    migrate_player(source.key, active_->automation[old].player, found->patterns);
        }
        for (size_t old = 0; old < active_->waves.size(); ++old) {
            const auto& source = active_->spec.waves[old];
            const auto found = std::find_if(next->spec.waves.begin(), next->spec.waves.end(),
                                            [&](const auto& lane) { return lane.key == source.key; });
            if (found != next->spec.waves.end())
                next->waves[size_t(found - next->spec.waves.begin())] =
                    migrate_player(source.key, active_->waves[old], found->patterns);
        }
        if (same_routes) {
            // Copy downstream state after releasing any changed sequence notes.
            for (size_t i = 0; i < next->midi_processors.size(); ++i) {
                const auto parameter = next->midi_processors[i].parameter;
                next->midi_processors[i] = active_->midi_processors[i];
                next->midi_processors[i].parameter = parameter;
            }
            for (size_t i = 0; i < next->instruments.size(); ++i)
                for (size_t j = 0; j < active_->instruments.size(); ++j)
                    if (next->spec.instruments[i].key == active_->spec.instruments[j].key) {
                        auto& n = next->instruments[i];
                        auto& o = active_->instruments[j];
                        n.controllers = o.controllers;
                        for (size_t v = 0; v < std::min(n.voices.size(), o.voices.size()); ++v) {
                            auto& dest = n.voices[v];
                            auto& src = o.voices[v];
                            dest.active = src.active;
                            dest.gate = src.gate;
                            dest.sustained = src.sustained;
                            dest.note = src.note;
                            dest.channel = src.channel;
                            dest.source = src.source;
                            dest.origin = src.origin;
                            dest.note_key = src.note_key;
                            dest.age = src.age;
                            dest.velocity = src.velocity;
                            dest.bend = src.bend;
                            dest.released_frames = src.released_frames;
                            dest.tail_level = src.tail_level;
                        }
                    }
        }
    }
    if (tempo_revision_ <= next->spec.revision) {
        tempo_ = next->spec.tempo;
        tempo_revision_ = next->spec.revision;
    }
    auto* old = active_;
    active_ = next;
    replay_source_ = 0;
    graph_revision_ = sequence_revision_ = next->spec.revision;
    retired_.store(old, std::memory_order_release);
    revision_.store(std::max(revision_.load(std::memory_order_relaxed), next->spec.revision),
                    std::memory_order_release);
}
bool Renderer::schedule(Event e) noexcept {
    if (scheduled_count_ == max_events) {
        ++dropped_;
        panic();
        return false;
    }
    e.order = event_order_++;
    scheduled_[scheduled_count_++] = e;
    std::push_heap(scheduled_.begin(), scheduled_.begin() + scheduled_count_, later);
    return true;
}
void Renderer::midi(const Event& input) noexcept {
    if (!active_)
        return;
    if (!midi_depth_) midi_work_ = 0;
    if (midi_depth_ >= 32 || ++midi_work_ > max_events) {
        ++dropped_;
        panic();
        return;
    }
    ++midi_depth_;
    monitor_->midi(input, render_frame_);
    for (const auto& route : active_->spec.routes)
        if (route.source == input.source) {
            Event e = input;
            e.frame = render_frame_;
            uint32_t status = e.data & 0xf0, channel = e.data & 15, d1 = (e.data >> 8) & 127,
                     d2 = (e.data >> 16) & 127;
            bool accepted = true;
            for (const auto& step : route.steps) {
                if (step.channel >= 0 && uint32_t(step.channel) != channel) {
                    accepted = false;
                    break;
                }
                if (status == 0x80 || status == 0x90 || status == 0xa0) {
                    if (int(d1) < step.low || int(d1) > step.high) {
                        accepted = false;
                        break;
                    }
                    int note = int(d1) + step.transpose;
                    if (note < 0 || note > 127) {
                        accepted = false;
                        break;
                    }
                    d1 = uint32_t(note);
                }
            }
            if (!accepted)
                continue;
            e.data = status | channel | (d1 << 8) | (d2 << 16);
            if (route.native_plugin >= 0) {
                active_->spec.native_plugins[size_t(route.native_plugin)].processor->midi(e.data);
                continue;
            }
            if (route.processor >= 0) {
                midi_processor(uint32_t(route.processor), e);
                continue;
            }
            if (route.capture) {
                capture_midi(route.capture, e.data);
                continue;
            }
            if (route.endpoint && external_output_) {
                auto output = e;
                output.source = route.endpoint;
                if (!outgoing_.push(output)) {
                    ++dropped_;
                    output_panic_.store(true, std::memory_order_release);
                    panic();
                }
            }
            if (route.instrument < 0)
                continue;
            auto& inst = active_->instruments[size_t(route.instrument)];
            InstrumentRuntime::Controller* control = nullptr;
            for (auto& c : inst.controllers)
                if (c.source == e.source && c.origin == e.origin && c.channel == channel) {
                    control = &c;
                    break;
                }
            if (!control)
                for (auto& c : inst.controllers)
                    if (!c.source) {
                        c.source = e.source;
                        c.origin = e.origin;
                        c.channel = uint8_t(channel);
                        control = &c;
                        break;
                    }
            if (!control) {
                ++dropped_;
                continue;
            }
            if (status == 0x90 && d2) {
                Voice* voice = nullptr;
                for (auto& v : inst.voices)
                    if (!v.active) {
                        voice = &v;
                        break;
                    }
                if (!voice)
                    voice = &*std::min_element(inst.voices.begin(), inst.voices.end(),
                                               [](const Voice& a, const Voice& b) { return a.age < b.age; });
                for (auto& s : voice->states) {
                    s.phase = 0;
                    s.aux = 0;
                    s.cursor = 0;
                    s.cache[6] = 0;
                    s.cache[7] = 0;
                    ++s.epoch;
                }
                const auto& program = active_->spec.instruments[size_t(route.instrument)].program;
                const uint64_t note_age = ++age_;
                for (size_t i = 0; i < program.ops.size(); ++i) {
                    if (program.ops[i].kernel != Kernel::parameter)
                        voice->states[i].current = 0;
                    if (program.ops[i].kernel == Kernel::noise || program.ops[i].kernel == Kernel::string_resonator || program.ops[i].kernel == Kernel::random_smooth || program.ops[i].kernel == Kernel::burst || program.ops[i].kernel == Kernel::colored_noise || program.ops[i].kernel == Kernel::dust || program.ops[i].kernel == Kernel::stiff_string) {
                        // Silent release padding depends on block boundaries. Seed each
                        // new note independently so that padding cannot alter its sound.
                        const uint64_t seed = program.ops[i].key ^ (note_age * 0x9e3779b97f4a7c15ull);
                        voice->states[i].random = uint32_t(seed ^ (seed >> 32)) | 1;
                    }
                }
                voice->active = voice->gate = true;
                voice->sustained = false;
                voice->note = uint8_t(d1);
                voice->channel = uint8_t(channel);
                voice->source = e.source;
                voice->origin = e.origin;
                voice->note_key = e.key;
                voice->velocity = float(d2) / 127;
                voice->bend = control->bend;
                voice->age = note_age;
                voice->released_frames = 0;
                voice->tail_level = 0;
            } else if (status == 0x80 || (status == 0x90 && !d2)) {
                Voice* match = nullptr;
                for (auto& v : inst.voices)
                    if (v.active && v.gate && !v.sustained && v.source == e.source && v.origin == e.origin && v.channel == channel &&
                        v.note == d1 && (!e.key || e.key == v.note_key) && (!match || v.age < match->age))
                        match = &v;
                if (match) {
                    if (control->sustain)
                        match->sustained = true;
                    else
                        match->gate = false;
                }
            } else if (status == 0xb0 && d1 == 64) {
                control->sustain = d2 >= 64;
                if (!control->sustain)
                    for (auto& v : inst.voices)
                        if (v.source == e.source && v.origin == e.origin && v.channel == channel && v.sustained) {
                            v.gate = false;
                            v.sustained = false;
                        }
            } else if (status == 0xb0 && (d1 == 120 || d1 == 123)) {
                for (auto& v : inst.voices)
                    if (v.source == e.source && v.origin == e.origin && v.channel == channel) {
                        v.gate = false;
                        v.sustained = false;
                        if (d1 == 120)
                            v.active = false;
                    }
            } else if (status == 0xe0) {
                control->bend = (float(d1 + (d2 << 7)) - 8192) / 8192;
                for (auto& v : inst.voices)
                    if (v.source == e.source && v.origin == e.origin && v.channel == channel)
                        v.bend = control->bend;
            }
        }
    --midi_depth_;
}
void Renderer::dispatch(const Event& e) noexcept {
    switch (e.kind) {
    case EventKind::control_midi: {
        capture_midi(e.source, e.data);
        auto note = e;
        note.kind = EventKind::midi;
        midi(note);
        break;
    }
    case EventKind::midi:
        midi(e);
        break;
    case EventKind::parameter:
        if (active_) {
            const auto parameter =
                std::lower_bound(active_->parameters.begin(), active_->parameters.end(), e.key,
                                 [](const auto& item, uint64_t key) { return item.key < key; });
            if (parameter != active_->parameters.end() && parameter->key == e.key) {
                parameter->target = e.value;
                parameter->target_revision = e.revision;
            }
            revision_.store(std::max(revision_.load(std::memory_order_relaxed), e.revision),
                            std::memory_order_release);
        }
        break;
    case EventKind::panic:
        all_notes_off();
        reset_players(true);
        scheduled_count_ = 0;
        break;
    case EventKind::source_offline:
        all_notes_off(e.source, e.origin);
        {
            auto end = std::remove_if(scheduled_.begin(), scheduled_.begin() + scheduled_count_,
                                      [&](const Event& pending) {
                                          // A new owner may already have queued notes after the release.
                                          return pending.source == e.source && pending.origin == e.origin &&
                                                 (pending.kind == EventKind::midi || pending.kind == EventKind::control_midi) && pending.order < e.order;
                                      });
            scheduled_count_ = uint32_t(end - scheduled_.begin());
            std::make_heap(scheduled_.begin(), scheduled_.begin() + scheduled_count_, later);
        }
        break;
    case EventKind::play:
        playing_ = true;
        break;
    case EventKind::stop:
    case EventKind::seek: {
        const bool stop = e.kind == EventKind::stop;
        reset_players(false, stop);
        if (stop) playing_ = false;
        else {
            beat_ = std::max(0.0f, e.value);
            beat_error_ = 0;
        }
        all_notes_off();
        // Discard the old timeline, preserving commands submitted after the
        // transport change (e.g. seek and play in the same audio callback).
        auto end = std::remove_if(scheduled_.begin(), scheduled_.begin() + scheduled_count_,
                                  [&](const Event& pending) { return pending.order < e.order; });
        scheduled_count_ = uint32_t(end - scheduled_.begin());
        std::make_heap(scheduled_.begin(), end, later);
        break;
    }
    case EventKind::clip:
        if (active_) {
            auto stage = [&](ClipPlayer& p) {
                p.pending = true;
                p.pending_mode = e.data & 3;
                p.pending_pattern = e.key;
                p.pending_loop = !(e.data & 4);
                p.pending_beat = INFINITY;
                p.pending_batch = e.origin;
            };
            for (size_t i = 0; i < active_->spec.sequences.size(); ++i)
                if (active_->spec.sequences[i].source == e.source)
                    stage(active_->sequences[i].player);
            for (size_t i = 0; i < active_->spec.automation.size(); ++i)
                if (active_->automation[i].sequence == UINT32_MAX && active_->spec.automation[i].key == e.source)
                    stage(active_->automation[i].player);
            for (size_t i = 0; i < active_->waves.size(); ++i)
                if (active_->spec.waves[i].key == e.source) stage(active_->waves[i]);
        }
        break;
    case EventKind::clip_commit:
        if (active_) {
            const double when =
                e.value > 0 ? std::ceil((beat_ - 1e-9) / e.value) * e.value : beat_;
            auto admit = [&](uint64_t source, ClipPlayer& p) {
                if (!p.pending || p.pending_batch != e.origin)
                    return;
                p.pending_beat = std::max(beat_, when);
                ClipPlayer queued;
                queued.mode = p.pending_mode;
                queued.pattern = p.pending_pattern;
                queued.start = p.pending_beat;
                queued.loop = p.pending_loop;
                performance(PerformanceKind::queued, source, &queued);
            };
            for (size_t i = 0; i < active_->spec.sequences.size(); ++i)
                admit(active_->spec.sequences[i].source, active_->sequences[i].player);
            for (size_t i = 0; i < active_->spec.automation.size(); ++i)
                admit(active_->spec.automation[i].key, active_->automation[i].player);
            for (size_t i = 0; i < active_->waves.size(); ++i)
                admit(active_->spec.waves[i].key, active_->waves[i]);
            playing_ = true;
        }
        break;
    case EventKind::record:
        if (e.value > 0 && !recording_ && !record_pending_) {
            midi_take_->reset();
            record_pending_ = true;
            record_source_ = e.source;
            record_pattern_ = e.key;
            record_action_ = RecordAction(e.data);
            const double quantum = e.value - 1;
            record_beat_ = quantum > 0 ? std::max(beat_, std::ceil((beat_ - 1e-9) / quantum) * quantum) : beat_;
            playing_ = true;
            capture_recent();
        } else if (e.value <= 0)
            finish_recording(e.key);
        break;
    case EventKind::tempo:
        tempo_ = std::clamp(e.value, 1.0f, 1000.0f);
        tempo_revision_ = e.revision;
        revision_.store(std::max(revision_.load(std::memory_order_relaxed), e.revision),
                        std::memory_order_release);
        break;
    }
}
#include "sequence_render.inc"
#include "midi_render.inc"
void Renderer::render_parameters(uint32_t frames) noexcept {
    const float smoothing = std::min(1.0f, 1.0f / (0.003f * active_->spec.sample_rate));
    for (auto& parameter : active_->parameters) {
        if (parameter.immediate) parameter.current = parameter.target;
        if (parameter.current == parameter.target)
            std::fill_n(parameter.values.data(), frames, parameter.current);
        else
            for (uint32_t j = 0; j < frames; ++j) {
                parameter.current += (parameter.target - parameter.current) * smoothing;
                parameter.values[j] = parameter.current;
            }
    }
    for (const auto& state : active_->midi_processors)
        if (state.parameter != UINT32_MAX)
            std::fill_n(active_->parameters[state.parameter].values.data(), frames, state.value);
    const double step = playing_ ? double(tempo_) / (60.0 * active_->spec.sample_rate) : 0;
    for (size_t lane_index = 0; lane_index < active_->automation.size(); ++lane_index) {
        const auto& lane = active_->spec.automation[lane_index];
        auto& runtime = active_->automation[lane_index];
        if (runtime.sequence != UINT32_MAX && !playing_) continue;
        const auto& player = runtime.sequence == UINT32_MAX ? runtime.player
                                                           : active_->sequences[runtime.sequence].player;
        if (!lane.patterns.empty()) {
            auto next_clip = std::upper_bound(lane.clips.begin(), lane.clips.end(), beat_,
                                              [](double beat, const auto& clip) { return beat < clip.beat; });
            const ClipPlacement* clip = next_clip == lane.clips.begin() ? nullptr : &*std::prev(next_clip);
            const CurvePattern* pattern = nullptr;
            uint64_t previous_key = 0;
            double previous_local = -1;
            size_t point_index = 0;
            for (uint32_t j = 0; j < frames; ++j) {
                double local = beat_ + j * step;
                uint64_t key = 0;
                bool loop = false;
                if (player.mode == 1) {
                    key = player.pattern;
                    local -= player.start;
                    loop = player.loop;
                } else if (player.mode == 0) {
                    while (next_clip != lane.clips.end() && next_clip->beat <= local)
                        clip = &*next_clip++;
                    if (clip && local < clip->beat + clip->length) {
                        key = clip->pattern;
                        local = local - clip->beat + clip->offset;
                        loop = clip->loop;
                    }
                }
                if (key != previous_key) {
                    const auto found = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                                    [&](const auto& p) { return p.key == key; });
                    pattern = found == lane.patterns.end() ? nullptr : &*found;
                    previous_key = key;
                    previous_local = -1;
                }
                if (pattern) {
                    if (loop)
                        local = std::fmod(std::max(0.0, local), pattern->length);
                    if (previous_local < 0 || local < previous_local) {
                        const auto after =
                            std::upper_bound(pattern->points.begin(), pattern->points.end(), local + 1e-10,
                                             [](double b, const auto& p) { return b < p.beat; });
                        point_index = after == pattern->points.begin()
                                          ? 0
                                          : size_t(after - pattern->points.begin() - 1);
                    }
                    while (point_index + 1 < pattern->points.size() &&
                           pattern->points[point_index + 1].beat <= local + 1e-10)
                        ++point_index;
                    previous_local = local;
                    const auto& a = pattern->points[point_index];
                    const auto& b = pattern->points[std::min(point_index + 1, pattern->points.size() - 1)];
                    // A last-bit change in an interpolated pitch can accumulate
                    // phase over a held vowel. Resolve speech at the point
                    // lookup tolerance regardless of host block boundaries.
                    if (runtime.sequence != UINT32_MAX)
                        local = std::round(local * 1e10) * 1e-10;
                    const double t = pattern->linear && b.beat > a.beat
                                         ? std::clamp((local - a.beat) / (b.beat - a.beat), 0.0, 1.0)
                                         : 0;
                    for (size_t c = 0; c < runtime.parameters.size(); ++c)
                        if (runtime.parameters[c] != UINT32_MAX)
                            active_->parameters[runtime.parameters[c]].values[j] =
                                float(a.values[c] + (b.values[c] - a.values[c]) * t);
                }
                // No active curve uses the node's authored idle output.
            }
            continue;
        }
        for (uint32_t j = 0; j < frames; ++j) {
            double local = beat_ + j * step;
            if (lane.loop) {
                const double cycle = std::floor((local + 1e-10) / lane.length);
                local = std::max(0.0, local - cycle * lane.length);
            }
            if (runtime.last_beat < 0 || local < runtime.last_beat) {
                const auto after =
                    std::upper_bound(lane.points.begin(), lane.points.end(), local + 1e-10,
                                     [](double beat, const auto& point) { return beat < point.beat; });
                runtime.cursor = uint32_t(after - lane.points.begin() - 1);
            }
            while (runtime.cursor + 1 < lane.points.size() &&
                   lane.points[runtime.cursor + 1].beat <= local + 1e-10)
                ++runtime.cursor;
            runtime.last_beat = local;
            const auto& a = lane.points[runtime.cursor];
            const auto& b = lane.points[std::min(size_t(runtime.cursor) + 1, lane.points.size() - 1)];
            const double t = lane.linear && b.beat > a.beat
                                 ? std::clamp((local - a.beat) / (b.beat - a.beat), 0.0, 1.0)
                                 : 0;
            for (size_t c = 0; c < runtime.parameters.size(); ++c)
                if (runtime.parameters[c] != UINT32_MAX)
                    active_->parameters[runtime.parameters[c]].values[j] =
                        float(a.values[c] + (double(b.values[c]) - a.values[c]) * t);
        }
    }
}
void Renderer::run_program(const Program& p, std::span<const uint32_t> calls, std::vector<State>& states,
                           const std::vector<float*>& buffers, CoefficientBank& coefficients, Voice* voice,
                           const float* const* inputs, uint32_t input_channels, uint32_t offset,
                           uint32_t frames, const float* const* external) noexcept {
    const float sr = active_->spec.sample_rate;
    const auto* sine_table = active_->sine_table.data();
    const auto& wavetable_banks = active_->wavetable_banks;
    const std::array<float, render_quantum> zero{};
    for (const auto i : calls) {
        const auto& op = p.ops[i];
        auto& s = states[i];
        auto* out = buffers[i];
        std::array<const float*, 8> in{};
        for (size_t k = 0; k < in.size(); ++k)
            in[k] = op.in[k] >= 0 ? buffers[size_t(op.in[k])] : zero.data();
        auto each = [&](auto kernel) {
            for (uint32_t j = 0; j < frames; ++j) {
                const float value = kernel(j);
                out[j] = std::isfinite(value) ? value : 0;
            }
        };
        switch (op.kernel) {
        case Kernel::wave:
            if (op.value == 0) render_wave(op.arg, out, buffers[i + 1], frames);
            break;
        case Kernel::native_plugin: {
            auto& runtime = active_->native_plugins[op.arg];
            const auto& plugin = active_->spec.native_plugins[op.arg];
            if (runtime.rendered_frame != render_frame_) {
                runtime.rendered_frame = render_frame_;
                for (const auto& [id, buffer] : plugin.parameters)
                    plugin.processor->parameter(id, std::clamp(active_->buffers[buffer][0], 0.f, 1.f));
                float* outputs[] = {runtime.output.data(), runtime.output.data() + render_quantum};
                plugin.processor->process(in.data(), outputs, frames, render_frame_, beat_, tempo_, playing_);
            }
            each([&](uint32_t j) { return runtime.output[uint32_t(op.value) * render_quantum + j]; });
            break;
        }
#include "dsp_cases.inc"
        }
    }
}
void Renderer::run_instrument(uint32_t index, const float* const* inputs, uint32_t input_channels,
                              uint32_t offset, uint32_t frames) noexcept {
    auto& inst = active_->instruments[index];
    if (inst.rendered_frame == render_frame_)
        return;
    inst.rendered_frame = render_frame_;
    inst.output.fill(0);
    if (std::none_of(inst.voices.begin(), inst.voices.end(), [](const Voice& v) { return v.active; }))
        return;
    const auto& spec = active_->spec.instruments[index];
    std::array<const float*, max_channels> external{};
    for (size_t i = 0; i < spec.inputs.size(); ++i)
        external[i] = active_->buffers[spec.inputs[i]];
    run_program(spec.program, inst.shared_calls, inst.shared_states, inst.shared_buffers, inst.coefficients,
                nullptr, inputs, input_channels, offset, frames, external.data());
    for (auto& voice : inst.voices)
        if (voice.active) {
            if (!voice.gate && inst.envelopes.empty() && inst.sample_readers.empty() && !inst.has_tails) {
                voice.active = false;
                continue;
            }
            run_program(spec.program, spec.program.calls, voice.states, voice.buffers, inst.coefficients,
                        &voice, inputs, input_channels, offset, frames, external.data());
            monitor_->capture(int32_t(index), voice.buffers, frames, voice.age);
            for (size_t c = 0; c < spec.program.outputs.size(); ++c) {
                const auto* src = voice.buffers[spec.program.outputs[c]];
                auto* dst = inst.output.data() + c * render_quantum;
                for (uint32_t j = 0; j < frames; ++j)
                    dst[j] += src[j];
                if (inst.has_tails)
                    for (uint32_t j = 0; j < frames; ++j)
                        voice.tail_level = std::max(std::abs(src[j]), voice.tail_level * .9999f);
            }
            if (!voice.gate) {
                voice.released_frames += frames;
                float level = 0;
                for (auto env : inst.envelopes)
                    level = std::max(level, std::abs(voice.states[env].current));
                if (inst.has_tails)
                    level = std::max(level, voice.released_frames < active_->spec.sample_rate * 2 ? 1.0f : voice.tail_level);
                // A one-shot can contain silence and outlast the envelope timeout.
                const bool reading = std::any_of(inst.sample_readers.begin(), inst.sample_readers.end(),
                    [&](auto op) { return voice.states[op].current > 0; });
                if (!reading && (level < 1e-6f ||
                    voice.released_frames > active_->spec.sample_rate * (inst.has_tails ? 60 : 10)))
                    voice.active = false;
            }
        }
}
void Renderer::process(const float* const* inputs, uint32_t input_channels, float* const* outputs,
                       uint32_t channels, uint32_t frames) noexcept {
    activate();
    activate_sequences();
    if (panic_.exchange(false, std::memory_order_acq_rel)) {
        all_notes_off();
        reset_players(true);
        scheduled_count_ = 0;
        Event discard;
        const auto cutoff = panic_through_.load(std::memory_order_acquire);
        for (uint32_t n = 0; n < max_events && incoming_.pop_before(discard, cutoff); ++n) {
        }
    }
    Event e;
    for (uint32_t count = 0; count < 256 && incoming_.pop(e); ++count)
        schedule(e);
    for (uint32_t offset = 0; offset < frames;) {
        if (active_) monitor_->begin(active_->spec, render_frame_);
        uint32_t count = std::min(quantum_, frames - offset);
        // Enable capture before dispatching MIDI timestamped at this boundary.
        recording_boundary(count);
        while (scheduled_count_ && scheduled_[0].frame <= render_frame_ && active_ &&
               scheduled_[0].barrier <= active_->spec.revision) {
            std::pop_heap(scheduled_.begin(), scheduled_.begin() + scheduled_count_, later);
            e = scheduled_[--scheduled_count_];
            dispatch(e);
            recording_boundary(count);
        }
        if (active_ && playing_ && active_->midi_clocked) count = 1;
        if (active_ && playing_)
            clip_players(count);
        if (active_ && playing_)
            for (size_t i = 0; i < active_->spec.sequences.size(); ++i) {
                const auto& sequence = active_->spec.sequences[i];
                auto& state = active_->sequences[i];
                const auto& player = state.player;
                const auto* pattern = player.mode == 1 ? playing_pattern(sequence, player.pattern) : nullptr;
                if (player.mode == 2 || (player.mode == 1 && !pattern))
                    continue;
                const auto& events = player.mode == 1 ? pattern->events : sequence.events;
                const double length = player.mode == 1 ? pattern->length : sequence.length;
                const bool loop = player.mode == 1 ? player.loop : sequence.loop;
                const double origin = player.mode == 1 ? player.start : 0;
                if (events.empty())
                    continue;
                if (!state.initialized) {
                    state.cycle = loop ? uint64_t(std::floor(std::max(0.0, beat_ - origin) / length)) : 0;
                    const double local = beat_ - origin - state.cycle * length;
                    state.cursor = uint32_t(
                        std::lower_bound(events.begin(), events.end(), local - 1e-10,
                                         [](const SequenceEvent& e, double beat) { return e.beat < beat; }) -
                        events.begin());
                    state.initialized = true;
                }
                for (;;) {
                    if (state.cursor == events.size()) {
                        if (!loop)
                            break;
                        state.cursor = 0;
                        ++state.cycle;
                    }
                    const auto& note = events[state.cursor];
                    const double position = origin + state.cycle * length + note.beat;
                    if (position > beat_ + 1e-10) {
                        const double distance = (position - beat_) * 60 * active_->spec.sample_rate / tempo_;
                        count = std::min(count, uint32_t(std::clamp(std::ceil(distance - 1e-7), 1.0,
                                                                    double(render_quantum))));
                        break;
                    }
                    sequence_event(sequence, state, note);
                    ++state.cursor;
                }
            }
        if (scheduled_count_ && scheduled_[0].frame > render_frame_)
            count = uint32_t(std::min<uint64_t>(count, scheduled_[0].frame - render_frame_));
        if (active_) {
            render_parameters(count);
            run_program(active_->spec.root, active_->spec.root.calls, active_->states, active_->buffers,
                        active_->coefficients, nullptr, inputs, input_channels, offset, count, nullptr);
            if (active_->midi_clocked) midi_tick();
            if (osc_) capture_osc(count);
            monitor_->capture(-1, active_->buffers, count);
            monitor_->end(active_->spec, count, render_frame_ + count);
        }
        for (uint32_t c = 0; c < channels; ++c)
            if (outputs && outputs[c]) {
                if (active_ && !active_->spec.root.outputs.empty()) {
                    const auto ref = active_->spec.root.outputs[c % active_->spec.root.outputs.size()];
                    std::copy_n(active_->buffers[ref], count, outputs[c] + offset);
                } else
                    std::fill_n(outputs[c] + offset, count, 0);
            }
        if (active_ && playing_) {
            // Compensated summation keeps long songs independent of callback
            // subdivision, including events that land exactly on a sample.
            const double increment =
                count * double(tempo_) / (60.0 * active_->spec.sample_rate) - beat_error_;
            const double next = beat_ + increment;
            beat_error_ = (next - beat_) - increment;
            beat_ = next;
        }
        if (active_ && active_->spec.bpm >= 0) {
            const float bpm = active_->buffers[active_->spec.bpm][count - 1];
            if (std::isfinite(bpm)) tempo_ = std::clamp(bpm, 1.0f, 1000.0f);
        }
        render_frame_ += count;
        offset += count;
    }
    published_beat_.store(beat_, std::memory_order_relaxed);
    published_tempo_.store(tempo_, std::memory_order_relaxed);
    published_playing_.store(playing_, std::memory_order_relaxed);
    frame_.store(render_frame_, std::memory_order_release);
}
} // namespace sqrctl
