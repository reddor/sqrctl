#pragma once
#include "sample.hpp"
#include <array>
#include <atomic>
#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <tuple>
#include <vector>

namespace sqrctl {
constexpr uint32_t max_channels = 32;
// Shared by the root and all instrument programs, including each voice.
constexpr uint32_t max_operations = 65536;
constexpr uint32_t max_probes = 65536;
constexpr uint32_t max_voices = 32;
constexpr uint32_t max_events = 4096;
constexpr uint32_t feedback_quantum = 32;
constexpr uint32_t render_quantum = 32;
uint64_t stable_key(std::string_view text) noexcept;
enum class Kernel : uint32_t {
    constant,
    parameter,
    add,
    multiply,
    sine,
    saw,
    noise,
    clip,
    filter,
    delay,
    note_pitch,
    note_gate,
    note_velocity,
    envelope,
    external,
    instrument,
    audio_input,
    sample,
    feedback_read,
    feedback_write,
    pulse,
    svf,
    adsr,
    follower, slew, to_db, from_db, dynamics_curve, max_abs,
    limiter_gain, fixed_delay, saturator, dc_block, string_resonator,
    lfo, sample_hold, random_smooth, crossfade, allpass, reverb,
    mixer_pan, mixer_level, mixer_gate, mixer_solo, mixer_send,
    phase_oscillator, morph_oscillator, burst, modal_resonator, wavetable, curved_adsr,
    colored_noise, dust, percussion_envelope, stiff_string, native_plugin, transport_beats, frac, wave
};
struct Op {
    Kernel kernel{};
    uint64_t key{};
    std::array<int32_t, 8> in{-1, -1, -1, -1, -1, -1, -1, -1};
    float value{};
    uint32_t arg{};
};
struct Program {
    std::vector<Op> ops;
    std::vector<uint32_t> outputs;
    std::vector<uint32_t> calls; // Derived locally; excludes parameters and hoisted voice expressions.
};
struct CoefficientSpec {
    Kernel kernel{};
    int32_t cutoff{-1}, q{-1};
    uint32_t uses{};
};
struct ProgramAnalysis {
    std::vector<uint8_t> uniform;
    std::vector<uint32_t> calls, shared_calls;
    std::vector<CoefficientSpec> coefficients;
    std::vector<int32_t> coefficient_slots;
};
// The same dependency analysis is used for preparation and compiler diagnostics.
ProgramAnalysis analyze_program(const Program&, bool instrument, uint32_t voices = 1, bool share_work = true);
struct MidiStep {
    int32_t transpose{};
    int32_t channel{-1};
    int32_t low{};
    int32_t high{127};
};
struct Route {
    uint64_t source{};
    int32_t instrument{-1};
    uint64_t endpoint{};
    std::vector<MidiStep> steps;
    uint64_t capture{}; // Sequencer input tap; audible pass-through has its own route.
    int32_t processor{-1};
    int32_t native_plugin{-1};
};
enum class MidiProcessorKind : uint32_t { note, control, chord, arpeggiator };
struct MidiProcessor {
    uint64_t source{}, target{};
    MidiProcessorKind kind{};
    std::array<int32_t, 3> inputs{-1, -1, -1};
    int32_t channel{-1}, controller{1};
    uint32_t mode{}, octaves{1};
    std::vector<int32_t> intervals;
    bool operator==(const MidiProcessor&) const = default;
};
struct InstrumentSpec {
    uint64_t key{};
    uint32_t voices{16};
    Program program;
    std::vector<uint32_t> inputs;
    float pitch_bend_range{2}; // Semitones in either direction.
};
struct SequenceEvent {
    double beat{};
    uint64_t note_key{};
    uint32_t data{};
    bool operator==(const SequenceEvent&) const = default;
};
struct ClipPlacement {
    uint64_t pattern{};
    double beat{}, length{}, offset{};
    bool loop{true};
    int32_t transpose{};
    bool operator==(const ClipPlacement&) const = default;
};
struct NotePattern {
    uint64_t key{};
    double length{};
    std::vector<SequenceEvent> events;
    bool operator==(const NotePattern&) const = default;
};
struct Sequence {
    uint64_t source{};
    double length{};
    bool loop{true};
    std::vector<SequenceEvent> events;
    std::vector<NotePattern> patterns;
    bool operator==(const Sequence&) const = default;
};
struct SequenceUpdate {
    uint64_t revision{}, barrier{};
    std::vector<Sequence> sequences;
};
void validate_sequences(const std::vector<Sequence>&);
// mode: 0 follows arrangement, 1 plays a live pattern, 2 is stopped in Live.
struct ClipPlayer {
    uint32_t mode{}, pending_mode{};
    uint64_t pattern{}, pending_pattern{}, pending_batch{};
    double start{}, pending_beat{};
    bool loop{true}, pending_loop{true}, pending{};
};
struct WavePattern {
    uint64_t key{};
    double length{}; // Beats spanned by the half-open source frame range.
    uint32_t start{}, end{}, sample{UINT32_MAX}; // Unresolved on a follower.
};
struct WaveLane {
    uint64_t key{};
    std::vector<WavePattern> patterns;
    std::vector<ClipPlacement> clips;
};
struct HeldSequenceNote {
    uint64_t key{};
    uint32_t data{};
};
struct SequenceRuntime {
    uint32_t cursor{};
    uint64_t cycle{};
    bool initialized{};
    ClipPlayer player;
    std::array<HeldSequenceNote, 1024> held{};
    uint32_t held_count{};
};
struct AutomationPoint {
    double beat{};
    std::vector<float> values;
    bool operator==(const AutomationPoint&) const = default;
};
struct CurvePattern {
    uint64_t key{};
    double length{};
    bool linear{true};
    std::vector<AutomationPoint> points;
    bool operator==(const CurvePattern&) const = default;
};
struct Automation {
    uint64_t key{};
    double length{};
    bool loop{}, linear{true};
    std::vector<uint64_t> targets;
    std::vector<AutomationPoint> points;
    std::vector<CurvePattern> patterns;
    std::vector<ClipPlacement> clips;
    std::vector<float> idle;
    bool operator==(const Automation&) const = default;
};
struct AutomationRuntime {
    // Speech controls follow the note bank's player, including Live overrides.
    uint32_t sequence{UINT32_MAX};
    std::vector<uint32_t> parameters;
    uint32_t cursor{};
    double last_beat{-1};
    ClipPlayer player;
};
struct ParameterRuntime {
    uint64_t key{}, target_revision{};
    float authored{}, current{}, target{};
    std::array<float, render_quantum> values{};
    bool immediate{}; // Discrete external-control defaults must reach exact zero/integers.
};
// Observers refer to existing compiled buffers; they never add DSP operations.
struct ProbeSpec {
    std::string id;
    uint64_t key{};
    int32_t instrument{-1};
    std::vector<uint32_t> channels;
    bool midi{};
    std::vector<Route> routes;
};
using HarmonicFrame = std::array<int16_t, 32>;
struct WavetableSpec {
    std::vector<HarmonicFrame> frames;
    bool operator==(const WavetableSpec&) const = default;
};
struct WavetableRuntime {
    uint32_t frames{};
    std::vector<float> samples;
};
// Native extension objects are prepared/reclaimed on the control thread. Their
// audio methods must not allocate, lock, or call the controller/UI.
class NativeProcessor {
  public:
    virtual ~NativeProcessor() = default;
    virtual void parameter(uint32_t id, float value) noexcept = 0;
    virtual void midi(uint32_t data) noexcept = 0;
    virtual void panic() noexcept = 0;
    virtual void process(const float* const* input, float* const* output, uint32_t frames,
                         uint64_t frame, double beat, float tempo, bool playing) noexcept = 0;
};
struct NativePluginSpec {
    std::string node;
    uint64_t key{};
    std::vector<std::pair<uint32_t, uint32_t>> parameters; // VST ID -> root buffer
    std::shared_ptr<NativeProcessor> processor;
};
struct NativePluginRuntime {
    std::array<float, 2 * render_quantum> output{};
    uint64_t rendered_frame{UINT64_MAX};
};
// Native control sinks observe root buffers without performing network I/O.
struct OscOutputSpec {
    uint64_t key{};
    std::vector<uint32_t> values;
    uint32_t trigger{}, interval{800};
    bool triggered{};
};
struct OscOutputRuntime {
    uint64_t next_frame{};
    bool high{};
};
struct OscOutputEvent {
    uint64_t key{}, frame{};
    uint32_t count{};
    std::array<float, max_channels> values{};
};
enum class SampleMode : uint32_t { one_shot, gated, loop };
// Half-open source-frame intervals. Each node has a region, every voice has
// its own cursor, and all regions of an asset use the same immutable PCM.
struct SampleRegion {
    uint32_t sample{}, start{}, end{}, loop_start{}, loop_end{};
    SampleMode mode{};
    float root_hz{261.625565f}, tuning{1}, gain{1};
};
struct PlanSpec {
    uint64_t revision{};
    float sample_rate{48000};
    float tempo{120};
    int32_t bpm{-1}; // Root signal sampled after each render quantum; -1 for host-authored plans.
    Program root;
    std::vector<InstrumentSpec> instruments;
    std::vector<Route> routes;
    std::vector<Sequence> sequences;
    std::vector<MidiProcessor> midi_processors;
    std::vector<Automation> automation;
    std::vector<WaveLane> waves;
    std::vector<Sample> samples;
    std::vector<SampleRegion> sample_regions; // Indexed by Kernel::sample's arg.
    std::vector<WavetableSpec> wavetables;
    std::vector<ProbeSpec> probes;
    std::vector<NativePluginSpec> native_plugins; // Never serialized to WASM/tiny plans.
    std::vector<OscOutputSpec> osc_outputs; // Native sinks; omitted from portable render plans.
    uint32_t implicit_adds{};
};
enum class EventKind : uint32_t {
    midi,
    parameter,
    panic,
    play,
    stop,
    seek,
    tempo,
    source_offline,
    clip,
    record,
    clip_commit,
    control_midi
};
enum class PerformanceKind : uint32_t { queued, applied, record_start, record_end, reset, overflow, note };
enum class RecordAction : uint32_t { capture, overdub, stop, arrange };
struct PerformanceEvent {
    PerformanceKind kind{};
    uint32_t mode{};
    uint64_t source{}, pattern{}, frame{};
    double beat{}, start{};
    bool loop{true};
    uint32_t data{};
};
struct Event {
    uint64_t frame{};
    uint64_t source{};
    uint64_t origin{}; // Zero for device/sequencer MIDI; virtual keyboards are session-local.
    uint64_t key{};
    EventKind kind{EventKind::midi};
    float value{};
    uint32_t data{};
    uint32_t channel_index{};
    uint64_t order{}; // Assigned by the audio consumer; stable ordering at equal frames.
    uint64_t revision{}, barrier{};
};
struct MidiProcessorRuntime {
    // Fixed-capacity ownership tracking also handles overlapping notes and merged sources.
    std::array<Event, 256> held{};
    uint32_t held_count{}, parameter{UINT32_MAX};
    float value{};
    Event sounding;
    bool gate{}, initialized{}, inhibited{};
    double next_beat{}, off_beat{};
    uint64_t step{};
    struct Pedal { uint64_t source{}, origin{}; uint32_t channel{}; bool down{}; };
    std::array<Pedal, 64> pedals{};
};
template <class T, size_t N> class SpscQueue {
    std::array<T, N> items_{};
    alignas(64) std::atomic<uint32_t> read_{};
    alignas(64) std::atomic<uint32_t> write_{};

  public:
    bool push(const T& value) noexcept {
        const auto w = write_.load(std::memory_order_relaxed);
        if (w - read_.load(std::memory_order_acquire) >= N)
            return false;
        items_[w % N] = value;
        write_.store(w + 1, std::memory_order_release);
        return true;
    }
    bool pop(T& value) noexcept {
        const auto r = read_.load(std::memory_order_relaxed);
        if (r == write_.load(std::memory_order_acquire))
            return false;
        value = items_[r % N];
        read_.store(r + 1, std::memory_order_release);
        return true;
    }
    uint32_t free() const noexcept {
        return N - (write_.load(std::memory_order_acquire) - read_.load(std::memory_order_acquire));
    }
    uint32_t written() const noexcept {
        return write_.load(std::memory_order_acquire);
    }
    bool pop_before(T& value, uint32_t cutoff) noexcept {
        const auto pending = cutoff - read_.load(std::memory_order_relaxed);
        return pending > 0 && pending <= N && pop(value);
    }
};
struct State {
    double phase{};
    float current{};
    float aux{};
    uint32_t cursor{};
    uint32_t random{1};
    std::vector<float> memory;
    std::vector<uint64_t> stamps;
    uint64_t epoch{1};
    std::array<float, 8> cache{};
    bool coefficients_valid{};
};
struct CoefficientRuntime {
    CoefficientSpec spec;
    State cache;
    std::array<std::array<float, render_quantum>, 4> values{};
    uint64_t rendered_frame{UINT64_MAX};
    bool constant{};
};
struct CoefficientBank {
    std::vector<int32_t> slots;
    std::vector<CoefficientRuntime> groups;
};
struct Voice {
    bool active{};
    bool gate{};
    bool sustained{};
    uint8_t note{}, channel{};
    uint64_t source{}, origin{}, age{}, note_key{};
    float velocity{}, bend{}; // Bend is the normalized MIDI wheel position.
    float bend_range{2};
    uint32_t released_frames{};
    float tail_level{};
    std::vector<State> states;
    std::vector<float> values;
    std::vector<float*> buffers;
};
struct InstrumentRuntime {
    std::vector<Voice> voices;
    std::array<float, max_channels * render_quantum> output{};
    std::vector<uint32_t> envelopes, sample_readers;
    bool has_tails{};
    std::vector<uint32_t> shared_calls;
    std::vector<State> shared_states;
    std::vector<float> shared_values;
    std::vector<float*> shared_buffers;
    CoefficientBank coefficients;
    struct Controller {
        uint64_t source{};
        uint64_t origin{};
        uint8_t channel{};
        bool sustain{};
        float bend{};
    };
    std::array<Controller, 64> controllers{};
    uint64_t rendered_frame{UINT64_MAX};
};
struct StateLocation {
    uint64_t key{};
    uint64_t instance{};
    Kernel kernel{};
    State* state{};
    auto identity() const {
        return std::tuple(key, instance, kernel);
    }
};
struct PreparedPlan {
    PlanSpec spec;
    std::vector<State> states;
    std::vector<float> values;
    std::vector<float*> buffers;
    std::vector<ParameterRuntime> parameters;
    std::vector<InstrumentRuntime> instruments;
    std::vector<StateLocation> locations;
    std::vector<SequenceRuntime> sequences;
    std::vector<AutomationRuntime> automation;
    std::vector<ClipPlayer> waves;
    std::vector<MidiProcessorRuntime> midi_processors;
    bool midi_clocked{};
    CoefficientBank coefficients;
    std::array<float, 4097> sine_table{};
    std::vector<WavetableRuntime> wavetable_banks;
    std::vector<NativePluginRuntime> native_plugins;
    std::vector<OscOutputRuntime> osc_outputs;
    explicit PreparedPlan(PlanSpec input, bool share_work = true, bool descriptors_only = false);
    PreparedPlan(const PreparedPlan&) = delete;
    PreparedPlan& operator=(const PreparedPlan&) = delete;
};
// Preparation and destruction belong to the control thread. Only process() is an audio callback.
class Monitor;
class Renderer {
    std::unique_ptr<Monitor> monitor_;
    struct OscQueues {
        SpscQueue<OscOutputEvent, 1024> values, triggers;
        std::atomic<uint64_t> dropped{};
    };
    std::unique_ptr<OscQueues> osc_;
    void capture_osc(uint32_t frames) noexcept;
    std::atomic<PreparedPlan*> pending_{};
    std::atomic<PreparedPlan*> retired_{};
    PreparedPlan* active_{};
    std::atomic<SequenceUpdate*> pending_sequences_{}, retired_sequences_{};
    uint64_t graph_revision_{}, sequence_revision_{};
    SpscQueue<Event, max_events> incoming_;
    SpscQueue<Event, max_events> outgoing_;
    std::unique_ptr<SpscQueue<PerformanceEvent, max_events>> performance_;
    std::atomic<bool> performance_overflow_{};
    std::array<Event, max_events> scheduled_{};
    uint32_t scheduled_count_{};
    std::atomic<bool> panic_{};
    std::atomic<uint32_t> panic_through_{};
    std::atomic<bool> output_panic_{};
    std::atomic<uint64_t> frame_{};
    std::atomic<uint64_t> revision_{};
    std::atomic<uint64_t> dropped_{};
    // Published once per callback; the control thread never reads DSP state directly.
    static_assert(std::atomic<double>::is_always_lock_free);
    std::atomic<double> published_beat_{};
    std::atomic<float> published_tempo_{120};
    std::atomic<bool> published_playing_{};
    uint64_t render_frame_{}, age_{}, event_order_{}, tempo_revision_{};
    double beat_{}, beat_error_{};
    float tempo_{120};
    bool playing_{};
    struct MidiTake;
    std::unique_ptr<MidiTake> midi_take_;
    // The first pass can start before the control thread publishes the saved bank.
    NotePattern replay_;
    uint64_t replay_source_{};
    bool recording_{};
    bool record_pending_{};
    double record_beat_{};
    uint64_t record_pattern_{};
    RecordAction record_action_{};
    uint32_t midi_depth_{}, midi_work_{};
    uint64_t record_source_{};
    bool external_output_{true};
    uint32_t quantum_{render_quantum};
    void activate() noexcept;
    void activate_sequences() noexcept;
    void dispatch(const Event&) noexcept;
    bool schedule(Event) noexcept;
    void midi(const Event&) noexcept;
    void midi_processor(uint32_t, const Event&) noexcept;
    void midi_tick() noexcept;
    void release_midi(uint32_t, uint64_t frame) noexcept;
    void all_notes_off(uint64_t source = 0, uint64_t origin = 0) noexcept;
    void render_parameters(uint32_t) noexcept;
    void sequence_event(const Sequence&, SequenceRuntime&, const SequenceEvent&) noexcept;
    void release_sequence(uint64_t, SequenceRuntime&) noexcept;
    void performance(PerformanceKind, uint64_t source = 0, const ClipPlayer* player = nullptr) noexcept;
    void clip_players(uint32_t&) noexcept;
    void render_wave(uint32_t index, float* left, float* right, uint32_t frames) noexcept;
    void recording_boundary(uint32_t&) noexcept;
    void capture_midi(uint64_t source, uint32_t data) noexcept;
    void capture_recent() noexcept;
    void capture_note(uint32_t data, double position) noexcept;
    void publish_note(uint32_t index) noexcept;
    void finish_recording(uint64_t replay_key = 0, bool interrupted = false) noexcept;
    const NotePattern* playing_pattern(const Sequence&, uint64_t key) const noexcept;
    void reset_players(bool interrupted = false, bool preserve_live = false) noexcept;
    void run_program(const Program&, std::span<const uint32_t>, std::vector<State>&,
                     const std::vector<float*>&, CoefficientBank&, Voice*, const float* const*, uint32_t,
                     uint32_t, uint32_t, const float* const*) noexcept;
    void run_instrument(uint32_t, const float* const*, uint32_t, uint32_t, uint32_t) noexcept;

  public:
    explicit Renderer(bool external_output = true, uint32_t quantum = render_quantum);
    ~Renderer(); // Host must stop process() first.
    Renderer(const Renderer&) = delete;
    void submit(std::unique_ptr<PreparedPlan> plan); // One control producer.
    void submit_sequences(std::unique_ptr<SequenceUpdate> update); // Already validated on control thread.
    void collect();                                  // One control producer.
    Monitor& monitor() { return *monitor_; } // Control thread only.
    void enable_osc_output(); // Host setup only, before starting process().
    bool poll_osc_output(OscOutputEvent& event, bool triggered) noexcept;
    uint64_t osc_output_dropped() const noexcept;
    bool enqueue(const Event&) noexcept;
    uint32_t event_capacity() const noexcept {
        return incoming_.free();
    }
    void panic() noexcept {
        panic_through_.store(incoming_.written(), std::memory_order_release);
        panic_.store(true, std::memory_order_release);
    }
    bool poll_midi(Event& event) noexcept {
        return outgoing_.pop(event);
    }
    bool poll_output_panic() noexcept {
        return output_panic_.exchange(false, std::memory_order_acq_rel);
    }
    void process(const float* const* inputs, uint32_t input_channels, float* const* outputs,
                 uint32_t channels, uint32_t frames) noexcept;
    uint64_t frame() const noexcept {
        return frame_.load(std::memory_order_acquire);
    }
    uint64_t active_revision() const noexcept {
        return revision_.load(std::memory_order_acquire);
    }
    uint64_t dropped_events() const noexcept {
        return dropped_.load(std::memory_order_relaxed);
    }
    bool poll_performance(PerformanceEvent& event) noexcept {
        return performance_->pop(event);
    }
    bool poll_performance_overflow() noexcept {
        return performance_overflow_.exchange(false);
    }
    double beat() const noexcept {
        return published_beat_.load(std::memory_order_relaxed);
    }
    float tempo() const noexcept {
        return published_tempo_.load(std::memory_order_relaxed);
    }
    bool playing() const noexcept {
        return published_playing_.load(std::memory_order_relaxed);
    }
};
std::vector<uint8_t> encode_plan(const PlanSpec&);
PlanSpec decode_plan(std::span<const uint8_t>);
} // namespace sqrctl
