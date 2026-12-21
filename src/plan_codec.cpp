#include "sqrctl/render.hpp"
#include <bit>
#include <stdexcept>

namespace sqrctl {
namespace {
struct Writer {
    std::vector<uint8_t> bytes;
    void u16(uint16_t v) { bytes.push_back(uint8_t(v)); bytes.push_back(uint8_t(v >> 8)); }
    void u32(uint32_t v) {
        for (int i = 0; i < 4; ++i)
            bytes.push_back(uint8_t(v >> (i * 8)));
    }
    void u64(uint64_t v) {
        u32(uint32_t(v));
        u32(uint32_t(v >> 32));
    }
    void f32(float v) {
        u32(std::bit_cast<uint32_t>(v));
    }
    void f64(double v) {
        u64(std::bit_cast<uint64_t>(v));
    }
    void program(const Program& p) {
        u32(uint32_t(p.ops.size()));
        for (const auto& op : p.ops) {
            u32(uint32_t(op.kernel));
            u64(op.key);
            for (auto i : op.in)
                u32(uint32_t(i));
            f32(op.value);
            u32(op.arg);
        }
        u32(uint32_t(p.outputs.size()));
        for (auto o : p.outputs)
            u32(o);
    }
};
struct Reader {
    std::span<const uint8_t> bytes;
    size_t pos{};
    uint32_t remaining_ops{max_operations};
    uint16_t u16() {
        if (bytes.size() - pos < 2) throw std::runtime_error("Truncated render plan");
        const auto low = bytes[pos++];
        return uint16_t(low | uint16_t(bytes[pos++]) << 8);
    }
    uint32_t u32() {
        if (bytes.size() - pos < 4)
            throw std::runtime_error("Truncated render plan");
        uint32_t v = 0;
        for (int i = 0; i < 4; ++i)
            v |= uint32_t(bytes[pos++]) << (i * 8);
        return v;
    }
    uint64_t u64() {
        auto low = u32();
        return uint64_t(low) | (uint64_t(u32()) << 32);
    }
    float f32() {
        return std::bit_cast<float>(u32());
    }
    double f64() {
        return std::bit_cast<double>(u64());
    }
    uint32_t count(uint32_t limit) {
        auto n = u32();
        if (n > limit)
            throw std::runtime_error("Render plan exceeds capacity");
        return n;
    }
    Program program(uint32_t voices = 1) {
        if (!voices) throw std::runtime_error("Invalid instrument capacity");
        Program p;
        auto n = count(remaining_ops / voices);
        remaining_ops -= n * voices;
        p.ops.reserve(n);
        for (uint32_t i = 0; i < n; ++i) {
            Op op;
            op.kernel = Kernel(u32());
            op.key = u64();
            for (auto& in : op.in)
                in = int32_t(u32());
            op.value = f32();
            op.arg = u32();
            p.ops.push_back(op);
        }
        n = count(max_channels);
        for (uint32_t i = 0; i < n; ++i)
            p.outputs.push_back(u32());
        return p;
    }
};
} // namespace
std::vector<uint8_t> encode_plan(const PlanSpec& p) {
    if (!p.native_plugins.empty()) throw std::runtime_error("VST3 requires native Windows rendering; portable plan export is unavailable");
    Writer w;
    w.u32(0x53515250);
    w.u32(17);
    w.u64(p.revision);
    w.f32(p.sample_rate);
    w.f32(p.tempo);
    w.u32(uint32_t(p.bpm));
    w.u32(p.implicit_adds);
    w.program(p.root);
    w.u32(uint32_t(p.instruments.size()));
    for (const auto& i : p.instruments) {
        w.u64(i.key);
        w.u32(i.voices);
        w.f32(i.pitch_bend_range);
        w.program(i.program);
        w.u32(uint32_t(i.inputs.size()));
        for (auto input : i.inputs)
            w.u32(input);
    }
    w.u32(uint32_t(p.routes.size()));
    for (const auto& r : p.routes) {
        w.u64(r.source);
        w.u32(uint32_t(r.instrument));
        w.u64(r.endpoint);
        w.u64(r.capture);
        w.u32(uint32_t(r.processor));
        w.u32(uint32_t(r.steps.size()));
        for (const auto& s : r.steps) {
            w.u32(uint32_t(s.transpose));
            w.u32(uint32_t(s.channel));
            w.u32(uint32_t(s.low));
            w.u32(uint32_t(s.high));
        }
    }
    w.u32(uint32_t(p.sequences.size()));
    for (const auto& s : p.sequences) {
        w.u64(s.source);
        w.f64(s.length);
        w.u32(s.loop);
        w.u32(uint32_t(s.events.size()));
        for (const auto& e : s.events) {
            w.f64(e.beat);
            w.u64(e.note_key);
            w.u32(e.data);
        }
        w.u32(uint32_t(s.patterns.size()));
        for (const auto& pattern : s.patterns) {
            w.u64(pattern.key);
            w.f64(pattern.length);
            w.u32(uint32_t(pattern.events.size()));
            for (const auto& e : pattern.events) {
                w.f64(e.beat);
                w.u64(e.note_key);
                w.u32(e.data);
            }
        }
    }
    w.u32(uint32_t(p.automation.size()));
    for (const auto& lane : p.automation) {
        w.u64(lane.key);
        w.f64(lane.length);
        w.u32(lane.loop);
        w.u32(lane.linear);
        w.u32(uint32_t(lane.targets.size()));
        for (auto target : lane.targets)
            w.u64(target);
        w.u32(uint32_t(lane.points.size()));
        for (const auto& point : lane.points) {
            w.f64(point.beat);
            for (float value : point.values)
                w.f32(value);
        }
        w.u32(uint32_t(lane.patterns.size()));
        for (const auto& pattern : lane.patterns) {
            w.u64(pattern.key);
            w.f64(pattern.length);
            w.u32(pattern.linear);
            w.u32(uint32_t(pattern.points.size()));
            for (const auto& point : pattern.points) {
                w.f64(point.beat);
                for (auto v : point.values)
                    w.f32(v);
            }
        }
        w.u32(uint32_t(lane.clips.size()));
        for (const auto& c : lane.clips) {
            w.u64(c.pattern);
            w.f64(c.beat);
            w.f64(c.length);
            w.f64(c.offset);
            w.u32(c.loop);
            w.u32(uint32_t(c.transpose));
        }
        w.u32(uint32_t(lane.idle.size()));
        for (float v : lane.idle)
            w.f32(v);
    }
    w.u32(uint32_t(p.samples.size()));
    for (const auto& s : p.samples) {
        if (s.info.id.empty()) {
            if (!s.pcm) throw std::runtime_error("Missing inline PCM");
            w.u32(uint32_t(s.pcm->size()));
            for (float x : *s.pcm) w.f32(x);
        } else {
            if (!s.info.valid()) throw std::runtime_error("Invalid sample descriptor");
            w.u32(UINT32_MAX);
            w.u32(s.info.rate);
            w.u32(s.info.channels);
            w.u32(s.info.frames);
            w.bytes.insert(w.bytes.end(), s.info.id.begin(), s.info.id.end());
        }
    }
    if (!p.samples.empty()) {
        w.u32(uint32_t(p.sample_regions.size()));
        for (const auto& r : p.sample_regions) {
            w.u32(r.sample);
            w.u32(r.start);
            w.u32(r.end);
            w.u32(r.loop_start);
            w.u32(r.loop_end);
            w.u32(uint32_t(r.mode));
            w.f32(r.root_hz);
            w.f32(r.tuning);
            w.f32(r.gain);
        }
    }
    w.u32(uint32_t(p.probes.size()));
    for (const auto& probe : p.probes) {
        w.u32(uint32_t(probe.id.size()));
        for (unsigned char c : probe.id) w.u32(c);
        w.u64(probe.key);
        w.u32(uint32_t(probe.instrument));
        w.u32(probe.midi);
        w.u32(uint32_t(probe.channels.size()));
        for (auto c : probe.channels) w.u32(c);
        w.u32(uint32_t(probe.routes.size()));
        for (const auto& route : probe.routes) {
            w.u64(route.source);
            w.u32(uint32_t(route.steps.size()));
            for (const auto& step : route.steps) {
                w.u32(uint32_t(step.transpose)); w.u32(uint32_t(step.channel));
                w.u32(uint32_t(step.low)); w.u32(uint32_t(step.high));
            }
        }
    }
    w.u32(uint32_t(p.midi_processors.size()));
    for (const auto& processor : p.midi_processors) {
        w.u64(processor.source); w.u64(processor.target);
        w.u32(uint32_t(processor.kind));
        for (auto input : processor.inputs) w.u32(uint32_t(input));
        w.u32(uint32_t(processor.channel)); w.u32(uint32_t(processor.controller));
        w.u32(processor.mode); w.u32(processor.octaves);
        w.u32(uint32_t(processor.intervals.size()));
        for (auto interval : processor.intervals) w.u32(uint32_t(interval));
    }
    w.u32(uint32_t(p.wavetables.size()));
    for (const auto& bank : p.wavetables) {
        w.u32(uint32_t(bank.frames.size()));
        for (const auto& frame : bank.frames)
            for (auto harmonic : frame) w.u16(uint16_t(harmonic));
    }
    w.u32(uint32_t(p.waves.size()));
    for (const auto& lane : p.waves) {
        w.u64(lane.key);
        w.u32(uint32_t(lane.patterns.size()));
        for (const auto& pattern : lane.patterns) {
            w.u64(pattern.key);
            w.f64(pattern.length);
            w.u32(pattern.start);
            w.u32(pattern.end);
            w.u32(pattern.sample);
        }
        w.u32(uint32_t(lane.clips.size()));
        for (const auto& clip : lane.clips) {
            w.u64(clip.pattern);
            w.f64(clip.beat);
            w.f64(clip.length);
            w.f64(clip.offset);
            w.u32(clip.loop);
        }
    }
    return std::move(w.bytes);
}
PlanSpec decode_plan(std::span<const uint8_t> bytes) {
    if (bytes.size() > 40 * 1024 * 1024)
        throw std::runtime_error("Render plan too large");
    Reader r{bytes};
    const auto magic = r.u32(), version = r.u32();
    if (magic != 0x53515250 || version < 9 || version > 17)
        throw std::runtime_error("Unknown render plan ABI");
    PlanSpec p;
    p.revision = r.u64();
    p.sample_rate = r.f32();
    p.tempo = r.f32();
    p.bpm = int32_t(r.u32());
    p.implicit_adds = r.u32();
    p.root = r.program();
    auto count = r.count(32);
    for (uint32_t j = 0; j < count; ++j) {
        InstrumentSpec i;
        i.key = r.u64();
        i.voices = r.count(max_voices);
        if (version >= 11) i.pitch_bend_range = r.f32();
        i.program = r.program(i.voices);
        auto n = r.count(max_channels);
        for (uint32_t k = 0; k < n; ++k)
            i.inputs.push_back(r.u32());
        p.instruments.push_back(std::move(i));
    }
    count = r.count(512);
    for (uint32_t j = 0; j < count; ++j) {
        Route route;
        route.source = r.u64();
        route.instrument = int32_t(r.u32());
        route.endpoint = r.u64();
        route.capture = r.u64();
        if (version >= 10) route.processor = int32_t(r.u32());
        auto n = r.count(32);
        for (uint32_t k = 0; k < n; ++k)
            route.steps.push_back({int32_t(r.u32()), int32_t(r.u32()), int32_t(r.u32()), int32_t(r.u32())});
        p.routes.push_back(std::move(route));
    }
    count = r.count(64);
    size_t sequence_events = 0;
    for (uint32_t j = 0; j < count; ++j) {
        Sequence s;
        s.source = r.u64();
        s.length = r.f64();
        s.loop = r.count(1) != 0;
        auto n = r.count(16384);
        sequence_events += n;
        if (sequence_events > 65536)
            throw std::runtime_error("Sequence event capacity exceeded");
        for (uint32_t k = 0; k < n; ++k)
            s.events.push_back({r.f64(), r.u64(), r.u32()});
        const auto patterns = r.count(64);
        for (uint32_t k = 0; k < patterns; ++k) {
            NotePattern pattern;
            pattern.key = r.u64();
            pattern.length = r.f64();
            const auto events = r.count(2048);
            sequence_events += events;
            if (sequence_events > 131072)
                throw std::runtime_error("Pattern bank capacity exceeded");
            for (uint32_t e = 0; e < events; ++e)
                pattern.events.push_back({r.f64(), r.u64(), r.u32()});
            s.patterns.push_back(std::move(pattern));
        }
        p.sequences.push_back(std::move(s));
    }
    count = r.count(128);
    size_t automation_points = 0, automation_values = 0;
    for (uint32_t j = 0; j < count; ++j) {
        Automation lane;
        lane.key = r.u64();
        lane.length = r.f64();
        lane.loop = r.count(1) != 0;
        lane.linear = r.count(1) != 0;
        const auto width = r.count(max_channels);
        for (uint32_t c = 0; c < width; ++c)
            lane.targets.push_back(r.u64());
        const auto n = r.count(4096);
        automation_points += n;
        automation_values += size_t(n) * width;
        if (automation_points > 16384 || automation_values > 262144)
            throw std::runtime_error("Automation capacity exceeded");
        for (uint32_t k = 0; k < n; ++k) {
            AutomationPoint point;
            point.beat = r.f64();
            for (uint32_t c = 0; c < width; ++c)
                point.values.push_back(r.f32());
            lane.points.push_back(std::move(point));
        }
        const auto patterns = r.count(64);
        for (uint32_t k = 0; k < patterns; ++k) {
            CurvePattern pattern;
            pattern.key = r.u64();
            pattern.length = r.f64();
            pattern.linear = r.count(1) != 0;
            const auto points = r.count(4096);
            automation_points += points;
            automation_values += size_t(points) * width;
            if (automation_points > 32768 || automation_values > 524288)
                throw std::runtime_error("Curve bank capacity exceeded");
            for (uint32_t i = 0; i < points; ++i) {
                AutomationPoint point;
                point.beat = r.f64();
                for (uint32_t c = 0; c < width; ++c)
                    point.values.push_back(r.f32());
                pattern.points.push_back(std::move(point));
            }
            lane.patterns.push_back(std::move(pattern));
        }
        const auto clips = r.count(256);
        for (uint32_t k = 0; k < clips; ++k)
            lane.clips.push_back({r.u64(), r.f64(), r.f64(), r.f64(), r.count(1) != 0, int32_t(r.u32())});
        const auto idle = r.count(max_channels);
        for (uint32_t k = 0; k < idle; ++k)
            lane.idle.push_back(r.f32());
        p.automation.push_back(std::move(lane));
    }
    count = r.count(max_samples);
    size_t total = 0;
    for (uint32_t j = 0; j < count; ++j) {
        auto n = r.u32();
        if (version >= 15 && n == UINT32_MAX) {
            Sample s;
            s.info.rate = r.u32();
            s.info.channels = r.u32();
            s.info.frames = r.u32();
            if (r.bytes.size() - r.pos < 71) throw std::runtime_error("Truncated sample ID");
            s.info.id.assign(reinterpret_cast<const char*>(r.bytes.data() + r.pos), 71);
            r.pos += 71;
            if (!s.info.valid()) throw std::runtime_error("Invalid sample descriptor");
            p.samples.push_back(std::move(s));
            continue;
        }
        if (!n || n > (r.bytes.size() - r.pos) / 4) throw std::runtime_error("Invalid inline sample");
        total += n;
        if (total > 8 * 1024 * 1024)
            throw std::runtime_error("Sample capacity exceeded");
        std::vector<float> s;
        s.reserve(n);
        for (uint32_t k = 0; k < n; ++k)
            s.push_back(r.f32());
        p.samples.push_back(std::move(s));
    }
    if (version < 16) {
        // Old sample instructions indexed the whole asset directly.
        for (uint32_t i = 0; i < p.samples.size(); ++i) {
            const auto frames = p.samples[i].info.frames;
            p.sample_regions.push_back({i, 0, frames, 0, frames});
        }
    } else if (!p.samples.empty()) {
        const auto regions = r.count(65536);
        for (uint32_t i = 0; i < regions; ++i)
            p.sample_regions.push_back({r.u32(), r.u32(), r.u32(), r.u32(), r.u32(),
                                        SampleMode(r.u32()), r.f32(), r.f32(), r.f32()});
    }
    count = r.count(max_probes);
    size_t probe_routes = 0;
    for (uint32_t j = 0; j < count; ++j) {
        ProbeSpec probe;
        auto n = r.count(256);
        for (uint32_t i = 0; i < n; ++i) probe.id += char(r.count(127));
        probe.key = r.u64();
        probe.instrument = int32_t(r.u32());
        probe.midi = r.count(1) != 0;
        n = r.count(max_channels);
        for (uint32_t i = 0; i < n; ++i) probe.channels.push_back(r.u32());
        n = r.count(512);
        probe_routes += n;
        if (probe_routes > 8192) throw std::runtime_error("Too many monitor routes");
        for (uint32_t i = 0; i < n; ++i) {
            Route route;
            route.source = r.u64();
            const auto steps = r.count(32);
            for (uint32_t k = 0; k < steps; ++k)
                route.steps.push_back({int32_t(r.u32()), int32_t(r.u32()), int32_t(r.u32()), int32_t(r.u32())});
            probe.routes.push_back(std::move(route));
        }
        p.probes.push_back(std::move(probe));
    }
    if (version >= 10) {
        count = r.count(128);
        for (uint32_t i = 0; i < count; ++i) {
            MidiProcessor processor;
            processor.source = r.u64(); processor.target = r.u64();
            processor.kind = MidiProcessorKind(r.u32());
            for (auto& input : processor.inputs) input = int32_t(r.u32());
            processor.channel = int32_t(r.u32()); processor.controller = int32_t(r.u32());
            processor.mode = r.u32(); processor.octaves = r.u32();
            const auto intervals = r.count(16);
            for (uint32_t k = 0; k < intervals; ++k) processor.intervals.push_back(int32_t(r.u32()));
            p.midi_processors.push_back(std::move(processor));
        }
    }
    if (version >= 13) {
        count = r.count(32);
        for (uint32_t i = 0; i < count; ++i) {
            WavetableSpec bank;
            bank.frames.resize(r.count(8));
            for (auto& frame : bank.frames)
                for (auto& harmonic : frame) {
                    const auto v = r.u16();
                    harmonic = int16_t(v < 32768 ? int(v) : int(v) - 65536);
                }
            p.wavetables.push_back(std::move(bank));
        }
    }
    if (version >= 17) {
        p.waves.resize(r.count(64));
        for (auto& lane : p.waves) {
            lane.key = r.u64();
            lane.patterns.resize(r.count(64));
            for (auto& pattern : lane.patterns)
                pattern = {r.u64(), r.f64(), r.u32(), r.u32(), r.u32()};
            lane.clips.resize(r.count(256));
            for (auto& clip : lane.clips)
                clip = {r.u64(), r.f64(), r.f64(), r.f64(), r.count(1) != 0, 0};
        }
    }
    if (r.pos != bytes.size())
        throw std::runtime_error("Trailing render plan data");
    return p;
}
} // namespace sqrctl
