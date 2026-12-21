#include "sqrctl/engine.hpp"
#include <algorithm>
#include <charconv>
#include <cmath>
#include <functional>

namespace sqrctl {
namespace {
Port signal(std::string id, std::vector<float> defaults = {0}) {
    return {std::move(id), "signal", std::move(defaults)};
}
Port midi_port(std::string id) {
    return {std::move(id), "midi", {}};
}
void require(bool condition, std::string_view message) {
    if (!condition)
        throw Error("invalid_graph", std::string(message));
}
bool valid_id(const std::string& id) {
    return !id.empty() && id.size() <= 128 &&
           std::all_of(id.begin(), id.end(), [](unsigned char c) { return c >= 33 && c <= 126; });
}
} // namespace
const std::map<std::string, Descriptor>& registry() {
    static const auto result = [] {
        std::map<std::string, Descriptor> r;
        auto add = [&](std::string id, std::vector<Port> in, std::vector<Port> out) {
            r.emplace(id, Descriptor{id, std::move(in), std::move(out)});
        };
        add("group", {}, {});
        add("instrument", {midi_port("midi")}, {});
        add("group.input", {}, {signal("out")});
        add("group.output", {signal("in")}, {});
        add("constant", {signal("value")}, {signal("out")});
        add("oscillator", {signal("frequency", {440}), signal("amplitude", {1})}, {signal("out")});
        add("noise", {signal("amplitude", {1})}, {signal("out")});
        add("noise.color", {signal("amplitude", {1})}, {signal("out")});
        add("noise.dust", {signal("density", {100}), signal("amplitude", {1})}, {signal("out")});
        add("envelope.percussive", {signal("trigger"), signal("attack", {.001f}), signal("decay", {.2f}), signal("attackCurve"), signal("decayCurve", {-.6f})}, {signal("out")});
        add("resonator.string.stiff", {signal("excitation"), signal("frequency", {220}), signal("gate"), signal("decay", {2}), signal("brightness", {.5f}), signal("pluck", {.5f}), signal("stiffness", {.3f}), signal("pickup", {.22f})}, {signal("out")});
        add("oscillator.phase", {signal("frequency", {440}), signal("amplitude", {1}), signal("phase"), signal("feedback")}, {signal("out")});
        add("oscillator.wavetable", {signal("frequency", {440}), signal("amplitude", {1}), signal("position")}, {signal("out")});
        add("adsr.curved", {signal("gate"), signal("attack", {.01f}), signal("decay", {.1f}), signal("sustain", {.7f}), signal("release", {.2f}), signal("attackCurve"), signal("decayCurve"), signal("releaseCurve")}, {signal("out")});
        add("oscillator.morph", {signal("frequency", {440}), signal("amplitude", {1}), signal("shape"), signal("width", {.5f})}, {signal("out")});
        add("exciter.burst", {signal("gate"), signal("duration", {.006f}), signal("brightness", {.65f}), signal("amplitude", {.5f})}, {signal("out")});
        add("resonator.modal", {signal("excitation"), signal("frequency", {220}), signal("decay", {2}), signal("structure", {.2f}), signal("brightness", {.7f}), signal("damping", {.3f})}, {signal("out")});
        add("pulse", {signal("frequency", {440}), signal("amplitude", {1}), signal("width", {0.5f})},
            {signal("out")});
        add("add", {signal("a"), signal("b")}, {signal("out")});
        add("multiply", {signal("a"), signal("b", {1})}, {signal("out")});
        add("gain", {signal("in"), signal("gain", {1})}, {signal("out")});
        add("clip", {signal("in"), signal("limit", {1})}, {signal("out")});
        add("filter", {signal("in"), signal("cutoff", {1200})}, {signal("out")});
        add("filter.crossover", {signal("in"), signal("frequency", {1000})}, {signal("low"), signal("high")});
        add("filter.svf", {signal("in"), signal("cutoff", {1200}), signal("q", {0.70710678f})},
            {signal("out")});
        add("adsr",
            {signal("gate"), signal("attack", {0.01f}), signal("decay", {0.1f}), signal("sustain", {0.7f}),
             signal("release", {0.2f})},
            {signal("out")});
        add("delay", {signal("in"), signal("seconds", {0.25f}), signal("feedback", {0.25f})},
            {signal("out")});
        add("feedback", {signal("in")}, {signal("out")});
        add("envelope.follow", {signal("in"), signal("attack", {.005f}), signal("release", {.1f})}, {signal("out")});
        add("slew", {signal("in"), signal("rise", {.02f}), signal("fall", {.02f})}, {signal("out")});
        add("amplitude.toDb", {signal("in")}, {signal("out")});
        add("db.toAmplitude", {signal("in")}, {signal("out")});
        add("dynamics.curve", {signal("in"), signal("threshold", {-18}), signal("ratio", {4}), signal("knee", {6})}, {signal("out")});
        add("compressor", {signal("in"), signal("sidechain"), signal("threshold", {-18}), signal("ratio", {4}), signal("knee", {6}), signal("attack", {.01f}), signal("release", {.15f}), signal("makeup", {0})}, {signal("out"), signal("gain")});
        add("limiter", {signal("in"), signal("ceiling", {-1}), signal("release", {.1f})}, {signal("out"), signal("gain")});
        add("saturator", {signal("in"), signal("drive", {6}), signal("bias"), signal("trim"), signal("mix", {1})}, {signal("out")});
        add("wavefolder", {signal("in"), signal("drive", {6}), signal("bias"), signal("trim"), signal("mix", {1})}, {signal("out")});
        add("dc.block", {signal("in"), signal("cutoff", {10})}, {signal("out")});
        add("resonator.string", {signal("excitation"), signal("frequency", {220}), signal("gate"), signal("decay", {2}), signal("brightness", {.5f}), signal("pluck", {.5f})}, {signal("out")});
        add("lfo", {signal("frequency", {1}), signal("depth", {1}), signal("offset"), signal("reset")}, {signal("out")});
        add("sample.hold", {signal("in"), signal("trigger")}, {signal("out")});
        add("random.smooth", {signal("frequency", {1}), signal("depth", {1}), signal("offset")}, {signal("out")});
        add("crossfade", {signal("a"), signal("b"), signal("mix", {.5f})}, {signal("out")});
        add("filter.allpass", {signal("in"), signal("frequency", {1000})}, {signal("out")});
        add("reverb", {signal("in"), signal("decay", {2}), signal("damping", {.5f}), signal("mix", {.25f})}, {signal("out")});
        add("envelope", {signal("gate"), signal("attack", {0.01f}), signal("release", {0.15f})},
            {signal("out")});
        add("note", {}, {signal("pitch"), signal("gate"), signal("velocity")});
        add("audio.input", {}, {signal("out")});
        add("audio.output", {signal("in")}, {});
        add("osc.output", {signal("value"), signal("trigger")}, {});
        add("vst3", {signal("in", {0, 0}), midi_port("midi")}, {signal("out")});
        add("master", {signal("audio"), signal("bpm", {120})}, {});
        add("mixer.sum", {signal("in"), signal("gain", {1}), signal("mute")}, {signal("out")});
        add("mixer.channel", {signal("in"), signal("gain", {1}), signal("pan"), signal("mute"), signal("solo")},
            {signal("out"), signal("pre")});
        add("mixer.sendto", {signal("in"), signal("gain", {1})}, {signal("out")});
        add("channel.map", {signal("in")}, {signal("out")});
        add("channel.merge", {signal("a"), signal("b")}, {signal("out")});
        add("channel.sum", {signal("in")}, {signal("out")});
        add("sample", {signal("gate"), signal("rate", {1}), signal("pitch")}, {signal("out")});
        add("midi.input", {}, {midi_port("out")});
        add("midi.output", {midi_port("in")}, {});
        add("midi.transpose", {midi_port("in")}, {midi_port("out")});
        add("midi.filter", {midi_port("in")}, {midi_port("out")});
        add("midi.merge", {midi_port("in")}, {midi_port("out")});
        add("midi.note", {signal("note", {60}), signal("gate"), signal("velocity", {100})}, {midi_port("out")});
        add("midi.to_float", {midi_port("in")}, {signal("out")});
        add("midi.chord", {midi_port("in")}, {midi_port("out")});
        add("midi.arpeggiator", {midi_port("in"), signal("rate", {.25f}), signal("gate", {.5f})}, {midi_port("out")});
        add("sequencer", {midi_port("in")}, {midi_port("out")});
        add("sequencer.wave", {}, {signal("out")});
        add("sequencer.speech", {}, {midi_port("midi"), signal("formants"), signal("voicing"),
                                      signal("breath"), signal("hiss"), signal("accent")});
        add("transport.beats", {}, {signal("out"), signal("phase")});
        add("frac", {signal("in")}, {signal("out")});
        add("automation", {}, {signal("out")});
        return r;
    }();
    return result;
}
Sequence compile_sequence_bank(const Node&);
uint64_t osc_output_key(const Node& node) {
    return stable_key(node.id + ":" + std::to_string(node.incarnation) + ":" + node.data.dump());
}
Automation compile_automation_bank(const Node&);
Sequence compile_sequence(const Node& n) {
    if (n.data.contains("patterns"))
        return compile_sequence_bank(n);
    const auto& data = n.data;
    const auto& notes = data.at("notes");
    require(notes.is_array() && notes.size() <= 1024,
            "Expected up to 1024 pattern notes or steps");
    const bool steps = !notes.empty() && notes.front().is_number_integer();
    const int channel = data.value("channel", 0), velocity = data.value("velocity", 100);
    require(channel >= 0 && channel < 16 && velocity > 0 && velocity < 128, "Invalid pattern defaults");
    const double step = data.value("beatsPerStep", 0.25), gate = data.value("gate", 0.5);
    require(std::isfinite(step) && step >= 0.015625 && step <= 64 && std::isfinite(gate) && gate > 0 &&
                gate <= 1,
            "Invalid step timing");
    const double length = steps ? notes.size() * step : data.at("length").get<double>();
    require(std::isfinite(length) && length >= 0.015625 && length <= 65536, "Invalid pattern length");
    struct Note {
        double beat, duration;
        int pitch, velocity, channel;
    };
    std::vector<Note> pattern;
    for (size_t i = 0; i < notes.size(); ++i) {
        Note note;
        if (steps) {
            require(notes[i].is_number_integer(), "Mixed step and note formats");
            note = {i * step, step * gate, notes[i].get<int>(), velocity, channel};
            require(note.pitch >= -1 && note.pitch < 128, "Invalid step pitch");
            if (note.pitch < 0)
                continue;
        } else {
            const auto& item = notes[i];
            note = {item.at("beat"), item.at("duration"), item.at("note"), item.value("velocity", velocity),
                    item.value("channel", channel)};
        }
        require(std::isfinite(note.beat) && note.beat >= 0 && std::isfinite(note.duration) &&
                    note.duration > 0 && note.beat + note.duration <= 65536 + 1e-10,
                "Note outside supported timing range");
        require(note.pitch >= 0 && note.pitch < 128 && note.velocity > 0 && note.velocity < 128 &&
                    note.channel >= 0 && note.channel < 16,
                "Invalid note data");
        // Keep overflow notes in the document so shortening a loop is reversible.
        // Only the active range is compiled; each cycle owns its note-offs.
        if (note.beat < length) {
            note.duration = std::min(note.duration, length - note.beat);
            pattern.push_back(note);
        }
    }
    const auto clips = data.value("clips", Json::array({{{"beat", 0}, {"repeats", 1}}}));
    require(clips.is_array() && !clips.empty() && clips.size() <= 256, "Expected 1..256 pattern placements");
    Sequence sequence;
    sequence.source = stable_key(n.id + ":" + std::to_string(n.incarnation));
    sequence.loop = data.value("loop", !data.contains("clips"));
    uint64_t key = 0;
    for (const auto& clip : clips) {
        const double beat = clip.at("beat");
        const int repeats = clip.value("repeats", 1), transpose = clip.value("transpose", 0);
        require(std::isfinite(beat) && beat >= 0 && repeats > 0 && repeats <= 1024 && transpose >= -127 &&
                    transpose <= 127,
                "Invalid pattern placement");
        require(sequence.events.size() + pattern.size() * size_t(repeats) * 2 <= 16384,
                "Sequence event capacity exceeded");
        sequence.length = std::max(sequence.length, beat + repeats * length);
        for (int repeat = 0; repeat < repeats; ++repeat)
            for (const auto& note : pattern) {
                const int pitch = note.pitch + transpose;
                require(pitch >= 0 && pitch < 128, "Transposed note out of range");
                const double position = beat + repeat * length + note.beat;
                ++key;
                sequence.events.push_back(
                    {position, key, uint32_t(0x90 | note.channel | (pitch << 8) | (note.velocity << 16))});
                sequence.events.push_back(
                    {position + note.duration, key, uint32_t(0x80 | note.channel | (pitch << 8))});
            }
    }
    if (data.contains("songLength")) {
        const double total = data.at("songLength");
        require(std::isfinite(total) && total >= sequence.length, "Song length truncates a placement");
        sequence.length = total;
    }
    require(sequence.length <= 1e6, "Sequence length exceeds capacity");
    std::stable_sort(sequence.events.begin(), sequence.events.end(), [](const auto& a, const auto& b) {
        if (a.beat != b.beat)
            return a.beat < b.beat;
        return (a.data & 0xf0) < (b.data & 0xf0); // note-offs precede note-ons at equal beats
    });
    return sequence;
}
Automation compile_automation(const Node& node) {
    if (node.data.contains("patterns"))
        return compile_automation_bank(node);
    const auto& data = node.data;
    require(!data.contains("target"), "Automation uses an out signal; target references are not supported");
    const auto& points = data.at("points");
    require(points.is_array() && !points.empty() && points.size() <= 4096,
            "Expected 1..4096 automation points");
    size_t width = points.front().at("values").get<std::vector<float>>().size();
    require(width > 0 && width <= max_channels, "Automation needs 1..32 output channels");
    Automation a;
    a.key = stable_key(node.id + ":" + std::to_string(node.incarnation));
    a.length = data.at("length");
    require(std::isfinite(a.length) && a.length > 0 && a.length <= 1e6, "Invalid automation length");
    a.loop = data.value("loop", false);
    const auto interpolation = data.value("interpolation", std::string("linear"));
    require(interpolation == "linear" || interpolation == "hold", "Unknown automation interpolation");
    a.linear = interpolation == "linear";
    for (uint32_t c = 0; c < width; ++c)
        a.targets.push_back(parameter_key(node, "output/out", c));
    double previous = -1;
    for (const auto& item : points) {
        AutomationPoint point{item.at("beat"), item.at("values").get<std::vector<float>>()};
        require(std::isfinite(point.beat) && point.beat >= 0 && point.beat > previous &&
                    point.beat <= a.length,
                "Automation points must be increasing and within the lane length");
        require(point.values.size() == width, "Automation values must have a consistent channel count");
        for (float value : point.values)
            require(std::isfinite(value) && std::abs(value) <= 1e9f, "Invalid automation value");
        previous = point.beat;
        a.points.push_back(std::move(point));
    }
    require(a.points.front().beat == 0, "Automation must begin at beat zero");
    return a;
}
#include "sequence_model.inc"
#include "speech.inc"
Document::Document() {
    nodes.emplace("root", Node{"root", "group", "", 0, Json::object(), Json::object(), "Root"});
    nodes.emplace("master", Node{"master", "master", "root", next_id++, Json::object(), Json::object(), "Master"});
    nodes.emplace("mixer-sum", Node{"mixer-sum", "mixer.sum", "root", next_id++, Json::object(), Json::object(), "Mixer Sum"});
    edges.emplace("mixer-master", Edge{"mixer-master", "mixer-sum", "out", "master", "audio"});
}
Json Document::json() const {
    Json ns = Json::array(), es = Json::array();
    for (const auto& [id, n] : nodes)
        ns.push_back({{"id", id},
                      {"type", n.type},
                      {"parent", n.parent},
                      {"incarnation", std::to_string(n.incarnation)},
                      {"parameters", n.parameters},
                      {"data", n.data},
                      {"name", n.name},
                      {"metadata", n.metadata}});
    for (const auto& [id, e] : edges)
        es.push_back({{"id", id}, {"from", e.from}, {"output", e.output}, {"to", e.to}, {"input", e.input}});
    return {{"format", 1},
            {"revision", std::to_string(revision)},
            {"nextId", std::to_string(next_id)},
            {"nodes", ns},
            {"connections", es},
            {"data", data}};
}
std::set<std::string> Document::sample_dependencies() const {
    std::set<std::string> ids;
    for (const auto& [key, node] : nodes) {
        if (node.type == "sample" && node.data.contains("asset") && node.data.at("asset").is_string())
            ids.insert(node.data.at("asset").get<std::string>());
        if (node.type == "sequencer.wave" && node.data.contains("patterns"))
            for (const auto& pattern : node.data.at("patterns"))
                if (pattern.contains("asset") && pattern.at("asset").is_string())
                    ids.insert(pattern.at("asset").get<std::string>());
    }
    return ids;
}
Document Document::from_json(const Json& j) {
    require(j.is_object() && j.at("format") == 1, "Unsupported document format");
    require(j.at("nodes").is_array() && j.at("connections").is_array(),
            "Expected node and connection arrays");
    Document d;
    d.nodes.clear();
    d.edges.clear();
    d.revision = std::stoull(j.value("revision", std::string("0")));
    d.next_id = std::stoull(j.value("nextId", std::string("1")));
    for (const auto& n : j.at("nodes")) {
        Node node{n.at("id"),
                  n.at("type"),
                  n.at("parent"),
                  std::stoull(n.at("incarnation").get<std::string>()),
                  n.value("parameters", Json::object()),
                  n.value("data", Json::object()),
                  n.value("name", std::string()),
                  n.value("metadata", Json::object())};
        require(d.nodes.emplace(node.id, node).second, "Duplicate node ID");
        d.next_id = std::max(d.next_id, node.incarnation + 1);
    }
    for (const auto& e : j.at("connections")) {
        Edge edge{e.at("id"), e.at("from"), e.at("output"), e.at("to"), e.at("input")};
        require(d.edges.emplace(edge.id, edge).second, "Duplicate connection ID");
    }
    d.data = j.value("data", Json::object());
    // Upgrade earlier snapshots once. An explicitly disconnected sum stays disconnected.
    if (!d.nodes.contains("mixer-sum")) {
        d.nodes.emplace("mixer-sum", Node{"mixer-sum", "mixer.sum", "root", d.next_id++, Json::object(), Json::object(), "Mixer Sum"});
        std::string id = "mixer-master";
        while (d.edges.contains(id)) id += "-";
        d.edges.emplace(id, Edge{id, "mixer-sum", "out", "master", "audio"});
    }
    return d;
}
std::vector<Port> Document::inputs(const Node& n) const {
    if (n.type == "group" || n.type == "instrument") {
        std::vector<Port> out;
        if (n.type == "instrument")
            out.push_back(midi_port("midi"));
        for (const auto& [id, c] : nodes)
            if (c.parent == n.id && c.type == "group.input")
                out.push_back({c.data.at("port"), c.data.value("kind", std::string("signal")),
                               c.data.value("kind", std::string("signal")) == "midi" ? std::vector<float>{} : c.parameters.value("default", std::vector<float>{0})});
        return out;
    }
    if (n.type == "group.output")
        return {{"in", n.data.value("kind", std::string("signal")), n.data.value("kind", std::string("signal")) == "midi" ? std::vector<float>{} : std::vector<float>{0}}};
    auto it = registry().find(n.type);
    auto ports = it == registry().end() ? std::vector<Port>{} : it->second.inputs;
    if (n.type == "vst3" && n.data.contains("controls"))
        for (const auto& control : n.data.at("controls"))
            ports.push_back(signal("p" + std::to_string(control.at("id").get<uint32_t>()),
                                   {control.value("default", 0.f)}));
    if (n.type == "mixer.channel" && n.data.contains("sends") && n.data.at("sends").is_object())
        for (const auto& [target, tap] : n.data.at("sends").items()) ports.push_back(signal("send:" + target));
    return ports;
}
std::vector<Port> Document::outputs(const Node& n) const {
    if (n.type == "group" || n.type == "instrument") {
        std::vector<Port> out;
        for (const auto& [id, c] : nodes)
            if (c.parent == n.id && c.type == "group.output")
                out.push_back({c.data.at("port"), c.data.value("kind", std::string("signal")), {}});
        return out;
    }
    if (n.type == "group.input")
        return {{"out", n.data.value("kind", std::string("signal")), {}}};
    auto it = registry().find(n.type);
    return it == registry().end() ? std::vector<Port>{} : it->second.outputs;
}
bool Document::descendant(const std::string& id, const std::string& ancestor) const {
    auto it = nodes.find(id);
    size_t depth = 0;
    while (it != nodes.end() && depth++ <= nodes.size()) {
        if (it->first == ancestor)
            return true;
        it = nodes.find(it->second.parent);
    }
    return false;
}
std::vector<float> Document::values(const Node& n, const Port& p) const {
    auto out = n.parameters.contains(p.id) ? n.parameters.at(p.id).get<std::vector<float>>() : p.defaults;
    require(!out.empty() && out.size() <= max_channels, "Signal values must have 1..32 channels");
    for (float v : out)
        require(std::isfinite(v) && std::abs(v) <= 1e9f, "Parameter must be finite and bounded");
    return out;
}
void Document::validate(bool allow_unknown) const {
    require(nodes.contains("root") && nodes.at("root").type == "group" && nodes.at("root").parent.empty(),
            "Missing root group");
    require(nodes.contains("master") && nodes.at("master").type == "master" && nodes.at("master").parent == "root",
            "Missing root master node");
    require(nodes.contains("mixer-sum") && nodes.at("mixer-sum").type == "mixer.sum" && nodes.at("mixer-sum").parent == "root",
            "Missing root Mixer Sum node");
    require(data.is_object(), "Document data must be an object");
    std::set<uint64_t> incarnations;
    size_t automation_lanes = 0, automation_points = 0, automation_values = 0, wave_lanes = 0;
    for (const auto& [id, n] : nodes) {
        require(valid_id(id) && id == n.id, "Invalid node identity");
        require(n.parameters.is_object() && n.data.is_object(), "Node values must be objects");
        require(n.metadata.is_object(), "Node metadata must be an object");
        require(n.metadata.dump().size() <= 65536, "Node metadata exceeds 64 KiB");
        for (const auto& [key, value] : n.metadata.items()) {
            (void)value;
            require(!key.empty() && key.size() <= 256, "Metadata key must contain 1..256 bytes");
        }
        require(incarnations.insert(n.incarnation).second, "Duplicate node incarnation");
        require(allow_unknown || registry().contains(n.type), "Unknown node type: " + n.type);
        if (n.type == "sample") {
            if (n.data.contains("asset")) {
                const auto& id = n.data.at("asset");
                require(id.is_string() && !id.get_ref<const std::string&>().empty() &&
                            id.get_ref<const std::string&>().size() <= 128, "Invalid sample ID");
            }
            const auto mode = n.data.value("mode", std::string("oneShot"));
            require(mode == "oneShot" || mode == "gated" || mode == "loop", "Invalid sampler mode");
            auto integer = [&](const char* key, uint32_t fallback) {
                const auto value = n.data.value(key, Json(fallback));
                require(value.is_number_integer() && value.get<double>() >= 0 && value.get<double>() <= UINT32_MAX,
                        std::string("Expected a non-negative integer for ") + key);
                return value.get<uint32_t>();
            };
            const auto start = integer("startFrame", 0), end = integer("endFrame", UINT32_MAX);
            const auto a = integer("loopStart", start), b = integer("loopEnd", end);
            require(start <= a && a < b && b <= end, "Loop must lie inside a non-empty sample region");
            require(integer("rootNote", 60) <= 127, "Sample root note must be 0..127");
            const auto cents = n.data.value("tuneCents", 0.0), gain = n.data.value("gain", 1.0);
            require(cents >= -1200 && cents <= 1200 && gain >= 0 && gain <= 4, "Invalid sample tuning or gain");
        }
        if (n.type == "vst3") {
            require(n.data.value("plugin", Json("")).is_string(), "VST3 plugin must be a catalog ID");
            require(n.data.value("plugin", std::string()).size() <= 4096, "VST3 plugin ID too long");
            const auto controls = n.data.value("controls", Json::array());
            require(controls.is_array() && controls.size() <= 128, "VST3 supports up to 128 exposed parameters");
            std::set<uint32_t> ids;
            for (const auto& control : controls) {
                require(control.is_object() && control.contains("id") && control.at("id").is_number_integer() &&
                            control.at("id").get<int64_t>() >= 0 && control.at("id").get<uint64_t>() <= UINT32_MAX,
                        "Invalid VST3 parameter ID");
                require(ids.insert(control.at("id").get<uint32_t>()).second, "Duplicate VST3 parameter ID");
                const auto value = control.value("default", 0.f);
                require(std::isfinite(value) && value >= 0 && value <= 1, "VST3 defaults must be normalized (0..1)");
                const auto stored = n.parameters.value("p" + std::to_string(control.at("id").get<uint32_t>()), std::vector<float>{value});
                require(stored.size() == 1 && std::isfinite(stored[0]) && stored[0] >= 0 && stored[0] <= 1,
                        "VST3 parameters must be mono normalized values (0..1)");
            }
            require(n.data.value("stateHex", Json("")).is_string() &&
                        n.data.value("stateHex", std::string()).size() <= 512 * 1024, "Invalid VST3 state");
            const auto saved = n.data.value("parameterValues", Json::object());
            require(saved.is_object() && saved.size() <= 16384, "Invalid VST3 editor parameter values");
            for (const auto& [id, value] : saved.items()) {
                require(!id.empty() && id.size() <= 10 && id.find_first_not_of("0123456789") == std::string::npos &&
                            std::stoull(id) <= UINT32_MAX && std::to_string(std::stoull(id)) == id,
                        "Invalid VST3 editor parameter ID");
                require(value.is_number() && std::isfinite(value.get<double>()) && value >= 0 && value <= 1,
                        "VST3 editor values must be normalized (0..1)");
            }
        }
        if (n.type == "master") {
            require(id == "master" && n.parent == "root", "Master must be the permanent root master node");
            const auto bpm = values(n, Port{"bpm", "signal", {120}});
            require(bpm.size() == 1 && bpm[0] >= 1 && bpm[0] <= 1000, "BPM must be a mono value in 1..1000");
        }
        if (n.type.starts_with("mixer.")) {
            if (n.type == "mixer.sum")
                require(id == "mixer-sum" && n.parent == "root", "Mixer Sum must be the permanent root node");
            std::set<std::string> ancestors;
            for (auto p = n.parent; !p.empty() && nodes.contains(p); p = nodes.at(p).parent) {
                require(ancestors.insert(p).second, "Containment cycle");
                require(nodes.at(p).type != "instrument", "Mixer nodes cannot be inside an instrument");
            }
            for (const auto& port : inputs(n)) {
                if (port.id == "in") continue;
                const auto v = values(n, port);
                require(v.size() == 1, "Mixer controls require mono values: " + port.id);
                const float low = port.id == "pan" ? -1.f : 0.f;
                const float high = port.id == "gain" ? 4.f : 1.f;
                require(v[0] >= low && v[0] <= high, "Mixer control outside range: " + port.id);
            }
            if (n.type == "mixer.sendto") require(!n.data.contains("target"), "Aux buses output through graph cables");
            if (n.type == "mixer.channel") {
                const auto target = n.data.value("target", std::string("mixer-sum"));
                require(target.empty() || (nodes.contains(target) &&
                    (nodes.at(target).type == "mixer.channel" || target == "mixer-sum")),
                    "Mixer destination must be a mixer channel or an allowed sum");
                require(target != id, "A mixer node cannot route to itself");
            }
            if (n.type == "mixer.channel" && n.data.contains("sends")) {
                require(n.data.at("sends").is_object(), "Mixer sends must be an object");
                for (const auto& [target, tap] : n.data.at("sends").items()) {
                    require(nodes.contains(target) && nodes.at(target).type == "mixer.sendto", "Send destination must be an aux bus");
                    require(tap == "out" || tap == "pre", "Send tap must be out or pre");
                }
            }
        }
        if (id != "root") {
            require(nodes.contains(n.parent), "Missing parent");
            const auto& parent = nodes.at(n.parent);
            require(parent.type == "group" || parent.type == "instrument", "Parent is not a group");
            require(!descendant(n.parent, id), "Containment cycle");
            auto p = n.parent;
            unsigned depth = 0;
            while (p != "root") {
                require(++depth <= 32, "Group depth exceeds 32");
                p = nodes.at(p).parent;
            }
        }
        if (n.type == "instrument") {
            auto p = n.parent;
            while (!p.empty()) {
                require(nodes.at(p).type != "instrument", "Nested instruments are not supported");
                p = nodes.at(p).parent;
            }
            require(n.data.value("voices", 16) > 0 && n.data.value("voices", 16) <= int(max_voices),
                    "Voice count out of range");
            const double bend_range = n.data.value("pitchBendRange", 2.0);
            require(std::isfinite(bend_range) && bend_range >= 0 && bend_range <= 96,
                    "Pitch bend range must be 0..96 semitones");
        }
        if (n.type == "osc.output") {
            require(n.data.value("enabled", Json(false)).is_boolean(), "OSC enabled must be boolean");
            const auto host = n.data.value("host", std::string("127.0.0.1"));
            size_t begin = 0;
            for (unsigned part = 0; part < 4; ++part) {
                const auto end = part == 3 ? host.size() : host.find('.', begin);
                require(end != std::string::npos && end > begin && end - begin <= 3, "OSC host must be a numeric IPv4 address");
                unsigned octet = 0;
                const auto parsed = std::from_chars(host.data() + begin, host.data() + end, octet);
                require(parsed.ec == std::errc{} && parsed.ptr == host.data() + end && octet <= 255 &&
                        (end - begin == 1 || host[begin] != '0'), "OSC host must be a numeric IPv4 address");
                begin = end + 1;
            }
            const auto port = n.data.value("port", Json(9001));
            require(port.is_number_integer() && port >= 1 && port <= 65535, "OSC port must be 1..65535");
            const auto address = n.data.value("address", std::string("/value"));
            require(address.size() >= 2 && address.size() <= 256 && address.front() == '/' &&
                    address.back() != '/' && address.find("//") == std::string::npos &&
                    address.find_first_of(" #*,?[]{}") == std::string::npos &&
                    std::all_of(address.begin(), address.end(), [](unsigned char c) { return c >= 33 && c <= 126; }),
                    "OSC address must be an exact path such as /synth/cutoff");
            const auto mode = n.data.value("mode", std::string("continuous"));
            require(mode == "continuous" || mode == "trigger", "OSC mode must be continuous or trigger");
            const auto format = n.data.value("format", std::string("float"));
            require(format == "float" || format == "int" || format == "bool", "OSC format must be float, int or bool");
            const auto rate = n.data.value("rate", 60.0);
            require(std::isfinite(rate) && rate >= 1 && rate <= 240, "OSC rate must be 1..240 Hz");
            require(values(n, Port{"trigger", "signal", {0}}).size() == 1, "OSC trigger must be mono");
            for (auto parent = n.parent; !parent.empty(); parent = nodes.at(parent).parent)
                require(nodes.at(parent).type != "instrument", "OSC outputs must be outside instruments");
        }
        if (n.type == "vst3")
            for (auto parent = n.parent; !parent.empty(); parent = nodes.at(parent).parent)
                require(nodes.at(parent).type != "instrument", "VST3 manages its own voices; place it outside instruments");
        if (n.type == "group.input" || n.type == "group.output") {
            require(n.data.contains("port") && valid_id(n.data.at("port")),
                    "Group port requires a stable port ID");
            require(n.parent != "root", "Root uses audio.input/audio.output endpoints");
        }
        if (allow_unknown && !registry().contains(n.type))
            continue;
        for (const auto& ps : {inputs(n), outputs(n)}) {
            std::set<std::string> seen;
            for (const auto& p : ps) {
                require(seen.insert(p.id).second, "Duplicate port ID");
                require(p.kind == "signal" || p.kind == "midi", "Unknown port kind");
            }
        }
        for (const auto& p : inputs(n))
            if (p.kind == "signal")
                (void)values(n, p);
        for (const auto& [key, v] : n.parameters.items()) {
            bool known = n.type == "group.input" && key == "default";
            for (const auto& p : inputs(n))
                if (p.id == key && p.kind == "signal")
                    known = true;
            require(known, "Unknown parameter: " + key);
            require(v.is_array(), "Parameter values must be arrays");
        }
        if (n.type == "oscillator") {
            auto wave = n.data.value("wave", std::string("sine"));
            require(wave == "sine" || wave == "saw", "Unsupported waveform");
        }
        if (n.type == "envelope.follow") {
            const auto mode = n.data.value("mode", std::string("peak"));
            require(mode == "peak" || mode == "rms", "Invalid follower mode");
        }
        if (n.type == "noise.color") {
            const auto color = n.data.value("color", std::string("white"));
            require(color == "white" || color == "pink" || color == "brown" || color == "blue", "Invalid noise color");
        }
        if (n.type == "oscillator.wavetable" && n.data.contains("frames")) {
            const auto& frames = n.data.at("frames");
            require(frames.is_array() && !frames.empty() && frames.size() <= 8, "Wavetables require 1..8 harmonic frames");
            for (const auto& frame : frames) {
                require(frame.is_array() && frame.size() == 32, "Each wavetable frame requires 32 harmonic amplitudes");
                for (const auto& coefficient : frame)
                    require(coefficient.is_number_integer() && coefficient >= -32767 && coefficient <= 32767,
                            "Harmonic amplitudes must be integers from -32767 to 32767");
            }
        }
        if (n.type == "lfo") {
            const auto wave = n.data.value("wave", std::string("sine"));
            require(wave == "sine" || wave == "triangle" || wave == "saw" || wave == "square", "Invalid LFO waveform");
        }
        if (n.type == "limiter") {
            const double ms = n.data.value("lookaheadMs", 5.0);
            require(std::isfinite(ms) && ms >= 0 && ms <= 20, "Lookahead must be 0..20 ms");
        }
        if (n.type == "compressor" || n.type == "limiter")
            for (const auto& [port, value] : n.parameters.items())
                if (port != "in" && port != "sidechain")
                    require(value.size() == 1, "Linked dynamics controls require mono values: " + port);
        if (n.type == "filter.svf") {
            const auto mode = n.data.value("mode", std::string("lowpass"));
            require(mode == "lowpass" || mode == "highpass" || mode == "bandpass" || mode == "notch",
                    "Unsupported filter mode");
        }
        if (n.type == "audio.input" || n.type == "feedback") {
            const auto channels = n.data.value("channels", n.type == "feedback" ? 1 : 2);
            require(channels > 0 && channels <= 32, "Invalid signal channel count");
        }
        if (n.type == "channel.map") {
            auto map = n.data.at("channels").get<std::vector<int>>();
            require(!map.empty() && map.size() <= 32, "Invalid channel map");
            for (int i : map)
                require(i >= 0 && i < 32, "Invalid mapped channel");
        }
        if (n.type == "midi.transpose")
            require(std::abs(n.data.value("semitones", 0)) <= 127, "Transpose out of range");
        if (n.type == "midi.note" || n.type == "midi.to_float" || n.type == "midi.chord" || n.type == "midi.arpeggiator") {
            auto integer = [&](const char* key, int fallback, int low, int high) {
                require(!n.data.contains(key) || n.data.at(key).is_number_integer(), "MIDI settings require integers");
                const auto value = n.data.value(key, int64_t(fallback));
                require(value >= low && value <= high, "MIDI setting out of range");
            };
            if (n.type == "midi.note" || n.type == "midi.to_float")
                integer("channel", n.type == "midi.note" ? 0 : -1, n.type == "midi.note" ? 0 : -1, 15);
            if (n.type == "midi.to_float") {
                integer("controller", 1, 0, 127);
                const auto mode = n.data.value("mode", std::string("cc"));
                require(mode == "cc" || mode == "note" || mode == "velocity" || mode == "gate" || mode == "pitchbend" || mode == "pressure", "Invalid MIDI conversion mode");
            }
            if (n.type == "midi.chord") {
                const auto intervals = n.data.value("intervals", Json{0, 4, 7});
                require(intervals.is_array() && !intervals.empty() && intervals.size() <= 16, "Expected 1..16 chord intervals");
                std::set<int64_t> seen;
                for (const auto& interval : intervals) {
                    require(interval.is_number_integer() && interval.get<int64_t>() >= -127 && interval.get<int64_t>() <= 127, "Invalid chord interval");
                    require(seen.insert(interval.get<int64_t>()).second, "Duplicate chord interval");
                }
            }
            if (n.type == "midi.arpeggiator") {
                integer("octaves", 1, 1, 4);
                const auto direction = n.data.value("direction", std::string("up"));
                require(direction == "up" || direction == "down" || direction == "updown", "Invalid arpeggiator direction");
            }
            if (n.type == "midi.note" || n.type == "midi.arpeggiator") {
                auto parent = n.parent;
                while (!parent.empty()) {
                    require(nodes.at(parent).type != "instrument", "MIDI generators belong outside instrument voices; use a regular group");
                    parent = nodes.at(parent).parent;
                }
            }
        }
        if (n.type == "resonator.modal") {
            const auto modes = n.data.value("modes", Json(8));
            require(modes.is_number_integer() && modes >= 1 && modes <= 16, "Modal mode count must be an integer from 1 to 16");
        }
        if (n.type == "midi.filter") {
            require(n.data.value("channel", -1) >= -1 && n.data.value("channel", -1) < 16,
                    "Invalid MIDI channel");
            require(n.data.value("low", 0) >= 0 && n.data.value("high", 127) <= 127 &&
                        n.data.value("low", 0) <= n.data.value("high", 127),
                    "Invalid MIDI note range");
        }
        if (n.type == "sequencer")
            (void)compile_sequence(n);
        if (n.type == "sequencer.speech") {
            for (auto p = n.parent; !p.empty(); p = nodes.at(p).parent)
                require(nodes.at(p).type != "instrument", "Speech lanes cannot be inside an instrument");
            const auto speech = compile_speech(n);
            for (const auto& [port, lane] : speech.controls) {
                require(++automation_lanes <= 128, "Automation lane capacity exceeded");
                size_t count = lane.points.size();
                for (const auto& pattern : lane.patterns) count += pattern.points.size();
                automation_points += count;
                automation_values += count * lane.targets.size();
            }
            require(automation_points <= 16384 && automation_values <= 262144,
                    "Speech exceeds automation point capacity");
        }
        if (n.type == "sequencer.wave") {
            require(++wave_lanes <= 64, "Wave lane capacity exceeded");
            for (auto p = n.parent; !p.empty(); p = nodes.at(p).parent)
                require(nodes.at(p).type != "instrument", "Wave lanes cannot be inside an instrument");
            (void)compile_wave_bank(n);
        }
        if (n.type == "automation") {
            const auto lane = compile_automation(n);
            require(++automation_lanes <= 128, "Automation lane capacity exceeded");
            automation_points += lane.points.size();
            automation_values += lane.points.size() * lane.targets.size();
            require(automation_points <= 16384 && automation_values <= 262144,
                    "Automation point capacity exceeded");
        }
    }
    std::set<std::string> wires;
    for (const auto& [id, e] : edges) {
        require(valid_id(id) && nodes.contains(e.from) && nodes.contains(e.to),
                "Invalid connection identity or node");
        require(nodes.at(e.from).parent == nodes.at(e.to).parent,
                "Connections must stay within a group; use group ports");
        require(wires.insert(e.from + "\n" + e.output + "\n" + e.to + "\n" + e.input).second,
                "Duplicate connection");
        if (allow_unknown &&
            (!registry().contains(nodes.at(e.from).type) || !registry().contains(nodes.at(e.to).type)))
            continue;
        auto outs = outputs(nodes.at(e.from)), ins = inputs(nodes.at(e.to));
        auto o = std::find_if(outs.begin(), outs.end(), [&](const Port& p) { return p.id == e.output; }),
             i = std::find_if(ins.begin(), ins.end(), [&](const Port& p) { return p.id == e.input; });
        require(o != outs.end() && i != ins.end(), "Unknown connection port");
        require(o->kind == i->kind, "Incompatible port kinds");
    }
}
Json Document::apply(const Json& operations, const std::string& session) {
    require(operations.is_array() && !operations.empty(), "Expected a nonempty operations array");
    Json results = Json::array();
    for (const auto& op : operations) {
        const std::string kind = op.at("op");
        if (kind == "node.create") {
            require(op.at("type") != "master", "The master node cannot be created");
            require(op.at("type") != "mixer.sum", "Every patch already has its Mixer Sum");
            auto incarnation = next_id++;
            if (!op.contains("id"))
                while (nodes.contains("n-" + std::to_string(incarnation)))
                    incarnation = next_id++;
            const std::string id = op.value("id", std::string("n-") + std::to_string(incarnation));
            require(!nodes.contains(id), "Node already exists");
            Node n{id,
                   op.at("type"),
                   op.value("parent", std::string("root")),
                   incarnation,
                   op.value("parameters", Json::object()),
                   op.value("data", Json::object()),
                   op.value("name", std::string()),
                   op.value("metadata", Json::object())};
            if (n.type == "midi.input" || n.type == "midi.output") {
                n.data.erase("owner");
                n.data["available"] = false;
            }
            nodes.emplace(id, n);
            results.push_back({{"id", id}});
        } else if (kind == "node.delete") {
            std::string id = op.at("id");
            require(id != "root" && id != "master" && id != "mixer-sum" && nodes.contains(id), "Cannot delete node");
            std::set<std::string> removed;
            for (const auto& [nid, n] : nodes)
                if (descendant(nid, id))
                    removed.insert(nid);
            for (const auto& nid : removed)
                nodes.erase(nid);
            for (auto& [nid, n] : nodes) {
                if (n.type == "mixer.channel" &&
                    removed.contains(n.data.value("target", std::string()))) n.data["target"] = "";
                if (n.type == "mixer.channel" && n.data.contains("sends"))
                    for (const auto& target : removed) {
                        n.data["sends"].erase(target);
                        n.parameters.erase("send:" + target);
                    }
            }
            std::erase_if(edges, [&](const auto& pair) {
                const auto& edge = pair.second;
                return removed.contains(edge.from) || removed.contains(edge.to) ||
                    (nodes.at(edge.to).type == "mixer.channel" && edge.input.starts_with("send:") && removed.contains(edge.input.substr(5)));
            });
            results.push_back({{"removed", removed}});
        } else if (kind == "node.move") {
            std::string id = op.at("id");
            require(id != "root" && id != "master" && id != "mixer-sum" && nodes.contains(id), "Cannot move node");
            nodes.at(id).parent = op.at("parent");
            results.push_back({{"id", id}});
        } else if (kind == "node.rename") {
            nodes.at(op.at("id")).name = op.at("name");
            results.push_back(Json::object());
        } else if (kind == "node.metadata.set" || kind == "node.metadata.delete") {
            auto& metadata = nodes.at(op.at("id")).metadata;
            const auto key = op.at("key").get<std::string>();
            require(!key.empty() && key.size() <= 256, "Metadata key must contain 1..256 bytes");
            if (kind == "node.metadata.set")
                metadata[key] = op.at("value");
            else
                metadata.erase(key);
            results.push_back(Json::object());
        } else if (kind == "node.data") {
            auto& n = nodes.at(op.at("id"));
            require(n.type != "midi.input" && n.type != "midi.output",
                    "Use device registration to change device metadata");
            n.data = op.at("data");
            results.push_back(Json::object());
        } else if (kind == "parameter.set") {
            auto& n = nodes.at(op.at("nodeId"));
            n.parameters[op.at("portId").get<std::string>()] = op.at("values");
            results.push_back(Json::object());
        } else if (kind == "parameter.delete") {
            auto& n = nodes.at(op.at("nodeId"));
            require(n.parameters.erase(op.at("portId").get<std::string>()) == 1,
                    "Unknown stored parameter");
            results.push_back(Json::object());
        } else if (kind == "connect") {
            auto id = op.value("id", std::string("c-") + std::to_string(next_id++));
            // Explicit IDs and imported documents may occupy future counter values.
            if (!op.contains("id"))
                while (edges.contains(id))
                    id = "c-" + std::to_string(next_id++);
            require(!edges.contains(id), "Connection already exists");
            edges.emplace(id, Edge{id, op.at("from"), op.at("output"), op.at("to"), op.at("input")});
            results.push_back({{"id", id}});
        } else if (kind == "disconnect") {
            require(edges.erase(op.at("id")) == 1, "Unknown connection");
            results.push_back(Json::object());
        } else if (kind == "document.data") {
            data = op.at("data");
            results.push_back(Json::object());
        } else
            throw Error("unknown_operation", "Unknown operation: " + kind);
    }
    (void)session;
    return results;
}
uint64_t parameter_key(const Node& n, std::string_view port, uint32_t channel) {
    return stable_key(n.id + ":" + std::to_string(n.incarnation) + ":" + std::string(port) + ":" +
                      std::to_string(channel));
}
} // namespace sqrctl
