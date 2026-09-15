#include "sqrctl/render.hpp"
#include "sqrctl/monitor.hpp"
#include <algorithm>
#include <cmath>
#include <limits>
#include <set>
#include <stdexcept>
#include <utility>

namespace sqrctl {
namespace {
constexpr double pi = 3.14159265358979323846;
float amplitude_db(float x) noexcept { return 20 * std::log10(std::max(std::abs(x), 1e-6f)); }
float db_amplitude(float x) noexcept { return std::pow(10.0f, std::clamp(x, -120.0f, 60.0f) * .05f); }
float smoothing(float seconds, float sr) noexcept { return seconds <= 0 ? 0 : std::exp(-1 / (std::max(seconds, 1e-6f) * sr)); }
float noise_sample(State& s) noexcept {
    s.random ^= s.random << 13; s.random ^= s.random >> 17; s.random ^= s.random << 5;
    return float(s.random) / 2147483648.0f - 1;
}
float memory_sample(const State& s, uint32_t pos) noexcept { return s.stamps[pos] == s.epoch ? s.memory[pos] : 0; }
float fractional_read(const State& s, float delay) noexcept {
    if (std::abs(delay - std::round(delay)) < .0001f) delay = std::round(delay);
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
bool later(const Event& a, const Event& b) {
    return a.frame > b.frame || (a.frame == b.frame && a.order > b.order);
}
void filter_coefficients(State& s, Kernel kernel, float cutoff, float q, float sr) noexcept {
    cutoff = std::clamp(cutoff, 0.0f, sr * 0.49f);
    if (kernel == Kernel::filter) {
        if (!s.coefficients_valid || cutoff != s.cache[0]) {
            s.cache[0] = cutoff;
            s.cache[1] = 1 - std::exp(-float(2 * pi) * cutoff / sr);
        }
    } else {
        q = std::clamp(q, 0.5f, 20.0f);
        if (!s.coefficients_valid || cutoff != s.cache[0] || q != s.cache[1]) {
            const float g = std::tan(float(pi) * cutoff / sr), k = 1 / q;
            s.cache[0] = cutoff;
            s.cache[1] = q;
            s.cache[2] = 1 / (1 + g * (g + k));
            s.cache[3] = g * s.cache[2];
            s.cache[4] = g * s.cache[3];
            s.cache[5] = k;
        }
    }
    s.coefficients_valid = true;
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
                             op.kernel == Kernel::string_resonator || op.kernel == Kernel::reverb) ? op.arg
                             : op.kernel == Kernel::feedback_read ? feedback_quantum
                                                                  : 0;
        memory += count * 3;
        if (memory > 8 * 1024 * 1024)
            throw std::runtime_error("DSP memory exceeds 32 MiB");
        s.memory.resize(count);
        s.stamps.resize(count);
    }
}
void validate_program(const Program& p, size_t instruments, size_t samples, uint64_t& ops, float sr) {
    ops += p.ops.size();
    if (p.ops.size() > max_operations || ops > 65536 || p.outputs.size() > max_channels)
        throw std::runtime_error("Invalid plan capacity");
    for (size_t i = 0; i < p.ops.size(); ++i) {
        const auto& op = p.ops[i];
        if (uint32_t(op.kernel) > uint32_t(Kernel::mixer_send) || !std::isfinite(op.value))
            throw std::runtime_error("Invalid instruction");
        if (op.kernel == Kernel::parameter && !op.key)
            throw std::runtime_error("Missing parameter identity");
        for (auto input : op.in)
            if (input < -1 || input >= int64_t(i))
                throw std::runtime_error("Invalid instruction dependency");
        if (op.kernel == Kernel::delay && (op.arg < 2 || op.arg > 384001))
            throw std::runtime_error("Invalid delay capacity");
        if ((op.kernel == Kernel::fixed_delay || op.kernel == Kernel::string_resonator || op.kernel == Kernel::reverb) && (op.arg < 2 || op.arg > 384001))
            throw std::runtime_error("Invalid effect capacity");
        if (op.kernel == Kernel::limiter_gain && op.arg > 3840)
            throw std::runtime_error("Invalid limiter lookahead");
        if ((op.kernel == Kernel::follower || op.kernel == Kernel::saturator) && op.arg > 1)
            throw std::runtime_error("Invalid effect mode");
        if (op.kernel == Kernel::lfo && op.arg > 3)
            throw std::runtime_error("Invalid LFO mode");
        if (op.kernel == Kernel::mixer_pan && op.arg > 3)
            throw std::runtime_error("Invalid mixer pan layout");
        if (op.kernel == Kernel::reverb && (op.arg != uint32_t(sr * .2f) + 16 || op.value < 0 || op.value >= 32))
            throw std::runtime_error("Invalid reverb layout");
        if (op.kernel == Kernel::instrument && (op.arg >= instruments || op.value < 0 || op.value >= 32))
            throw std::runtime_error("Invalid instrument reference");
        if (op.kernel == Kernel::sample && op.arg >= samples)
            throw std::runtime_error("Invalid sample reference");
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
PreparedPlan::PreparedPlan(PlanSpec input, bool share_work) : spec(std::move(input)) {
    for (size_t i = 0; i < sine_table.size(); ++i)
        sine_table[i] = float(std::sin(double(i) * 2 * pi / 4096));
    if (!std::isfinite(spec.tempo) || spec.tempo < 1 || spec.tempo > 1000)
        throw std::runtime_error("Invalid tempo");
    if (spec.bpm < -1 || (spec.bpm >= 0 && size_t(spec.bpm) >= spec.root.ops.size()))
        throw std::runtime_error("Invalid master BPM reference");
    if (!std::isfinite(spec.sample_rate) || spec.sample_rate < 8000 || spec.sample_rate > 192000 ||
        spec.instruments.size() > 32 || spec.routes.size() > 512 || spec.sequences.size() > 64 ||
        spec.samples.size() > 128)
        throw std::runtime_error("Invalid plan limits");
    uint64_t operations = 0;
    size_t memory = 0;
    validate_program(spec.root, spec.instruments.size(), spec.samples.size(), operations, spec.sample_rate);
    for (const auto& instrument : spec.instruments) {
        if (!instrument.voices || instrument.voices > max_voices)
            throw std::runtime_error("Invalid instrument capacity");
        validate_program(instrument.program, 0, spec.samples.size(), operations, spec.sample_rate);
        operations += uint64_t(instrument.program.ops.size()) * (instrument.voices - 1);
        if (operations > 65536)
            throw std::runtime_error("Voice state capacity exceeded");
    }
    auto collect_parameters = [&](Program& program) {
        program.calls.clear();
        for (uint32_t i = 0; i < program.ops.size(); ++i) {
            const auto& op = program.ops[i];
            if (op.kernel == Kernel::parameter)
                parameters.push_back({op.key, spec.revision, op.value, op.value, op.value, {}});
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
    for (const auto& sample : spec.samples) {
        memory += sample.size();
        if (memory > 8 * 1024 * 1024)
            throw std::runtime_error("Sample capacity exceeded");
        for (float x : sample)
            if (!std::isfinite(x))
                throw std::runtime_error("Invalid sample value");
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
        for (uint32_t op = 0; op < def.program.ops.size(); ++op)
            if (def.program.ops[op].kernel == Kernel::envelope || def.program.ops[op].kernel == Kernel::adsr)
                inst.envelopes.push_back(op);
        for (const auto& op : def.program.ops)
            inst.has_tails |= op.kernel == Kernel::string_resonator || op.kernel == Kernel::delay || op.kernel == Kernel::reverb;
        inst.voices.resize(def.voices);
        for (uint32_t v = 0; v < def.voices; ++v) {
            auto& voice = inst.voices[v];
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
        if (r.instrument < -1 || r.instrument >= int64_t(instruments.size()) || r.steps.size() > 32)
            throw std::runtime_error("Invalid MIDI route");
        for (const auto& s : r.steps)
            if (s.channel < -1 || s.channel > 15 || s.low < 0 || s.high > 127 || s.low > s.high ||
                s.transpose < -127 || s.transpose > 127)
                throw std::runtime_error("Invalid MIDI transform");
    }
    size_t sequence_count = 0;
    size_t bank_events = 0;
    for (const auto& s : spec.sequences) {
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
    sequences.resize(spec.sequences.size());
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
Renderer::Renderer(bool external_output, uint32_t quantum)
    : monitor_(std::make_unique<Monitor>()),
      performance_(std::make_unique<SpscQueue<PerformanceEvent, max_events>>()),
      external_output_(external_output),
      quantum_(quantum > 0 && quantum <= render_quantum ? quantum : render_quantum) {}
Renderer::~Renderer() {
    delete pending_.exchange(nullptr);
    delete retired_.exchange(nullptr);
    delete active_;
}
void Renderer::collect() {
    delete retired_.exchange(nullptr, std::memory_order_acq_rel);
}
void Renderer::submit(std::unique_ptr<PreparedPlan> plan) {
    monitor_->prepare(plan->spec);
    collect();
    delete pending_.exchange(plan.release(), std::memory_order_acq_rel);
}
bool Renderer::enqueue(const Event& event) noexcept {
    if (!std::isfinite(event.value) || !incoming_.push(event)) {
        ++dropped_;
        if (event.kind == EventKind::midi)
            panic();
        return false;
    }
    return true;
}
void Renderer::all_notes_off(uint64_t source, uint64_t origin) noexcept {
    if (!active_)
        return;
    for (auto& inst : active_->instruments) {
        for (auto& v : inst.voices)
            if (!source || (v.source == source && v.origin == origin)) {
                v.gate = false;
                v.sustained = false;
                v.active = false;
            }
        for (auto& c : inst.controllers)
            if (!source || (!origin && c.source == source))
                c = {};
    }
    // Virtual disconnects send their held note-offs through the control engine.
    if (external_output_ && !origin)
        for (const auto& route : active_->spec.routes)
            if (route.endpoint && (!source || route.source == source))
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
        bool same_routes = active_->spec.routes.size() == next->spec.routes.size();
        if (same_routes)
            for (size_t i = 0; i < active_->spec.routes.size(); ++i) {
                auto& x = active_->spec.routes[i];
                auto& y = next->spec.routes[i];
                if (x.source != y.source || x.instrument != y.instrument || x.endpoint != y.endpoint ||
                    x.capture != y.capture || x.steps.size() != y.steps.size()) {
                    same_routes = false;
                    break;
                }
                for (size_t j = 0; j < x.steps.size(); ++j)
                    if (x.steps[j].transpose != y.steps[j].transpose ||
                        x.steps[j].channel != y.steps[j].channel || x.steps[j].low != y.steps[j].low ||
                        x.steps[j].high != y.steps[j].high)
                        same_routes = false;
            }
        if (same_routes) {
            // Saving a take or editing another pattern must not interrupt a
            // Live pattern whose compiled content and pending launch are intact.
            const auto live_unchanged = [](const auto& before, const auto& after, const ClipPlayer& player) {
                const auto same_pattern = [&](uint64_t key) {
                    const auto a = std::find_if(before.patterns.begin(), before.patterns.end(), [&](const auto& p) { return p.key == key; });
                    const auto b = std::find_if(after.patterns.begin(), after.patterns.end(), [&](const auto& p) { return p.key == key; });
                    return a != before.patterns.end() && b != after.patterns.end() && *a == *b;
                };
                return player.mode && (player.mode == 2 || same_pattern(player.pattern)) &&
                    (!player.pending || player.pending_mode != 1 || same_pattern(player.pending_pattern));
            };
            for (size_t old = 0; old < active_->spec.sequences.size(); ++old) {
                const auto& source = active_->spec.sequences[old];
                auto found = std::find_if(next->spec.sequences.begin(), next->spec.sequences.end(),
                                          [&](const auto& s) { return s.source == source.source; });
                if (found != next->spec.sequences.end() &&
                    (*found == source || live_unchanged(source, *found, active_->sequences[old].player)))
                    next->sequences[size_t(found - next->spec.sequences.begin())] = active_->sequences[old];
                else {
                    release_sequence(source.source, active_->sequences[old]);
                    ClipPlayer reset;
                    performance(PerformanceKind::applied, source.source, &reset);
                }
            }
            for (size_t old = 0; old < active_->spec.automation.size(); ++old) {
                const auto& source = active_->spec.automation[old];
                auto found = std::find_if(next->spec.automation.begin(), next->spec.automation.end(),
                                          [&](const auto& a) { return a.key == source.key; });
                if (found != next->spec.automation.end() && source.targets == found->targets &&
                    (*found == source || live_unchanged(source, *found, active_->automation[old].player)))
                    next->automation[size_t(found - next->spec.automation.begin())].player =
                        active_->automation[old].player;
                else {
                    ClipPlayer reset;
                    performance(PerformanceKind::applied, source.key, &reset);
                }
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
        } else {
            all_notes_off();
            reset_players(true);
        }
    }
    if (tempo_revision_ <= next->spec.revision) {
        tempo_ = next->spec.tempo;
        tempo_revision_ = next->spec.revision;
    }
    auto* old = active_;
    active_ = next;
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
    monitor_->midi(input);
    for (const auto& route : active_->spec.routes)
        if (route.source == input.source) {
            Event e = input;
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
            if (route.capture) {
                if (recording_ && record_source_ == route.capture) {
                    PerformanceEvent note{
                        PerformanceKind::note, 0, route.capture, 0, render_frame_, beat_, 0, true, e.data};
                    if (!performance_->push(note))
                        performance_overflow_.store(true, std::memory_order_release);
                }
                continue;
            }
            if (route.endpoint && external_output_) {
                e.source = route.endpoint;
                if (!outgoing_.push(e)) {
                    ++dropped_;
                    output_panic_.store(true, std::memory_order_release);
                    panic();
                }
            }
            if (route.instrument < 0)
                continue;
            auto& inst = active_->instruments[size_t(route.instrument)];
            InstrumentRuntime::Controller virtual_control;
            InstrumentRuntime::Controller* control = input.origin ? &virtual_control : nullptr;
            if (!input.origin)
                for (auto& c : inst.controllers)
                    if (c.source == e.source && c.channel == channel) {
                        control = &c;
                        break;
                    }
            if (!control)
                for (auto& c : inst.controllers)
                    if (!c.source) {
                        c.source = e.source;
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
                    if (program.ops[i].kernel == Kernel::noise || program.ops[i].kernel == Kernel::string_resonator || program.ops[i].kernel == Kernel::random_smooth) {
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
                control->bend = (float(d1 + (d2 << 7)) - 8192) / 8192 * 2;
                for (auto& v : inst.voices)
                    if (v.source == e.source && v.origin == e.origin && v.channel == channel)
                        v.bend = control->bend;
            }
        }
}
void Renderer::dispatch(const Event& e) noexcept {
    switch (e.kind) {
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
                                                 pending.kind == EventKind::midi && pending.order < e.order;
                                      });
            scheduled_count_ = uint32_t(end - scheduled_.begin());
            std::make_heap(scheduled_.begin(), scheduled_.begin() + scheduled_count_, later);
        }
        break;
    case EventKind::play:
        playing_ = true;
        break;
    case EventKind::stop:
        reset_players();
        playing_ = false;
        all_notes_off();
        scheduled_count_ = 0;
        break;
    case EventKind::seek:
        reset_players();
        beat_ = std::max(0.0f, e.value);
        beat_error_ = 0;
        all_notes_off();
        scheduled_count_ = 0;
        break;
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
                if (active_->spec.automation[i].key == e.source)
                    stage(active_->automation[i].player);
        }
        break;
    case EventKind::clip_commit:
        if (active_) {
            const double when =
                playing_ && e.value > 0 ? std::ceil((beat_ - 1e-9) / e.value) * e.value : beat_;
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
            playing_ = true;
        }
        break;
    case EventKind::record:
        if (e.value > 0 && !recording_) {
            recording_ = true;
            record_source_ = e.source;
            playing_ = true;
            performance(PerformanceKind::record_start, record_source_);
            if (!record_source_ && active_) {
                for (size_t i = 0; i < active_->sequences.size(); ++i)
                    if (active_->sequences[i].player.mode)
                        performance(PerformanceKind::applied, active_->spec.sequences[i].source,
                                    &active_->sequences[i].player);
                for (size_t i = 0; i < active_->automation.size(); ++i)
                    if (active_->automation[i].player.mode)
                        performance(PerformanceKind::applied, active_->spec.automation[i].key,
                                    &active_->automation[i].player);
            }
        } else if (e.value <= 0 && recording_) {
            performance(PerformanceKind::record_end, record_source_);
            recording_ = false;
        }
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
void Renderer::render_parameters(uint32_t frames) noexcept {
    const float smoothing = std::min(1.0f, 1.0f / (0.003f * active_->spec.sample_rate));
    for (auto& parameter : active_->parameters) {
        if (parameter.current == parameter.target)
            std::fill_n(parameter.values.data(), frames, parameter.current);
        else
            for (uint32_t j = 0; j < frames; ++j) {
                parameter.current += (parameter.target - parameter.current) * smoothing;
                parameter.values[j] = parameter.current;
            }
    }
    if (!playing_)
        return;
    const double step = double(tempo_) / (60.0 * active_->spec.sample_rate);
    for (size_t lane_index = 0; lane_index < active_->automation.size(); ++lane_index) {
        const auto& lane = active_->spec.automation[lane_index];
        auto& runtime = active_->automation[lane_index];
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
                if (runtime.player.mode == 1) {
                    key = runtime.player.pattern;
                    local -= runtime.player.start;
                    loop = runtime.player.loop;
                } else if (runtime.player.mode == 0) {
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
        case Kernel::constant:
            std::fill_n(out, frames, op.value);
            break;
        case Kernel::parameter:
            // Shared parameter buffers are prepared once, before any voice executes.
            break;
        case Kernel::add:
            each([&](uint32_t j) { return in[0][j] + in[1][j]; });
            break;
        case Kernel::multiply:
            each([&](uint32_t j) { return in[0][j] * in[1][j]; });
            break;
        case Kernel::mixer_level:
            each([&](uint32_t j) { return in[0][j] * std::clamp(in[1][j], 0.f, 4.f); });
            break;
        case Kernel::mixer_send:
            each([&](uint32_t j) { return in[0][j] * std::clamp(in[1][j], 0.f, 1.f); });
            break;
        case Kernel::mixer_solo:
            each([&](uint32_t j) { return in[0][j] >= .5f || in[1][j] >= .5f ? 1.f : 0.f; });
            break;
        case Kernel::mixer_pan:
            each([&](uint32_t j) {
                const float pan = std::clamp(in[1][j], -1.f, 1.f);
                const bool right = op.arg & 1, stereo = op.arg & 2;
                const float position = stereo ? std::max(0.f, right ? -pan : pan) : (right ? 1 - pan : 1 + pan) * .5f;
                const float amount = position >= 1 ? 0.f : std::cos(position * 1.5707963267948966f);
                return in[0][j] * amount;
            });
            break;
        case Kernel::mixer_gate:
            each([&](uint32_t j) {
                const float target = in[0][j] < .5f && (in[1][j] < .5f || in[2][j] >= .5f) ? 1.f : 0.f;
                if (!s.cursor) { s.current = target; s.cursor = 1; }
                s.current += std::clamp(target - s.current, -1.f / (.003f * sr), 1.f / (.003f * sr));
                return s.current;
            });
            break;
        case Kernel::sine:
        case Kernel::saw:
        case Kernel::pulse:
            each([&](uint32_t j) {
                const float increment = std::clamp(in[0][j], -sr * 0.49f, sr * 0.49f) / sr;
                const float phase = float(s.phase), dt = std::abs(increment);
                float value;
                if (op.kernel == Kernel::sine) {
                    const double position = s.phase * 4096;
                    const auto index = uint32_t(position);
                    const float frac = float(position - index);
                    value = active_->sine_table[index] +
                            (active_->sine_table[index + 1] - active_->sine_table[index]) * frac;
                } else if (op.kernel == Kernel::saw) {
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
        case Kernel::noise:
            each([&](uint32_t j) {
                s.random ^= s.random << 13;
                s.random ^= s.random >> 17;
                s.random ^= s.random << 5;
                return (float(s.random) / 2147483648.0f - 1) * in[0][j];
            });
            break;
        case Kernel::clip:
            each([&](uint32_t j) {
                const float limit = std::abs(in[1][j]);
                return std::clamp(in[0][j], -limit, limit);
            });
            break;
        case Kernel::filter: {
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
            } else {
                each([&](uint32_t j) {
                    filter_coefficients(s, Kernel::filter, in[1][j], 0, sr);
                    s.current += s.cache[1] * (in[0][j] - s.current);
                    return s.current;
                });
            }
            break;
        }
        case Kernel::delay:
            each([&](uint32_t j) {
                const float target = std::clamp(in[1][j] * sr, 1.0f, float(s.memory.size() - 1));
                if (!s.cache[7]) { s.current = target; s.cache[7] = 1; }
                // A moving tape head: interpolate one read position, never crossfade taps.
                s.current = target + smoothing(.05f, sr) * (s.current - target);
                const float value = fractional_read(s, s.current);
                s.memory[s.cursor] = in[0][j] + value * std::clamp(in[2][j], -0.999f, 0.999f);
                s.stamps[s.cursor] = s.epoch;
                s.cursor = (s.cursor + 1) % s.memory.size();
                return value;
            });
            break;
#include "effects.inc"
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
            } else {
                each([&](uint32_t j) {
                    filter_coefficients(s, Kernel::svf, in[1][j], in[2][j], sr);
                    return integrate(j, s.cache[2], s.cache[3], s.cache[4], s.cache[5]);
                });
            }
            break;
        }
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
        case Kernel::note_pitch:
            std::fill_n(out, frames,
                        voice ? 440 * std::exp2((float(voice->note) - 69 + voice->bend) / 12) : 0);
            break;
        case Kernel::note_gate:
            std::fill_n(out, frames, voice && voice->gate ? 1.0f : 0.0f);
            break;
        case Kernel::note_velocity:
            std::fill_n(out, frames, voice ? voice->velocity : 0);
            break;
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
        case Kernel::external:
            if (external && external[op.arg])
                std::copy_n(external[op.arg], frames, out);
            else
                std::fill_n(out, frames, 0);
            break;
        case Kernel::instrument:
            run_instrument(op.arg, inputs, input_channels, offset, frames);
            std::copy_n(active_->instruments[op.arg].output.data() + uint32_t(op.value) * render_quantum,
                        frames, out);
            break;
        case Kernel::audio_input:
            if (inputs && op.arg < input_channels && inputs[op.arg])
                each([&](uint32_t j) { return inputs[op.arg][offset + j]; });
            else
                std::fill_n(out, frames, 0);
            break;
        case Kernel::sample:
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
                    const float value = sample[index] * (1 - frac) +
                                        (index + 1 < sample.size() ? sample[index + 1] : 0) * frac;
                    s.phase += std::clamp(in[1][j], 0.0f, 16.0f);
                    return value;
                }
                s.current = 0;
                return 0.0f;
            });
            break;
        case Kernel::feedback_read:
            each([&](uint32_t j) {
                auto pos = (s.cursor + j) % feedback_quantum;
                return s.stamps[pos] == s.epoch ? s.memory[pos] : 0;
            });
            break;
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
            if (!voice.gate && inst.envelopes.empty() && !inst.has_tails) {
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
                if (level < 1e-6f || voice.released_frames > active_->spec.sample_rate * (inst.has_tails ? 60 : 10))
                    voice.active = false;
            }
        }
}
void Renderer::process(const float* const* inputs, uint32_t input_channels, float* const* outputs,
                       uint32_t channels, uint32_t frames) noexcept {
    activate();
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
        while (scheduled_count_ && scheduled_[0].frame <= render_frame_ && active_ &&
               scheduled_[0].barrier <= active_->spec.revision) {
            std::pop_heap(scheduled_.begin(), scheduled_.begin() + scheduled_count_, later);
            e = scheduled_[--scheduled_count_];
            dispatch(e);
        }
        uint32_t count = std::min(quantum_, frames - offset);
        if (active_ && playing_)
            clip_players(count);
        if (active_ && playing_)
            for (size_t i = 0; i < active_->spec.sequences.size(); ++i) {
                const auto& sequence = active_->spec.sequences[i];
                auto& state = active_->sequences[i];
                const auto& player = state.player;
                const auto pattern = std::find_if(sequence.patterns.begin(), sequence.patterns.end(),
                                                  [&](const auto& p) { return p.key == player.pattern; });
                if (player.mode == 2 || (player.mode == 1 && pattern == sequence.patterns.end()))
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
