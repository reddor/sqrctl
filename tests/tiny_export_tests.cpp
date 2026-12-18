#include "sqrctl/engine.hpp"
#include "sqrctl/tiny_export.hpp"
#include "tiny_samples.hpp"
#include <filesystem>
#include <fstream>
#include <iostream>
using namespace sqrctl;
namespace {
Json node(const char* id, const char* type, Json parameters = Json::object(), const char* parent = "root",
          Json data = Json::object()) {
    return {{"op", "node.create"},      {"id", id},    {"type", type}, {"parent", parent},
            {"parameters", parameters}, {"data", data}};
}
Json wire(const char* from, const char* out, const char* to, const char* in) {
    return {{"op", "connect"}, {"from", from}, {"output", out}, {"to", to}, {"input", in}};
}
Json note(double beat, double duration, int pitch) {
    return {{"beat", beat}, {"duration", duration}, {"note", pitch}};
}
Document document(Json operations) {
    Document d;
    d.apply(operations, "test");
    return d;
}
Document sample_song() {
    const auto stereo = fixture_sound(2).info.id, mono = fixture_sound(1).info.id;
    const Json lane = {
        {"patterns", {{{"id","left"}, {"length",.71}, {"asset",stereo}, {"startFrame",21}, {"endFrame",8032}},
                      {{"id","right"}, {"length",.33}, {"asset",mono}, {"endFrame",8192}}}},
        {"clips", {{{"id","a"}, {"pattern","left"}, {"beat",.01}, {"length",1.77}, {"offset",.16}, {"loop",true}},
                   {{"id","b"}, {"pattern","right"}, {"beat",1.78}, {"length",.83}, {"loop",false}},
                   {{"id","c"}, {"pattern","left"}, {"beat",3}, {"length",.23}, {"loop",false}}}}
    };
    return document(Json::array({
        node("seq", "sequencer", Json::object(), "root",
             {{"length", 2}, {"notes", {note(0, .74, 60), note(.12, .15, 67), note(1, .05, 54)}}, {"loop", true}}),
        node("inst", "instrument", Json::object(), "root", {{"voices", 3}}),
        node("note", "note", Json::object(), "inst"),
        node("hit", "sample", Json::object(), "inst", {{"asset", mono}, {"mode","oneShot"}}),
        node("loop", "sample", Json::object(), "inst", {{"asset",stereo}, {"startFrame",17}, {"endFrame",7600},
            {"loopStart",333}, {"loopEnd",5281}, {"tuneCents",31}, {"gain",.55}, {"mode","loop"}}),
        node("send", "group.output", Json::object(), "inst", {{"port","audio"}}),
        wire("seq","out","inst","midi"), wire("note","gate","hit","gate"),
        wire("note","gate","loop","gate"), wire("note","pitch","loop","pitch"),
        wire("loop","out","send","in"), wire("hit","out","send","in"), wire("inst","audio","master","audio"),
        node("wave", "sequencer.wave", Json::object(), "root", lane), wire("wave","out","master","audio"),
        node("gated", "sample", {{"gate",{1}}}, "root", {{"asset",mono}, {"mode","gated"}}),
        wire("gated","out","master","audio")
    }));
}
Document bank() {
    const Json data = Json::parse(R"({
      "idle": [0.13, -0.17],
      "patterns": [
        {"id":"ramp", "length":1, "points":[
          {"beat":0,"values":[0.1,0.2]}, {"beat":0.37,"values":[0.3,0.6]}, {"beat":1,"values":[0.2,0.5]}]},
        {"id":"steps", "length":0.73, "interpolation":"hold", "points":[
          {"beat":0,"values":[0.8,0.7]}, {"beat":0.29,"values":[0.4,0.3]}, {"beat":0.73,"values":[0.9,0.1]}]}],
      "clips": [
        {"id":"a","pattern":"ramp","beat":0.17,"length":2.09,"offset":0.33,"loop":true},
        {"id":"b","pattern":"steps","beat":2.5,"length":1.5,"offset":0.12,"loop":false}]
    })");
    return document(
        Json::array({node("lane", "automation", Json::object(), "root", data),
                     node("out", "audio.output"),
                     wire("lane", "out", "out", "in"),
                     {{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {137}}}}));
}
Document voices() {
    const Json a = {
        {"patterns",
         {{{"id", "notes"},
           {"length", .7},
           {"notes", {note(0, .31, 60), note(.01, .12, 60), note(.17, .23, 67), note(.4, .3, 69)}}}}},
        {"clips",
         {{{"id", "loop"},
           {"pattern", "notes"},
           {"beat", .013},
           {"length", 3.73},
           {"offset", .07},
           {"loop", true}}}}};
    const Json b = {{"length", .73}, {"notes", {note(0, .41, 64), note(.29, .1, 60)}}, {"loop", true}};
    return document(
        Json::array({node("a", "sequencer", Json::object(), "root", a),
                     node("b", "sequencer", Json::object(), "root", b),
                     node("instrument", "instrument", Json::object(), "root", {{"voices", 2}}),
                     node("note", "note", Json::object(), "instrument"),
                     node("noise", "noise", {{"amplitude", {.04}}}, "instrument"),
                     node("osc", "oscillator", {{"amplitude", {.02}}}, "instrument"),
                     node("env", "adsr", {{"attack", {.001}}, {"release", {.2}}}, "instrument"),
                     node("amp", "gain", Json::object(), "instrument"),
                     node("port", "group.input", Json::object(), "instrument", {{"port", "level"}}),
                     node("level", "gain", Json::object(), "instrument"),
                     node("out", "group.output", Json::object(), "instrument", {{"port", "audio"}}),
                     node("lfo", "lfo", {{"frequency", {3.1}}, {"depth", {.3}}, {"offset", {.6}}}),
                     wire("a", "out", "instrument", "midi"),
                     wire("b", "out", "instrument", "midi"),
                     wire("note", "pitch", "osc", "frequency"),
                     wire("note", "gate", "env", "gate"),
                     wire("note", "velocity", "noise", "amplitude"),
                     wire("noise", "out", "amp", "in"),
                     wire("osc", "out", "amp", "in"),
                     wire("env", "out", "amp", "gain"),
                     wire("amp", "out", "level", "in"),
                     wire("port", "out", "level", "gain"),
                     wire("level", "out", "out", "in"),
                     wire("lfo", "out", "instrument", "level"),
                     wire("instrument", "audio", "master", "audio"),
                     {{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {137}}}}));
}
Document packed() {
    auto d = voices();
    Json notes = Json::array(), points = Json::array();
    // Two instruments receive the same notes, with more than 64 simultaneous
    // identities, same-frame releases and extensive voice stealing.
    for (int i = 0; i < 68; ++i)
        notes.push_back(note(i / 128., .625, 48 + i % 12));
    for (int i = 0; i <= 64; ++i)
        points.push_back({{"beat", i / 64.}, {"values", {.01 * (1 + i % 7)}}});
    auto irregular = points;
    irregular[32]["beat"] = .51;
    d.apply(Json::array({
        node("dense", "sequencer", Json::object(), "root", {{"length", 1}, {"notes", notes}}),
        node("second", "instrument", Json::object(), "root", {{"voices", 3}}),
        node("keys", "note", Json::object(), "second"),
        node("saw", "oscillator", Json::object(), "second", {{"wave", "saw"}}),
        node("send", "group.output", Json::object(), "second", {{"port", "audio"}}),
        node("grid", "automation", Json::object(), "root",
             {{"length", 1}, {"loop", true}, {"points", points}}),
        node("irregular", "automation", Json::object(), "root",
             {{"length", 1}, {"loop", true}, {"interpolation", "hold"}, {"points", irregular}}),
        wire("dense", "out", "instrument", "midi"), wire("dense", "out", "second", "midi"),
        wire("keys", "pitch", "saw", "frequency"), wire("keys", "velocity", "saw", "amplitude"),
        wire("saw", "out", "send", "in"), wire("second", "audio", "master", "audio"),
        wire("grid", "out", "master", "audio"), wire("irregular", "out", "master", "audio")
    }), "test");
    return d;
}
Document effects() {
    auto ops = Json::array({node("osc", "oscillator", {{"frequency", {137}}, {"amplitude", {.2}}}),
                            node("trigger", "lfo", {{"frequency", {7.3}}}, "root", {{"wave", "square"}}),
                            node("sum", "gain", {{"gain", {.03}}}),
                            node("channel", "mixer.channel", {{"pan", {-.4}}}), node("aux", "mixer.sendto"),
                            wire("sum", "out", "channel", "in"), wire("aux", "out", "master", "audio")});
    const char* types[]{"envelope.follow", "slew",           "amplitude.toDb", "db.toAmplitude",
                        "dynamics.curve",  "limiter",        "compressor",     "saturator",
                        "wavefolder",      "dc.block",       "sample.hold",    "random.smooth",
                        "crossfade",       "filter.allpass", "reverb",         "resonator.string"};
    for (unsigned i = 0; i < std::size(types); ++i) {
        const std::string id = "fx" + std::to_string(i);
        auto parameters = Json::object();
        auto data = Json::object();
        if (i == 0)
            data["mode"] = "rms";
        ops.push_back(node(id.c_str(), types[i], parameters, "root", data));
        if (i == 11) { /* Autonomous random modulation. */
        } else
            ops.push_back(wire("osc", "out", id.c_str(), i == 12 ? "a" : i == 15 ? "excitation" : "in"));
        if (i == 10 || i == 15)
            ops.push_back(wire("trigger", "out", id.c_str(), i == 10 ? "trigger" : "gate"));
        ops.push_back(wire(id.c_str(), "out", "sum", "in"));
    }
    ops.push_back({{"op", "node.data"},
                   {"id", "channel"},
                   {"data", {{"target", "mixer-sum"}, {"sends", {{"aux", "pre"}}}}}});
    ops.push_back({{"op", "parameter.set"}, {"nodeId", "channel"}, {"portId", "send:aux"}, {"values", {.3}}});
    return document(ops);
}
Document midi() {
    auto d = voices();
    auto ops = Json::array({
        node("generator", "midi.note", {{"velocity", {93}}}, "root", {{"channel", 3}}),
        node("trigger", "lfo", {{"frequency", {3.7}}}, "root", {{"wave", "square"}}),
        node("pitches", "automation", Json::object(), "root", {{"length", 1.31}, {"loop", true},
            {"interpolation", "hold"}, {"points", {{{"beat", 0}, {"values", {47}}},
                {{"beat", .37}, {"values", {52}}}, {{"beat", .79}, {"values", {60}}}}}}),
        node("group", "group"),
        node("mi", "group.input", Json::object(), "group", {{"port", "notes"}, {"kind", "midi"}}),
        node("mo", "group.output", Json::object(), "group", {{"port", "notes"}, {"kind", "midi"}}),
        node("chord", "midi.chord", Json::object(), "group", {{"intervals", {-12, 0, 3, 7}}}),
        wire("trigger", "out", "generator", "gate"), wire("pitches", "out", "generator", "note"),
        wire("generator", "out", "group", "notes"), wire("a", "out", "group", "notes"),
        wire("mi", "out", "chord", "in"), wire("group", "notes", "instrument", "midi"),
        node("follower", "midi.note"), wire("follower", "out", "instrument", "midi"),
        node("velocity-scale", "gain", {{"gain", {127}}}),
        wire("velocity-scale", "out", "follower", "velocity"),
        node("rate", "lfo", {{"frequency", {.91}}, {"depth", {.09}}, {"offset", {.14}}}, "group")});
    for (const auto* direction : {"up", "down", "updown"}) {
        ops.push_back(node(direction, "midi.arpeggiator", {{"gate", {.71}}}, "group",
                           {{"direction", direction}, {"octaves", 2}}));
        ops.push_back(wire("chord", "out", direction, "in"));
        ops.push_back(wire("rate", "out", direction, "rate"));
        ops.push_back(wire(direction, "out", "mo", "in"));
    }
    for (const auto* mode : {"note", "velocity", "gate", "cc", "pitchbend", "pressure"}) {
        const std::string id = "convert-" + std::string(mode);
        ops.push_back(node(id.c_str(), "midi.to_float", Json::object(), "root", {{"mode", mode}}));
        ops.push_back(wire("group", "notes", id.c_str(), "in"));
        const auto target = std::string(mode) == "velocity" ? "velocity-scale" : "follower";
        const auto port = std::string(mode) == "velocity" ? "in" : std::string(mode) == "note" ? "note" : "gate";
        ops.push_back(wire(id.c_str(), "out", target, port));
    }
    // The converter is shared by every voice; exercise its buffers inside an instrument too.
    ops.push_back(node("instrument-midi", "group.input", Json::object(), "instrument", {{"port", "control"}, {"kind", "midi"}}));
    ops.push_back(node("instrument-gate", "midi.to_float", Json::object(), "instrument", {{"mode", "gate"}}));
    ops.push_back(wire("group", "notes", "instrument", "control"));
    ops.push_back(wire("instrument-midi", "out", "instrument-gate", "in"));
    ops.push_back(wire("instrument-gate", "out", "level", "gain"));
    d.apply(ops, "test");
    return d;
}
Document generators() {
    auto d = voices();
    d.apply(Json::array({
        node("phase", "oscillator.phase", {{"amplitude", {.05}}, {"feedback", {.17}}}, "instrument"),
        node("morph", "oscillator.morph", {{"amplitude", {.1}}}, "instrument"),
        node("burst", "exciter.burst", {{"duration", {.007}}}, "instrument"),
        node("modal", "resonator.modal", {{"structure", {.31}}, {"decay", {1.3}}}, "instrument", {{"modes", 12}}),
        wire("note", "pitch", "phase", "frequency"), wire("osc", "out", "phase", "phase"),
        wire("note", "pitch", "morph", "frequency"), wire("port", "out", "morph", "shape"),
        wire("phase", "out", "amp", "in"), wire("morph", "out", "amp", "in"),
        wire("note", "gate", "burst", "gate"), wire("burst", "out", "modal", "excitation"),
        wire("note", "pitch", "modal", "frequency"), wire("modal", "out", "level", "in")
    }), "test");
    return d;
}
Document wavetables() {
    auto d = voices();
    d.nodes.at("osc").type = "oscillator.wavetable";
    std::vector<HarmonicFrame> frames(8);
    for (size_t f = 0; f < 8; ++f)
        for (size_t h = 0; h < 32; ++h) frames[f][h] = int16_t((h % 2 ? -1 : 1) * int(32767 / (h + f + 1)));
    d.nodes.at("osc").data = {{"frames", frames}};
    d.nodes.at("osc").parameters["frequency"] = {440, -15000};
    d.nodes.at("env").type = "adsr.curved";
    d.nodes.at("env").parameters["attackCurve"] = {-.7};
    d.nodes.at("env").parameters["decayCurve"] = {.5};
    d.nodes.at("env").parameters["releaseCurve"] = {-.9};
    d.apply(Json::array({wire("port", "out", "osc", "position"),
        node("scan", "oscillator.wavetable", {{"frequency", {-3700}}, {"amplitude", {.07}}, {"position", {1}}}, "instrument", {{"frames", frames}}),
        wire("scan", "out", "amp", "in")}), "test");
    const auto p = compile(d);
    const auto exported = export_tiny(p, 44100);
    if (p.wavetables.size() != 1 || exported.wavetable_banks != 1 || exported.wavetable_description_bytes != 512 || exported.wavetable_table_bytes != 393408)
        throw std::runtime_error("Wavetable descriptions were not shared/packed correctly");
    return d;
}
Document percussion_strings() {
    auto d = voices();
    d.nodes.at("osc").type = "resonator.string.stiff";
    d.nodes.at("osc").parameters = {{"pluck", {.2}}, {"stiffness", {.7}}, {"pickup", {.27}}};
    d.nodes.at("env").type = "envelope.percussive";
    d.nodes.at("env").parameters = {{"attack", {.001}}, {"decay", {.4}}, {"attackCurve", {.4}}, {"decayCurve", {-.8}}};
    for (auto& [id, c] : d.edges) if (c.to == "env" && c.input == "gate") c.input = "trigger";
    d.nodes.at("noise").type = "noise.color"; d.nodes.at("noise").data = {{"color", "pink"}};
    d.apply(Json::array({wire("note", "gate", "osc", "gate"), wire("port", "out", "osc", "stiffness"),
        node("brown", "noise.color", {{"amplitude", {.01}}}, "instrument", {{"color", "brown"}}),
        node("blue", "noise.color", {{"amplitude", {.02}}}, "instrument", {{"color", "blue"}}),
        node("dust", "noise.dust", {{"density", {3000}}, {"amplitude", {.05}}}, "instrument"),
        wire("brown", "out", "amp", "in"), wire("blue", "out", "amp", "in"), wire("dust", "out", "osc", "excitation")}), "test");
    return d;
}
void check(bool ok, const char* message) {
    if (!ok)
        throw std::runtime_error(message);
}
void rejects(const PlanSpec& plan, uint32_t frames, const char* reason) {
    try {
        (void)export_tiny(plan, frames);
    } catch (const std::exception& e) {
        check(std::string(e.what()).find(reason) != std::string::npos, e.what());
        return;
    }
    throw std::runtime_error(std::string("Expected rejection: ") + reason);
}
} // namespace
int main(int argc, char** argv) {
    try {
        const auto simple =
            document(Json::array({node("osc", "oscillator"), wire("osc", "out", "master", "audio")}));
        auto p = compile(simple);
        const auto a = export_tiny(p, 1234), b = export_tiny(p, 1234);
        check(a.source == b.source && a.header == b.header, "Export is not deterministic");
        check(a.events == 0 && a.frames == 1234, "Unexpected no-sequence export");
        check(a.source.find("case Kernel::reverb:") == std::string::npos, "Unused reverb source exported");
        rejects(p, 0, "frame count");
        auto changed = p;
        changed.samples.push_back({.1f});
        rejects(changed, 100, "sample assets");
        changed = p;
        changed.root.ops[size_t(changed.bpm)].kernel = Kernel::sine;
        rejects(changed, 100, "fixed tempo");
        changed = p;
        changed.root.outputs = {0, 0, 0};
        rejects(changed, 100, "mono or stereo");
        auto live =
            document(Json::array({node("input", "audio.input"), wire("input", "out", "master", "audio")}));
        rejects(compile(live), 100, "live audio");
        auto v = voices();
        auto reused = compile(v);
        reused.sequences.resize(1);
        reused.routes.resize(1);
        auto& seq = reused.sequences.front();
        reused.routes.front().source = seq.source;
        seq.loop = false;
        seq.events = {{0, 1, 0x643c90}, {.01, 1, 0x3c80}, {.01, 2, 0x643c90}, {.02, 2, 0x3c80}};
        const auto distinct = export_tiny(reused, 48000);
        seq.events[2].note_key = seq.events[3].note_key = 1;
        check(distinct.events == 4 && distinct.source == export_tiny(reused, 48000).source,
              "Released note IDs were not recycled");
        const auto dense = packed();
        const auto packed_plan = compile(dense, 44100);
        const auto long_song = export_tiny(packed_plan, 44100 * 4);
        check(long_song.events >= 2048 &&
                  long_song.source.find("#define SONG_SPLIT_EVENTS 1u") != std::string::npos,
              "Missing per-instrument streams");
        check(long_song.source.find("#define SONG_GRIDS 1u") != std::string::npos,
              "Regular automation timestamps were not packed");
        check(long_song.source == export_tiny(packed_plan, 44100 * 4).source,
              "Packed export is not deterministic");
        changed = compile(v);
        changed.routes.front().source = 123;
        rejects(changed, 100, "live MIDI");
        changed = compile(v);
        auto& crowded = changed.sequences.front();
        crowded.events.clear();
        crowded.loop = false;
        for (uint32_t i = 0; i < 1025; ++i)
            crowded.events.push_back({0, i + 1, 0x643c90});
        rejects(changed, 100, "held-note capacity");
        changed = compile(v);
        auto source = changed.sequences.front();
        source.events.clear();
        source.loop = false;
        for (uint32_t i = 0; i < 16; ++i)
            source.events.push_back({0, i + 1, 0x643c90 | i});
        auto route = changed.routes.front();
        changed.sequences.clear();
        changed.routes.clear();
        for (uint32_t i = 0; i < 5; ++i) {
            source.source = route.source = i + 1;
            changed.sequences.push_back(source);
            changed.routes.push_back(route);
        }
        rejects(changed, 100, "controller capacity");
        changed = compile(v);
        changed.sequences.front().loop = true;
        rejects(changed, UINT32_MAX, "one million expanded");
        const auto m = midi();
        const auto mp = compile(m, 44100);
        const auto baked = export_tiny(mp, 44100);
        check(baked.events > 100 && baked.control_events > 100, "MIDI events/converter values were not baked");
        check(baked.source == export_tiny(mp, 44100).source, "MIDI baking is not deterministic");
        changed = mp;
        const auto processor_route = std::find_if(changed.routes.begin(), changed.routes.end(),
            [](const auto& route) { return route.processor >= 0; });
        processor_route->source = 123;
        rejects(changed, 100, "live MIDI");
        changed = mp;
        auto& overflow = changed.sequences.front();
        overflow.events.clear(); overflow.loop = false;
        for (uint32_t i = 0; i < 257; ++i) overflow.events.push_back({0, i + 1, 0x643c90});
        rejects(changed, 100, "held-note/controller capacity");
        Assets descriptors;
        Json metadata = Json::array();
        for (auto channels : {1u, 2u}) {
            const auto info = fixture_sound(channels).info;
            descriptors[info.id].info = info;
            metadata.push_back({{"id", info.id}, {"channels", info.channels}, {"sampleRate", info.rate},
                                {"frames", info.frames}, {"name", "Drum hit.wav"}});
        }
        const auto sampled = sample_song();
        auto external = compile(sampled, 44100, true, descriptors);
        const auto exported = export_tiny(external, 44100 * 4);
        check(exported.samples.size() == 2 && exported.header.find("getSamplePtr") != std::string::npos,
              "Missing or duplicate sample dependencies");
        check(a.header.find("getSamplePtr") == std::string::npos, "Synth export needs a sample callback");
        auto only_wave = document(Json::array({
            node("wave", "sequencer.wave", Json::object(), "root", sampled.nodes.at("wave").data),
            wire("wave", "out", "master", "audio")
        }));
        const auto wave_plan = compile(only_wave, 44100, true, descriptors);
        check(export_tiny(wave_plan, 100).samples.empty(), "Wave after horizon requires a callback");
        const auto early = export_tiny(wave_plan, 22050);
        check(early.samples.size() == 1 && early.samples[0].channels == 2, "Unplayed Wave source exported");
        auto no_clips = wave_plan;
        no_clips.waves.at(0).clips.clear();
        check(export_tiny(no_clips, 44100 * 4).samples.empty(), "Live-only Wave source exported");
        MidiProcessor generator;
        generator.kind = MidiProcessorKind::note;
        generator.source = stable_key("test-generator");
        generator.channel = 0;
        generator.inputs.fill(external.bpm);
        external.midi_processors.push_back(generator);
        check(export_tiny(external, 100).samples.size() == 2, "Independent MIDI baking lost sample descriptors");
        external.midi_processors.back().inputs[0] = int32_t(external.root.outputs[0]);
        rejects(external, 100, "driven by sample audio");
        if (argc == 2) {
            std::filesystem::create_directories(argv[1]);
            std::ofstream(std::filesystem::path(argv[1]) / "samples-meta.json") << metadata.dump(2);
            std::ofstream(std::filesystem::path(argv[1]) / "samples.json") << sampled.json().dump(2);
        }
        for (const auto& [name, d] :
             std::map<std::string, Document>{{"bank", bank()}, {"voices", v}, {"packed", dense},
                                             {"effects", effects()}, {"midi", m}, {"generators", generators()},
                                             {"wavetables", wavetables()},
                                             {"percussion-strings", percussion_strings()}}) {
            (void)export_tiny(compile(d, 44100), 44100 * 4);
            if (argc == 2) {
                std::filesystem::create_directories(argv[1]);
                std::ofstream out(std::filesystem::path(argv[1]) / (name + ".json"));
                out << d.json().dump(2);
                check(bool(out), "Cannot write test fixture");
            }
        }
        std::cout << "Tiny export validation and deterministic generation passed\n";
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
