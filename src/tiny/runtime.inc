// Generated SQRCTL track. Compile as freestanding C++17, optimizing for size.
// Only song_init/song_render are exported. Sample songs also import getSamplePtr.
#include <stdint.h>
#include <stddef.h>
static_assert(sizeof(float) == 4 && sizeof(double) == 8 && sizeof(unsigned) == 4);
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error The tiny export data format currently requires a little-endian target.
#endif
extern "C" {
float sinf(float); double sin(double);
float cosf(float); double cos(double);
float tanf(float); float tanhf(float);
float expf(float); double exp(double);
float exp2f(float); float log10f(float); double log1p(double);
float powf(float, float); float atan2f(float, float);
float sqrtf(float); float fmodf(float, float); double fmod(double, double);
float floorf(float); double floor(double);
float ceilf(float); double ceil(double);
float roundf(float); double round(double);
}
namespace {
// Header-only helpers keep the generated artifact independent of a C++ runtime.
namespace dsp {
template<class T> T min(T a, T b) { return b < a ? b : a; }
template<class T> T max(T a, T b) { return a < b ? b : a; }
template<class T> T clamp(T x, T a, T b) { return min(max(x, a), b); }
float abs(float x) { return __builtin_fabsf(x); }
double abs(double x) { return __builtin_fabs(x); }
template<class T, class U> void fill_n(T* p, size_t n, U value) { while (n--) *p++ = T(value); }
template<class T> void copy_n(const T* p, size_t n, T* q) { while (n--) *q++ = *p++; }
template<class T, size_t N> struct array {
    T items[N];
    T& operator[](size_t i) { return items[i]; }
    const T& operator[](size_t i) const { return items[i]; }
    T* begin() { return items; }
    T* data() { return items; }
    constexpr size_t size() const { return N; }
};
bool isfinite(float x) { return __builtin_isfinite(x); }
float sin(float x) { return ::sinf(x); } double sin(double x) { return ::sin(x); }
float cos(float x) { return ::cosf(x); } double cos(double x) { return ::cos(x); }
float tan(float x) { return ::tanf(x); } float tanh(float x) { return ::tanhf(x); }
float exp(float x) { return ::expf(x); } double exp(double x) { return ::exp(x); }
float exp2(float x) { return ::exp2f(x); } float log10(float x) { return ::log10f(x); }
double log1p(double x) { return ::log1p(x); }
float pow(float x, float y) { return ::powf(x,y); }
float atan2(float x, float y) { return ::atan2f(x,y); }
float sqrt(float x) { return __builtin_sqrtf(x); }
float fmod(float x, float y) { return ::fmodf(x,y); }
double fmod(double x, double y) { return ::fmod(x,y); }
float floor(float x) { return __builtin_floorf(x); } double floor(double x) { return __builtin_floor(x); }
float ceil(float x) { return __builtin_ceilf(x); } double ceil(double x) { return __builtin_ceil(x); }
float round(float x) { return ::roundf(x); } double round(double x) { return ::round(x); }
}
/*@DEFINITIONS@*/
/*@KERNELS@*/
constexpr double pi = 3.14159265358979323846;
constexpr uint32_t feedback_quantum = 32;
template<class T> struct View {
    T* pointer;
    uint32_t count;
    T& operator[](size_t i) { return pointer[i]; }
    const T& operator[](size_t i) const { return pointer[i]; }
    uint32_t size() const { return count; }
    T* data() const { return pointer; }
};
struct State {
    double phase;
    float current, aux;
    uint32_t cursor, random, epoch;
    View<float> memory;
    View<uint32_t> stamps;
    dsp::array<float, 8> cache;
};
struct Op { Kernel kernel; uint16_t in[8]; uint32_t arg, seed; float value; };
bool random_kernel(Kernel k) {
    if (!SONG_SEEDS) return false;
    return k == Kernel::noise || k == Kernel::string_resonator || k == Kernel::random_smooth
#ifdef SQR_KERNEL_burst
        || k == Kernel::burst
#endif
#ifdef SQR_KERNEL_colored_noise
        || k == Kernel::colored_noise
#endif
#ifdef SQR_KERNEL_dust
        || k == Kernel::dust
#endif
#ifdef SQR_KERNEL_stiff_string
        || k == Kernel::stiff_string
#endif
        ;
}
// A full root program can contain 65,536 instructions. Its largest index
// still fits in 16 bits and can only be an output, never a later op's input.
struct Program { Op* ops; uint32_t count; uint16_t outputs_count; uint16_t* outputs; uint16_t* inputs; };
struct Voice {
    State* states; float* values;
    uint32_t key, age, released_frames;
    float velocity, tail_level;
    uint8_t note;
    bool active, gate;
    static constexpr float bend = 0;
    static constexpr float bend_range = 2;
};
struct Instrument {
    Voice* voices; uint16_t count; bool has_tails, has_envelopes;
#ifdef SQR_KERNEL_sample
    bool has_samples;
#endif
    uint32_t rendered_frame;
    float output[SONG_MAX_OUTPUTS];
#if SONG_SPLIT_EVENTS
    const uint8_t *times, *tags, *pitches, *velocities;
    uint32_t event_frame;
#endif
};
struct Point { double beat; float* values; };
struct Curve { Point* points; uint16_t count; double length; bool linear; };
struct Clip { uint16_t curve; double beat, length, offset; bool loop; };
struct Lane {
    uint16_t target, width, clip_count;
    uint16_t curve;
    Clip* clips; float* idle;
    bool bank, loop;
};
/*@DATA@*/
Op operations[SONG_OPS];
Program programs[SONG_PROGRAMS];
uint16_t indices[SONG_INDICES];
State state_store[SONG_STATES];
float value_store[SONG_STATES];
#if SONG_MEMORY
float delay_store[SONG_MEMORY];
uint32_t stamp_store[SONG_MEMORY];
#endif
Voice voices[SONG_VOICES];
Instrument instruments[SONG_INSTRUMENTS];
Curve curves[SONG_CURVES];
Point points[SONG_POINTS];
float curve_values[SONG_CURVE_VALUES];
Clip clips[SONG_CLIPS];
Lane lanes[SONG_LANES];
float automation_values[SONG_TARGETS];
#ifdef SQR_KERNEL_wavetable
struct WavetableRuntime { uint32_t frames; View<float> samples; };
WavetableRuntime wavetable_banks[SONG_WAVETABLES];
float wavetable_store[SONG_WAVE_SAMPLES];
#endif
#if defined(SQR_KERNEL_sine) || defined(SQR_KERNEL_phase_oscillator) || defined(SQR_KERNEL_wavetable)
float sine_table[4097];
#endif
float* root_values = value_store;
uint32_t frame, age, next_event_frame, remaining_events;
const uint8_t* event_cursor;
#if SONG_CONTROL_EVENTS
const uint8_t* control_cursor;
uint32_t next_control_frame, remaining_controls;
#endif
double beat, beat_error;

void clear(void* pointer, size_t bytes) {
    // Volatile prevents an optimizing compiler from importing memset.
    auto* p = static_cast<volatile uint8_t*>(pointer);
    while (bytes--) *p++ = 0;
}
uint32_t integer(const uint8_t*& p) {
    uint32_t value = 0, shift = 0;
    uint8_t b;
    do { b = *p++; value |= uint32_t(b & 127) << shift; shift += 7; } while (b & 128);
    return value;
}
double real(const uint8_t*& p) {
    double value;
    auto* bytes = reinterpret_cast<uint8_t*>(&value);
    for (unsigned i = 0; i < 8; ++i) bytes[i] = *p++;
    return value;
}
/*@SUPPORT@*/
#if SONG_SAMPLE_COUNT
extern "C" const float* getSamplePtr(uint32_t);
struct Sample {
    struct { uint32_t rate, channels; } info;
    const float* pcm;
};
Sample samples[SONG_SAMPLE_COUNT];
#endif
#ifdef SQR_KERNEL_sample
enum class SampleMode : uint8_t { one_shot, gated, loop };
struct Region {
    uint32_t sample, start, end, loop_start, loop_end;
    SampleMode mode;
    float root_hz, tuning, gain;
};
Region sample_regions[SONG_REGIONS];
#endif
#ifdef SQR_KERNEL_wave
struct Placement { uint32_t sample; double beat; WaveSpan span; };
struct WaveLane { uint32_t cursor, end; };
Placement placements[SONG_PLACEMENTS];
WaveLane wave_lanes[SONG_WAVES];
void play_wave(WaveLane& lane, float* out) {
    out[0] = out[1] = 0;
    while (lane.cursor < lane.end) {
        const auto& clip = placements[lane.cursor];
        const double elapsed = beat - clip.beat;
        if (elapsed < -1e-10) return;
        if (elapsed + 1e-10 < clip.span.duration) {
            const auto& sample = samples[clip.sample];
            if (sample.pcm)
                clip.span.read(sample.pcm, sample.info.channels, elapsed,
                               double(SONG_TEMPO) / (60 * SONG_RATE), out[0], out[1]);
            return;
        }
        ++lane.cursor;
    }
}
#endif
void run_instrument(uint32_t index);
void run_program(const Program& program, State* states, float* values, Voice* voice) {
    constexpr uint32_t frames = 1;
    const float sr = SONG_RATE, zero = 0;
    for (uint32_t i = 0; i < program.count; ++i) {
        const auto& op = program.ops[i];
        auto& s = states[i];
        auto* out = values + i;
        const float* in[8];
        for (uint32_t k = 0; k < 8; ++k) in[k] = op.in[k] == 65535 ? &zero : values + op.in[k];
        auto each = [&](auto kernel) {
            const float value = kernel(0);
            *out = dsp::isfinite(value) ? value : 0;
        };
        switch (op.kernel) {
#ifdef SQR_KERNEL_wave
        case Kernel::wave:
            if (op.value == 0) play_wave(wave_lanes[op.arg], out);
            break;
#endif
/*@CASES@*/
        default: break; // Only generated, validated instructions can reach here.
        }
    }
}
void run_instrument(uint32_t index) {
    auto& inst = instruments[index];
    if (inst.rendered_frame == frame) return;
    inst.rendered_frame = frame;
    const auto& program = programs[index + 1];
    dsp::fill_n(inst.output, size_t(program.outputs_count), 0.f);
    for (uint32_t v = 0; v < inst.count; ++v) {
        auto& voice = inst.voices[v];
        if (!voice.active) continue;
        if (!voice.gate && !inst.has_tails && !inst.has_envelopes
#ifdef SQR_KERNEL_sample
            && !inst.has_samples
#endif
        ) { voice.active = false; continue; }
        run_program(program, voice.states, voice.values, &voice);
        for (uint32_t c = 0; c < program.outputs_count; ++c) {
            const auto value = voice.values[program.outputs[c]];
            inst.output[c] += value;
            if (inst.has_tails) voice.tail_level = dsp::max(dsp::abs(value), voice.tail_level * .9999f);
        }
        if (!voice.gate) {
            ++voice.released_frames;
            float level = 0;
            for (uint32_t i = 0; i < program.count; ++i)
                if (program.ops[i].kernel == Kernel::envelope || program.ops[i].kernel == Kernel::adsr
#ifdef SQR_KERNEL_curved_adsr
                    || program.ops[i].kernel == Kernel::curved_adsr
#endif
#ifdef SQR_KERNEL_percussion_envelope
                    || program.ops[i].kernel == Kernel::percussion_envelope
#endif
                )
                    level = dsp::max(level, dsp::abs(voice.states[i].current));
            if (inst.has_tails) level = dsp::max(level, voice.released_frames < SONG_RATE * 2 ? 1.f : voice.tail_level);
#ifdef SQR_KERNEL_sample
            bool reading = false;
            if (inst.has_samples)
                for (uint32_t i = 0; i < program.count; ++i)
                    if (program.ops[i].kernel == Kernel::sample && program.ops[i].value == 0 && voice.states[i].current > 0)
                        reading = true;
            if (reading) continue;
#endif
            if (level < 1e-6f || voice.released_frames > SONG_RATE * (inst.has_tails ? 60 : 10)) voice.active = false;
        }
    }
}
void advance_event() {
#if SONG_SPLIT_EVENTS
    auto& inst = instruments[*event_cursor];
    inst.event_frame += integer(inst.times);
    next_event_frame = inst.event_frame;
#else
    next_event_frame += integer(event_cursor);
#endif
}
void event() {
#if SONG_SPLIT_EVENTS
    const uint32_t index = *event_cursor++;
    auto& inst = instruments[index];
    const uint32_t tag = integer(inst.tags);
#else
    const uint32_t tag = integer(event_cursor);
    const uint32_t index = (tag >> 1) & SONG_INSTRUMENT_MASK;
    auto& inst = instruments[index];
#endif
    // The instrument bits are constant within each voice pool.
    const uint32_t key = tag >> 1;
    Voice* selected = nullptr;
    if (tag & 1) {
        for (uint32_t v = 0; v < inst.count; ++v) if (!inst.voices[v].active) { selected = inst.voices + v; break; }
        if (!selected) {
            selected = inst.voices;
            for (uint32_t v = 1; v < inst.count; ++v) if (inst.voices[v].age < selected->age) selected = inst.voices + v;
        }
        auto& voice = *selected;
        voice.active = voice.gate = true; voice.key = key; voice.age = ++age;
#if SONG_SPLIT_EVENTS
        voice.note = *inst.pitches++; voice.velocity = float(*inst.velocities++) / 127;
#else
        voice.note = *event_cursor++; voice.velocity = float(*event_cursor++) / 127;
#endif
        voice.released_frames = 0; voice.tail_level = 0;
        const auto& program = programs[index + 1];
        const uint64_t salt = uint64_t(age) * 0x9e3779b97f4a7c15ull;
        for (uint32_t i = 0; i < program.count; ++i) {
            auto& s = voice.states[i];
            s.phase = 0; s.aux = 0; s.cursor = 0; s.cache[6] = s.cache[7] = 0; ++s.epoch;
            s.current = 0;
            const auto& op = program.ops[i];
            if (random_kernel(op.kernel))
                s.random = (op.seed ^ uint32_t(salt) ^ uint32_t(salt >> 32)) | 1;
        }
    } else {
        for (uint32_t v = 0; v < inst.count; ++v) {
            auto& voice = inst.voices[v];
            if (voice.active && voice.gate && voice.key == key && (!selected || voice.age < selected->age)) selected = &voice;
        }
        if (selected) selected->gate = false;
    }
    if (--remaining_events) advance_event();
}
void automate() {
    for (uint32_t i = 0; i < SONG_LANE_COUNT; ++i) {
        const auto& lane = lanes[i];
        const Curve* curve = curves + lane.curve;
        double local = beat;
        if (SONG_BANKS && lane.bank) {
            const Clip* selected = nullptr;
            for (uint32_t c = 0; c < lane.clip_count; ++c) if (lane.clips[c].beat <= beat) selected = lane.clips + c;
            if (!selected || beat >= selected->beat + selected->length) {
                dsp::copy_n(lane.idle, size_t(lane.width), automation_values + lane.target); continue;
            }
            curve = curves + selected->curve;
            local = beat - selected->beat + selected->offset;
            if (selected->loop) local = dsp::fmod(dsp::max(0.0, local), curve->length);
        } else if (lane.loop) local = dsp::max(0.0, local - dsp::floor((local + 1e-10) / curve->length) * curve->length);
        uint32_t point = 0;
        while (point + 1 < curve->count && curve->points[point + 1].beat <= local + 1e-10) ++point;
        const auto& a = curve->points[point];
        const auto& b = curve->points[dsp::min(point + 1, uint32_t(curve->count - 1))];
        const double t = curve->linear && b.beat > a.beat ? dsp::clamp((local - a.beat) / (b.beat - a.beat), 0.0, 1.0) : 0;
        for (uint32_t c = 0; c < lane.width; ++c)
            automation_values[lane.target + c] = SONG_BANKS && lane.bank
                ? float(a.values[c] + (b.values[c] - a.values[c]) * t)
                : float(a.values[c] + (double(b.values[c]) - a.values[c]) * t);
    }
}
} // namespace

extern "C" void song_init(void) {
    clear(state_store, sizeof(state_store)); clear(value_store, sizeof(value_store));
#if SONG_MEMORY
    clear(stamp_store, sizeof(stamp_store));
#endif
    clear(voices, sizeof(voices)); clear(instruments, sizeof(instruments));
    frame = age = 0; beat = beat_error = 0;
    const uint8_t* p = song_data;
#if SONG_SAMPLE_COUNT
    for (uint32_t i = 0; i < SONG_SAMPLE_COUNT; ++i) {
        samples[i].info.rate = integer(p);
        samples[i].info.channels = *p++;
        samples[i].pcm = getSamplePtr(i);
    }
#endif
#ifdef SQR_KERNEL_sample
    for (auto& r : sample_regions) {
        r.sample = integer(p); r.start = integer(p); r.end = integer(p);
        r.loop_start = integer(p); r.loop_end = integer(p); r.mode = SampleMode(*p++);
        r.root_hz = constants[integer(p)]; r.tuning = constants[integer(p)]; r.gain = constants[integer(p)];
    }
#endif
#ifdef SQR_KERNEL_wave
    uint32_t placement = 0;
    for (auto& lane : wave_lanes) {
        lane.cursor = placement; lane.end = placement + integer(p);
        while (placement < lane.end) {
            auto& clip = placements[placement++];
            clip.sample = integer(p); clip.beat = real(p);
            auto& span = clip.span;
            span.start = integer(p); span.end = integer(p);
            span.length = real(p); span.offset = real(p); span.duration = real(p);
            span.fade = dsp::min(dsp::min(span.duration, span.length) * .1, SONG_TEMPO / 60000.0);
            const uint8_t flags = *p++;
            span.loop = flags & 1; span.cut_in = flags & 2; span.cut_out = flags & 4;
        }
    }
#endif
    uint32_t op_offset = 0, index_offset = 0, state_offset = 0;
#if SONG_MEMORY
    uint32_t memory_offset = 0;
#endif
    uint32_t voice_offset = 0;
    for (uint32_t n = 0; n < SONG_PROGRAMS; ++n) {
        auto& program = programs[n];
        program.count = integer(p); program.ops = operations + op_offset;
        for (uint32_t i = 0; i < program.count; ++i) {
            auto& op = program.ops[i]; const uint8_t tag = *p++;
            op.kernel = Kernel(tag & 63);
            for (uint32_t k = 0; k < 8; ++k) op.in[k] = k < arities[tag & 63] ? uint16_t(i - 1 - integer(p)) : 65535;
            op.value = tag & 64 ? constants[integer(p)] : 0;
            op.arg = tag & 128 ? integer(p) : 0;
            op.seed = random_kernel(op.kernel) ? integer(p) : 0;
        }
        op_offset += program.count;
        program.outputs_count = uint16_t(integer(p)); program.outputs = indices + index_offset;
        for (uint32_t i = 0; i < program.outputs_count; ++i) indices[index_offset++] = uint16_t(integer(p));
        program.inputs = indices + index_offset;
        const uint32_t inputs = integer(p);
        for (uint32_t i = 0; i < inputs; ++i) indices[index_offset++] = uint16_t(integer(p));
        const uint32_t count = n ? integer(p) : 1;
        if (n) {
            auto& inst = instruments[n - 1]; inst.count = uint16_t(count); inst.voices = voices + voice_offset;
            inst.rendered_frame = UINT32_MAX;
            for (uint32_t i = 0; i < program.count; ++i) {
                const auto k = program.ops[i].kernel;
#ifdef SQR_KERNEL_sample
                inst.has_samples |= k == Kernel::sample;
#endif
                inst.has_tails |= k == Kernel::string_resonator || k == Kernel::delay || k == Kernel::reverb;
#ifdef SQR_KERNEL_modal_resonator
                inst.has_tails |= k == Kernel::modal_resonator;
#endif
#ifdef SQR_KERNEL_burst
                inst.has_tails |= k == Kernel::burst;
#endif
#ifdef SQR_KERNEL_stiff_string
                inst.has_tails |= k == Kernel::stiff_string;
#endif
#ifdef SQR_KERNEL_percussion_envelope
                inst.has_tails |= k == Kernel::percussion_envelope;
                inst.has_envelopes |= k == Kernel::percussion_envelope;
#endif
                inst.has_envelopes |= k == Kernel::envelope || k == Kernel::adsr;
#ifdef SQR_KERNEL_curved_adsr
                inst.has_envelopes |= k == Kernel::curved_adsr;
#endif
            }
        }
        for (uint32_t v = 0; v < count; ++v) {
            if (n) { auto& voice = voices[voice_offset++]; voice.states = state_store + state_offset; voice.values = value_store + state_offset; }
            for (uint32_t i = 0; i < program.count; ++i) {
                const auto& op = program.ops[i]; auto& s = state_store[state_offset++];
                s.current = op.value; s.random = op.seed | 1; s.epoch = 1;
#if SONG_MEMORY
                const auto k = op.kernel;
                const uint32_t size =
#ifdef SQR_KERNEL_stiff_string
                    k == Kernel::stiff_string ? op.arg :
#endif
#ifdef SQR_KERNEL_modal_resonator
                    k == Kernel::modal_resonator ? op.arg * 5 :
#endif
                    k == Kernel::delay || k == Kernel::fixed_delay || k == Kernel::string_resonator || k == Kernel::reverb ? op.arg : k == Kernel::feedback_read ? feedback_quantum : 0;
                s.memory = {delay_store + memory_offset, size}; s.stamps = {stamp_store + memory_offset, size}; memory_offset += size;
#endif
            }
        }
    }
    uint32_t point_offset = 0, value_offset = 0, clip_offset = 0;
    for (uint32_t i = 0; i < SONG_CURVE_COUNT; ++i) {
        auto& curve = curves[i]; curve.length = real(p);
        const uint8_t flags = *p++; curve.linear = flags & 1;
        curve.count = uint16_t(integer(p)); const auto width = integer(p); curve.points = points + point_offset;
        const double step = SONG_GRIDS && (flags & 2) ? real(p) : 0;
        for (uint32_t k = 0; k < curve.count; ++k) {
            auto& point = points[point_offset++]; point.beat = step ? double(k) * step : real(p);
            point.values = curve_values + value_offset;
            for (uint32_t c = 0; c < width; ++c) curve_values[value_offset++] = constants[integer(p)];
        }
    }
    for (uint32_t i = 0; i < SONG_LANE_COUNT; ++i) {
        auto& lane = lanes[i]; lane.target = uint16_t(integer(p)); lane.width = uint16_t(integer(p));
        lane.loop = *p++ != 0;
        if (!SONG_BANKS) { lane.curve = uint16_t(i); continue; }
        lane.bank = *p++ != 0; lane.curve = uint16_t(integer(p));
        lane.idle = curve_values + value_offset;
        for (uint32_t c = 0; c < lane.width; ++c) curve_values[value_offset++] = constants[integer(p)];
        lane.clips = clips + clip_offset; lane.clip_count = uint16_t(integer(p));
        for (uint32_t c = 0; c < lane.clip_count; ++c) {
            auto& clip = clips[clip_offset++]; clip.curve = uint16_t(integer(p));
            clip.beat = real(p); clip.length = real(p); clip.offset = real(p); clip.loop = *p++ != 0;
        }
    }
#if defined(SQR_KERNEL_sine) || defined(SQR_KERNEL_phase_oscillator) || defined(SQR_KERNEL_wavetable)
    for (uint32_t i = 0; i <= 4096; ++i) sine_table[i] = float(dsp::sin(double(i) * 2 * pi / 4096));
#endif
#ifdef SQR_KERNEL_wavetable
    const uint8_t* wave = wave_data;
    uint32_t wave_offset = 0;
    for (auto& bank : wavetable_banks) {
        bank.frames = *wave++;
        bank.samples = {wavetable_store + wave_offset, bank.frames * wavetable_stride * wavetable_bands};
        for (uint32_t frame = 0; frame < bank.frames; ++frame) {
            int16_t harmonics[32];
            for (auto& harmonic : harmonics) {
                const auto low = *wave++;
                const uint32_t bits = low | uint32_t(*wave++) << 8;
                harmonic = int16_t(bits < 32768 ? int(bits) : int(bits) - 65536);
            }
            generate_wavetable(wavetable_store + wave_offset, harmonics, sine_table);
            wave_offset += wavetable_stride * wavetable_bands;
        }
    }
#endif
    event_cursor = song_events; remaining_events = SONG_EVENTS; next_event_frame = 0;
#if SONG_SPLIT_EVENTS
    const uint8_t* streams = song_events + SONG_EVENTS;
    auto stream = [&]() {
        const auto length = integer(streams);
        const auto* start = streams;
        streams += length;
        return start;
    };
    for (auto& inst : instruments) {
        inst.times = stream(); inst.tags = stream();
        inst.pitches = stream(); inst.velocities = stream();
    }
#endif
    if (remaining_events) advance_event();
#if SONG_CONTROL_EVENTS
    control_cursor = song_controls; remaining_controls = SONG_CONTROL_EVENTS;
    next_control_frame = integer(control_cursor);
#endif
}
extern "C" void song_render(float* output, unsigned frames) {
    while (frames--) {
        if (frame < SONG_FRAMES) {
            while (remaining_events && next_event_frame <= frame) event();
            automate();
#if SONG_CONTROL_EVENTS
            while (remaining_controls && next_control_frame <= frame) {
                const auto target = integer(control_cursor);
                automation_values[target] = constants[integer(control_cursor)];
                if (--remaining_controls) next_control_frame += integer(control_cursor);
            }
#endif
            run_program(programs[0], state_store, root_values, nullptr);
            *output++ = root_values[programs[0].outputs[0]];
            *output++ = root_values[programs[0].outputs[programs[0].outputs_count > 1 ? 1 : 0]];
#if SONG_LANE_COUNT || defined(SQR_KERNEL_transport_beats) || defined(SQR_KERNEL_wave)
            const double increment = double(SONG_TEMPO) / (60.0 * SONG_RATE) - beat_error;
            const double next = beat + increment;
            beat_error = (next - beat) - increment; beat = next;
#endif
            ++frame;
        } else { *output++ = 0; *output++ = 0; }
    }
}
