#include "sqrctl/c_api.h"
#include "sqrctl/engine.hpp"
#include "sqrctl/monitor.hpp"
#include <chrono>
#include <cmath>
#include <complex>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <limits>
#include <new>
#include <numeric>
using namespace sqrctl;
namespace {
thread_local bool guard_audio = false;
uint64_t audio_allocations = 0;
} // namespace
void* operator new(std::size_t n) {
    if (guard_audio)
        ++audio_allocations;
    if (void* p = std::malloc(n ? n : 1))
        return p;
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept {
    if (guard_audio && p)
        ++audio_allocations;
    std::free(p);
}
void* operator new[](std::size_t n) {
    return ::operator new(n);
}
void operator delete[](void* p) noexcept {
    ::operator delete(p);
}
void operator delete(void* p, std::size_t) noexcept {
    ::operator delete(p);
}
void operator delete[](void* p, std::size_t) noexcept {
    ::operator delete(p);
}
#define CHECK(x)                                                                                             \
    do {                                                                                                     \
        if (!(x))                                                                                            \
            throw std::runtime_error(std::string(__FILE__) + ":" + std::to_string(__LINE__) + " " #x);       \
    } while (false)
namespace {
int passed = 0;
unsigned requests = 0;
Json node(std::string id, std::string type, Json params = Json::object(), std::string parent = "root",
          Json data = Json::object()) {
    return {{"op", "node.create"},  {"id", id},    {"type", type}, {"parent", parent},
            {"parameters", params}, {"data", data}};
}
Json wire(std::string id, std::string from, std::string output, std::string to, std::string input) {
    return {{"op", "connect"}, {"id", id}, {"from", from}, {"output", output}, {"to", to}, {"input", input}};
}
Json request(std::string m, Json p = Json::object()) {
    return {{"v", 1},
            {"kind", "request"},
            {"requestId", "t-" + std::to_string(++requests)},
            {"method", m},
            {"params", p}};
}
Json call(Engine& e, std::string m, Json p = Json::object(), std::string session = "test", bool ok = true) {
    auto r = request(m, p);
    e.submit(session, r);
    Json response;
    while (e.poll(session, response))
        if (response.value("kind", std::string()) == "response" &&
            response.at("requestId") == r.at("requestId")) {
            if (ok && !response.at("ok"))
                throw std::runtime_error(response.dump());
            if (!ok)
                CHECK(!response.at("ok"));
            return response;
        }
    throw std::runtime_error("Missing response");
}
void edit(Engine& e, Json ops) {
    call(e, "transaction", {{"operations", ops}});
}
Document document(Json ops) {
    Document d;
    d.apply(ops, "test");
    d.validate();
    return d;
}
std::vector<std::vector<float>> render(Renderer& r, uint32_t frames, uint32_t channels = 2) {
    std::vector<std::vector<float>> result(channels, std::vector<float>(frames));
    std::vector<float*> pointers;
    for (auto& c : result)
        pointers.push_back(c.data());
    guard_audio = true;
    r.process(nullptr, 0, pointers.data(), channels, frames);
    guard_audio = false;
    CHECK(audio_allocations == 0);
    return result;
}
std::unique_ptr<Renderer> renderer(const Document& d, bool optimize = true) {
    auto r = std::make_unique<Renderer>();
    r->submit(std::make_unique<PreparedPlan>(compile(d, 48000, optimize)));
    return r;
}
Json basic() {
    return Json::array({node("osc", "oscillator", {{"amplitude", {0.05}}}), node("out", "audio.output"),
                        wire("a", "osc", "out", "out", "in")});
}
Json instrument() {
    return Json::array(
        {node("keyboard", "midi.input"), node("synth", "instrument", Json::object(), "root", {{"voices", 4}}),
         node("note", "note", Json::object(), "synth"),
         node("osc", "oscillator", {{"amplitude", {0.1}}}, "synth"),
         node("env", "envelope", {{"attack", {0.0}}, {"release", {0.001}}}, "synth"),
         node("gain", "gain", Json::object(), "synth"),
         node("send", "group.output", Json::object(), "synth", {{"port", "audio"}}),
         node("out", "audio.output"), wire("a", "keyboard", "out", "synth", "midi"),
         wire("b", "note", "pitch", "osc", "frequency"), wire("c", "note", "gate", "env", "gate"),
         wire("d", "osc", "out", "gain", "in"), wire("e", "env", "out", "gain", "gain"),
         wire("f", "gain", "out", "send", "in"), wire("g", "synth", "audio", "out", "in")});
}
uint64_t source(const Document& d, std::string id) {
    return stable_key(id + ":" + std::to_string(d.nodes.at(id).incarnation));
}
void pump(Engine& master, Engine& slave) {
    for (int round = 0; round < 20; ++round) {
        bool progress = false;
        Json message;
        while (slave.poll_upstream(message)) {
            master.submit("peer", message);
            progress = true;
        }
        while (master.poll("peer", message)) {
            slave.receive_upstream(message);
            progress = true;
        }
        if (!progress)
            return;
    }
    throw std::runtime_error("Replication did not quiesce");
}
void test(const char* name, const std::function<void()>& run) {
    try {
        run();
        ++passed;
        std::cout << "PASS " << name << '\n';
    } catch (const std::exception& e) {
        guard_audio = false;
        std::cerr << "FAIL " << name << ": " << e.what() << '\n';
        throw;
    }
}
} // namespace
// These cases reuse the numerical and transport helpers in dsp_cases.hpp.
// clang-format off
#include "dsp_cases.hpp"
#include "automation_cases.hpp"
#include "sequencing_cases.hpp"
#include "speech_cases.hpp"
#include "monitor_cases.hpp"
#include "sharing_cases.hpp"
#include "metadata_cases.hpp"
#include "preset_cases.hpp"
#include "capacity_cases.hpp"
#include "effects_cases.hpp"
#include "generator_cases.hpp"
#include "wavetable_cases.hpp"
#include "percussion_string_cases.hpp"
#include "follower_cases.hpp"
#include "virtual_keyboard_cases.hpp"
#include "mixer_cases.hpp"
#include "midi_processor_cases.hpp"
#include "osc_output_cases.hpp"
#include "sample_cases.hpp"
// clang-format on
int main() {
    try {
        sample_tests();
        midi_processor_tests();
        osc_output_tests();
        sequencing_tests();
        speech_tests();
        mixer_tests();
        follower_tests();
        virtual_keyboard_tests();
        dsp_tests();
        effects_tests();
        generator_tests();
        wavetable_tests();
        percussion_string_tests();
        automation_tests();
        sharing_tests();
        metadata_tests();
        preset_tests();
        capacity_tests();
        test("implicit adds and cyclic channel expansion", [] {
            auto d = document(
                Json::array({node("a", "constant", {{"value", {1, 2}}}),
                             node("b", "constant", {{"value", {10, 20, 30}}}), node("out", "audio.output"),
                             wire("a", "a", "out", "out", "in"), wire("b", "b", "out", "out", "in")}));
            auto before = d.json();
            auto spec = compile(d);
            CHECK(spec.implicit_adds == 6); // Three input adds, then three channels merged with Mixer Sum.
            CHECK(d.json() == before);
            auto r = renderer(d);
            auto out = render(*r, 9, 3);
            CHECK(out[0][0] == 11 && out[1][0] == 22 && out[2][8] == 31);
        });
        test("nested group ports", [] {
            auto d = document(
                Json::array({node("v", "constant", {{"value", {3}}}), node("g", "group"),
                             node("in", "group.input", Json::object(), "g", {{"port", "x"}}),
                             node("gain", "gain", {{"gain", {2}}}, "g"),
                             node("send", "group.output", Json::object(), "g", {{"port", "y"}}),
                             node("out", "audio.output"), wire("a", "v", "out", "g", "x"),
                             wire("b", "in", "out", "gain", "in"), wire("c", "gain", "out", "send", "in"),
                             wire("d", "g", "y", "out", "in")}));
            auto r = renderer(d);
            CHECK(render(*r, 1)[0][0] == 6);
        });
        test("atomic edits and cycle rejection", [] {
            Engine e;
            edit(e, basic());
            auto old = e.document().json();
            call(
                e, "transaction",
                {{"operations", Json::array({node("bad", "gain"), wire("self", "bad", "out", "bad", "in")})}},
                "test", false);
            CHECK(old == e.document().json());
            call(e, "transaction",
                 {{"operations", Json::array({{{"op", "node.delete"}, {"id", "osc"}},
                                              wire("bad", "missing", "out", "out", "in")})}},
                 "test", false);
            CHECK(old == e.document().json());
        });
        test("document load roundtrip and failed load atomicity", [] {
            Engine e;
            edit(e, basic());
            auto old = e.document().json();
            auto broken = old;
            broken["nodes"][0]["parent"] = "missing";
            call(e, "document.load", {{"document", broken}}, "test", false);
            CHECK(e.document().json() == old);
            auto d = Document::from_json(old);
            CHECK(d.json() == old);
        });
        test("loaded connection IDs survive repeated rewiring", [] {
            auto saved = document(Json::array({node("source", "constant"), node("target", "add"),
                                               wire("c-8", "source", "out", "target", "a")})).json();
            saved["nextId"] = "40";
            Engine e;
            call(e, "document.load", {{"document", saved}});
            for (int i = 0; i < 64; ++i) {
                auto op = wire("unused", "source", "out", "target", "b");
                op.erase("id");
                auto result = call(e, "transaction", {{"operations", Json::array({op})}});
                const auto id = result.at("result").at("operations")[0].at("id");
                CHECK(id != "c-8");
                edit(e, Json::array({{{"op", "disconnect"}, {"id", id}}}));
                CHECK(e.document().edges.size() == 2);
            }
            CHECK(e.document().next_id >= 104);
        });
        test("automatic IDs skip explicitly occupied IDs", [] {
            auto d = document(Json::array({node("source", "constant"), node("target", "add")}));
            const auto occupied = "c-" + std::to_string(d.next_id + 1);
            d.apply(Json::array({wire(occupied, "source", "out", "target", "a")}), "test");
            auto op = wire("unused", "source", "out", "target", "b");
            op.erase("id");
            d.apply(Json::array({op}), "test");
            CHECK(d.edges.size() == 3);
            const auto node_id = "n-" + std::to_string(d.next_id + 1);
            d.apply(Json::array({node(node_id, "constant")}), "test");
            auto create = node("unused", "constant");
            create.erase("id");
            d.apply(Json::array({create}), "test");
            CHECK(d.nodes.size() == 7);
            d.validate();
        });
        test("feedback delay independent of callback size", [] {
            auto d = document(
                Json::array({node("one", "constant", {{"value", {1}}}), node("sum", "add"),
                             node("fb", "feedback"), node("out", "audio.output"),
                             wire("a", "one", "out", "sum", "a"), wire("b", "fb", "out", "sum", "b"),
                             wire("c", "sum", "out", "fb", "in"), wire("d", "sum", "out", "out", "in")}));
            auto a = renderer(d), b = renderer(d);
            auto whole = render(*a, 96, 1)[0];
            std::vector<float> chunks;
            for (auto n : {7, 13, 1, 32, 43}) {
                auto part = render(*b, n, 1)[0];
                chunks.insert(chunks.end(), part.begin(), part.end());
            }
            CHECK(whole == chunks);
            CHECK(whole[0] == 1 && whole[31] == 1 && whole[32] == 2 && whole[64] == 3);
        });
        test("state continuity across plan replacement", [] {
            auto d = document(basic());
            auto a = renderer(d), b = renderer(d);
            CHECK(render(*a, 127) == render(*b, 127));
            d.revision = 1;
            d.nodes.at("osc").name = "renamed";
            a->submit(std::make_unique<PreparedPlan>(compile(d)));
            CHECK(render(*a, 256) == render(*b, 256));
        });
        test("fast parameters and pending plan ordering", [] {
            Engine e;
            edit(e, basic());
            render(*e.renderer(), 32);
            edit(e, Json::array({{{"op", "node.rename"}, {"id", "osc"}, {"name", "changed"}}}));
            edit(e, Json::array({{{"op", "parameter.set"},
                                  {"nodeId", "osc"},
                                  {"portId", "amplitude"},
                                  {"values", {0.0}}}}));
            render(*e.renderer(), 512);
            e.service();
            auto tail = render(*e.renderer(), 2048);
            CHECK(std::abs(tail[0].back()) < 1e-7);
            CHECK(e.renderer()->active_revision() == e.document().revision);
        });
        test("parameter reset restores defaults and removes group inputs atomically", [] {
            Engine e;
            edit(e, Json::array({node("c", "constant", {{"value", {0.75}}}), node("out", "audio.output"),
                                 wire("w", "c", "out", "out", "in")}));
            CHECK(render(*e.renderer(), 32, 1)[0].back() == 0.75f);
            edit(e, Json::array({{{"op", "parameter.delete"}, {"nodeId", "c"}, {"portId", "value"}}}));
            CHECK(!e.document().nodes.at("c").parameters.contains("value"));
            CHECK(std::abs(render(*e.renderer(), 4096, 1)[0].back()) < 1e-7);
            auto before = e.document().json();
            call(e, "transaction", {{"operations", Json::array({{{"op", "parameter.delete"}, {"nodeId", "c"}, {"portId", "missing"}}})}}, "test", false);
            CHECK(e.document().json() == before);
            edit(e, Json::array({node("g", "group", {{"level", {0.5}}}),
                                 node("i", "group.input", Json::object(), "g", {{"port", "level"}})}));
            edit(e, Json::array({{{"op", "parameter.delete"}, {"nodeId", "g"}, {"portId", "level"}},
                                 {{"op", "node.delete"}, {"id", "i"}}}));
            CHECK(e.document().nodes.at("g").parameters.empty());
            CHECK(e.document().inputs(e.document().nodes.at("g")).empty());
        });
        test("same-frame MIDI note on/off ordering", [] {
            auto d = document(instrument());
            auto r = renderer(d);
            Event on;
            on.source = source(d, "keyboard");
            on.data = 0x90 | (69 << 8) | (100 << 16);
            Event off = on;
            off.data = 0x80 | (69 << 8);
            CHECK(r->enqueue(on));
            CHECK(r->enqueue(off));
            auto output = render(*r, 128, 1);
            for (float x : output[0])
                CHECK(x == 0);
        });
        test("sample-offset notes and release", [] {
            auto d = document(instrument());
            auto r = renderer(d);
            Event on;
            on.source = source(d, "keyboard");
            on.frame = 10;
            on.data = 0x90 | (69 << 8) | (100 << 16);
            Event off = on;
            off.frame = 100;
            off.data = 0x80 | (69 << 8);
            r->enqueue(on);
            r->enqueue(off);
            auto out = render(*r, 2048, 1)[0];
            for (int i = 0; i <= 10; ++i)
                CHECK(out[i] == 0);
            CHECK(std::abs(out[20]) > 0.01);
            CHECK(std::abs(out.back()) < 1e-8);
        });
        test("polyphonic voices and held-note plan migration", [] {
            auto d = document(instrument());
            auto a = renderer(d), b = renderer(d);
            Event on;
            on.source = source(d, "keyboard");
            on.data = 0x90 | (69 << 8) | (100 << 16);
            a->enqueue(on);
            b->enqueue(on);
            on.data = 0x90 | (72 << 8) | (100 << 16);
            a->enqueue(on);
            b->enqueue(on);
            CHECK(render(*a, 100) == render(*b, 100));
            d.revision = 1;
            d.nodes.at("osc").name = "keep phases";
            a->submit(std::make_unique<PreparedPlan>(compile(d)));
            CHECK(render(*a, 100) == render(*b, 100));
        });
        test("MIDI fan-in, transpose and hardware output", [] {
            auto d = document(
                Json::array({node("a", "midi.input"), node("b", "midi.input"),
                             node("t", "midi.transpose", Json::object(), "root", {{"semitones", 12}}),
                             node("out", "midi.output"), wire("a", "a", "out", "t", "in"),
                             wire("b", "b", "out", "t", "in"), wire("c", "t", "out", "out", "in")}));
            auto r = renderer(d);
            Event e;
            e.source = source(d, "b");
            e.data = 0x92 | (48 << 8) | (90 << 16);
            r->enqueue(e);
            render(*r, 1);
            CHECK(r->poll_midi(e));
            CHECK(e.data == (0x92u | (60u << 8) | (90u << 16)));
            CHECK(!r->poll_midi(e));
        });
        test("binary plan roundtrip and malformed rejection", [] {
            auto p = compile(document(instrument()));
            auto bytes = encode_plan(p);
            auto decoded = decode_plan(bytes);
            CHECK(encode_plan(decoded) == bytes);
            auto prepared = std::make_unique<PreparedPlan>(decoded);
            bytes.pop_back();
            bool rejected = false;
            try {
                decode_plan(bytes);
            } catch (...) {
                rejected = true;
            }
            CHECK(rejected);
            p.root.ops[0].in[0] = 200000;
            rejected = false;
            try {
                PreparedPlan bad(p);
            } catch (...) {
                rejected = true;
            }
            CHECK(rejected);
        });
        test("optimized and reference output agree", [] {
            auto d = document(Json::array(
                {node("a", "constant", {{"value", {2}}}, "root", {{"immutable", true}}),
                 node("b", "constant", {{"value", {3}}}, "root", {{"immutable", true}}), node("add", "add"),
                 node("out", "audio.output"), wire("a", "a", "out", "add", "a"),
                 wire("b", "b", "out", "add", "b"), wire("c", "add", "out", "out", "in")}));
            auto a = renderer(d, true), b = renderer(d, false);
            CHECK(render(*a, 128) == render(*b, 128));
        });
        test("filtered subscriptions and subtree moves", [] {
            Engine e({48000, false, false});
            edit(e, Json::array({node("g", "group"), node("h", "group"),
                                 node("v", "constant", Json::object(), "g")}));
            auto req =
                request("subscribe", {{"target", {{"kind", "group"}, {"id", "g"}}}, {"recursive", true}});
            e.submit("watch", req);
            Json message, snapshot;
            while (e.poll("watch", message))
                if (message.value("event", std::string()) == "state.snapshot")
                    snapshot = message.at("document");
            CHECK(snapshot["nodes"].contains("v"));
            edit(e, Json::array({{{"op", "node.rename"}, {"id", "h"}, {"name", "unrelated"}}}));
            CHECK(!e.poll("watch", message));
            edit(e, Json::array({{{"op", "node.move"}, {"id", "v"}, {"parent", "h"}}}));
            CHECK(e.poll("watch", message));
            CHECK(message.at("sequence") == "1");
            snapshot = snapshot.patch(message.at("patch"));
            CHECK(!snapshot["nodes"].contains("v"));
            edit(e, Json::array({{{"op", "node.delete"}, {"id", "g"}}}));
            CHECK(e.poll("watch", message));
            CHECK(message.at("event") == "state.removed");
        });
        test("retry deduplication and request ID collision", [] {
            Engine e({48000, false, false});
            auto r = request("transaction", {{"operations", Json::array({node("x", "constant")})}});
            e.submit("a", r);
            auto revision = e.document().revision;
            e.submit("a", r);
            CHECK(e.document().revision == revision);
            r["params"]["operations"][0]["id"] = "y";
            e.submit("a", r);
            CHECK(!e.document().nodes.contains("y"));
            Json m;
            bool rejected = false;
            while (e.poll("a", m))
                if (m.value("ok", true) == false)
                    rejected = m.at("error").at("code") == "request_id_reused";
            CHECK(rejected);
        });
        test("subscriber overflow signals resynchronization", [] {
            Engine e({48000, false, false, true, 4});
            e.submit("slow", request("subscribe", {{"target", {{"kind", "document"}, {"id", "root"}}}}));
            for (int i = 0; i < 8; ++i)
                edit(e, Json::array({node("v" + std::to_string(i), "constant")}));
            Json m;
            bool reset = false;
            while (e.poll("slow", m))
                if (m.value("event", std::string()) == "resync_required")
                    reset = true;
            CHECK(reset);
        });
        test("master slave collaboration and device ownership", [] {
            Engine master({48000, false, false}), slave({48000, false, true});
            edit(master, basic());
            slave.connect_upstream();
            pump(master, slave);
            CHECK(slave.synchronized());
            CHECK(master.document().json() == slave.document().json());
            slave.submit(
                "alice",
                request("transaction",
                        {{"operations",
                          Json::array({{{"op", "node.rename"}, {"id", "osc"}, {"name", "remote"}}})}}));
            CHECK(slave.document().nodes.at("osc").name != "remote");
            pump(master, slave);
            CHECK(master.document().json() == slave.document().json());
            slave.submit("alice",
                         request("device.register", {{"deviceKey", "touch-keys"}, {"direction", "input"}}));
            pump(master, slave);
            std::string id;
            for (const auto& [nid, n] : master.document().nodes)
                if (n.type == "midi.input")
                    id = nid;
            CHECK(!id.empty());
            slave.submit("bob", request("midi.send", {{"nodeId", id},
                                                      {"sequence", "1"},
                                                      {"events", Json::array({{{"data", 0x643c90}}})}}));
            pump(master, slave);
            Json m;
            bool rejected = false;
            while (slave.poll("bob", m))
                if (m.value("kind", std::string()) == "response")
                    rejected = !m.at("ok");
            CHECK(rejected);
            slave.disconnect("alice");
            pump(master, slave);
            CHECK(!master.document().nodes.at(id).data.at("available"));
            CHECK(master.document().json() == slave.document().json());
        });
        test("MIDI endpoint release and disconnect permit a new owner", [] {
            Engine e;
            edit(e, instrument());
            const auto incarnation = e.document().nodes.at("keyboard").incarnation;
            const auto edges = e.document().json().at("connections");
            Json binding = {{"nodeId", "keyboard"}, {"deviceKey", "keys"}, {"direction", "input"}};
            call(e, "device.register", binding, "first");
            CHECK(call(e, "device.register", binding, "second", false).at("error").at("code") == "ownership");
            CHECK(call(e, "device.unregister", {{"nodeId", "keyboard"}}, "second", false)
                      .at("error")
                      .at("code") == "ownership");
            call(e, "device.unregister", {{"nodeId", "keyboard"}}, "first");
            CHECK(!e.document().nodes.at("keyboard").data.contains("owner"));
            CHECK(!e.document().nodes.at("keyboard").data.at("available"));
            call(e, "device.unregister", {{"nodeId", "keyboard"}}, "first");
            call(e, "device.register", binding, "second");
            e.disconnect("first"); // A late close must not release a new owner.
            CHECK(e.document().nodes.at("keyboard").data.at("owner") == "second");
            e.disconnect("second");
            CHECK(!e.document().nodes.at("keyboard").data.contains("owner"));
            call(e, "device.register", binding, "reloaded");
            CHECK(e.document().nodes.at("keyboard").incarnation == incarnation);
            CHECK(e.document().json().at("connections") == edges);
            const auto input = call(e, "device.register", {{"deviceKey", "duplex"}, {"direction", "input"}})
                                   .at("result")
                                   .at("nodeId");
            const auto output = call(e, "device.register", {{"deviceKey", "duplex"}, {"direction", "output"}})
                                    .at("result")
                                    .at("nodeId");
            CHECK(input != output);
            call(e, "device.unregister", {{"nodeId", output}});
            CHECK(!e.document().nodes.at(output.get<std::string>()).data.contains("owner"));
        });
        test("MIDI takeover stops old notes and preserves new owner events", [] {
            Engine e;
            auto operations = instrument();
            operations.push_back(
                {{"op", "parameter.set"}, {"nodeId", "env"}, {"portId", "release"}, {"values", {0}}});
            edit(e, operations);
            Json binding = {{"nodeId", "keyboard"}, {"deviceKey", "keys"}, {"direction", "input"}};
            auto first = call(e, "device.register", binding, "first").at("result");
            call(e, "midi.send",
                 {{"nodeId", "keyboard"},
                  {"sequence", "1"},
                  {"events", Json::array({{{"data", 0x643c90}}, {{"data", 0x644890}, {"frame", "512"}}})}},
                 "first");
            auto audio = render(*e.renderer(), 128, 1);
            CHECK(std::abs(audio[0][20]) > 0.001);
            e.service();
            binding["takeOver"] = true;
            CHECK(call(e, "device.register", binding, "second").at("result").at("source") ==
                  first.at("source"));
            CHECK(call(e, "midi.send",
                       {{"nodeId", "keyboard"},
                        {"sequence", "2"},
                        {"events", Json::array({{{"data", 0x643c90}}})}},
                       "first", false)
                      .at("error")
                      .at("code") == "ownership");
            // Queue the replacement owner's notes before the audio thread observes
            // the release. Only MIDI submitted before that release may be cancelled.
            call(e, "midi.send",
                 {{"nodeId", "keyboard"},
                  {"sequence", "1"},
                  {"events", Json::array({{{"data", 0x644090}, {"frame", "256"}},
                                          {{"data", 0x004080}, {"frame", "384"}}})}},
                 "second");
            e.disconnect("first");
            audio = render(*e.renderer(), 768, 1);
            for (int i = 0; i < 128; ++i)
                CHECK(audio[0][i] == 0);
            CHECK(std::abs(audio[0][150]) > 0.001);
            for (int i = 450; i < 768; ++i)
                CHECK(audio[0][i] == 0);
            CHECK(e.document().nodes.at("keyboard").data.at("owner") == "second");
        });
        test("MIDI takeover queue failure leaves ownership unchanged", [] {
            Engine e;
            edit(e, instrument());
            Json binding = {{"nodeId", "keyboard"}, {"deviceKey", "keys"}, {"direction", "input"}};
            call(e, "device.register", binding, "first");
            Event note;
            while (e.renderer()->event_capacity())
                CHECK(e.renderer()->enqueue(note));
            const auto before = e.document().json();
            binding["takeOver"] = true;
            CHECK(call(e, "device.register", binding, "second", false).at("error").at("code") == "capacity");
            CHECK(call(e, "device.unregister", {{"nodeId", "keyboard"}}, "first", false)
                      .at("error")
                      .at("code") == "capacity");
            CHECK(e.document().json() == before);
        });
        test("replication gap resnapshots", [] {
            Engine master({48000, false, false}), slave({48000, false, true});
            slave.connect_upstream();
            pump(master, slave);
            edit(master, Json::array({node("a", "constant")}));
            edit(master, Json::array({node("b", "constant")}));
            Json first, second;
            CHECK(master.poll("peer", first));
            CHECK(master.poll("peer", second));
            slave.receive_upstream(second);
            CHECK(!slave.synchronized());
            pump(master, slave);
            CHECK(slave.synchronized());
            CHECK(master.document().json() == slave.document().json());
        });
        test("replication does not depend on local rendering", [] {
            Engine master({48000, false, false}), slave({48000, false, true});
            slave.connect_upstream();
            pump(master, slave);
            edit(master, instrument());
            pump(master, slave);
            CHECK(slave.renderer() == nullptr);
            CHECK(master.document().json() == slave.document().json());
        });
        test("invalid messages and finite parameters", [] {
            Engine e({48000, false, false});
            e.submit_text("bad", "{broken");
            Json m;
            CHECK(e.poll("bad", m));
            CHECK(!m.at("ok"));
            call(e, "transaction",
                 {{"operations", Json::array({node("x", "constant", {{"value", {1e100}}})})}}, "test", false);
            CHECK(!e.document().nodes.contains("x"));
        });
        test("MIDI queue capacity and panic path", [] {
            auto d = document(instrument());
            auto r = renderer(d);
            Event on;
            on.source = source(d, "keyboard");
            on.data = 0x90 | (69 << 8) | (100 << 16);
            for (uint32_t i = 0; i < max_events; ++i)
                CHECK(r->enqueue(on));
            CHECK(!r->enqueue(on));
            CHECK(r->dropped_events() > 0);
            auto silent = render(*r, 64);
            for (float sample : silent[0])
                CHECK(sample == 0);
            r->panic();
            silent = render(*r, 64);
            for (float sample : silent[0])
                CHECK(sample == 0);
        });
        test("audition renders a copy and preserves the document and graph barrier", [] {
            Engine e({48000, false});
            edit(e, basic());
            const auto barrier = e.document().revision;
            edit(e, Json::array({{{"op", "parameter.set"}, {"nodeId", "osc"}, {"portId", "amplitude"}, {"values", {0.1}}}}));
            const auto before = e.document().json();
            const auto published = e.plan_bytes();
            auto original = e.preview_plan(e.document().revision, Json::array());
            auto silent = e.preview_plan(e.document().revision, Json::array({{{"op", "node.delete"}, {"id", "osc"}}}));
            CHECK(decode_plan(original).revision == barrier);
            CHECK(decode_plan(silent).revision == barrier);
            CHECK(e.document().json() == before && e.plan_bytes() == published);
            bool stale = false;
            try { e.preview_plan(barrier, Json::array()); }
            catch (const Error&) { stale = true; }
            CHECK(stale);
            auto* r = sqr_render_create(0);
            for (auto* plan : {&original, &silent, &original}) {
                CHECK(sqr_render_install(r, plan->data(), uint32_t(plan->size())));
                float audio[128]{};
                sqr_render_process(r, audio, 1, 128);
                CHECK((std::abs(audio[20]) > 0.01f) == (plan == &original));
                sqr_render_collect(r);
            }
            sqr_render_destroy(r);
        });
        test("a held note plays through both sides of an instrument comparison", [] {
            Engine e({48000, false});
            edit(e, instrument());
            auto r = renderer(e.document());
            Event note;
            note.source = source(e.document(), "keyboard");
            note.data = 0x90 | (69 << 8) | (100 << 16);
            r->enqueue(note);
            CHECK(std::abs(render(*r, 128, 1)[0][20]) > 0.01);
            auto replacement = Json::array({{{"op", "node.delete"}, {"id", "synth"}}});
            auto ops = instrument();
            for (auto& op : ops) {
                if (op.at("id") == "keyboard" || op.at("id") == "out") continue;
                for (auto field : {"id", "parent", "from", "to"})
                    if (op.contains(field) && op.at(field) == "synth") op[field] = "preview";
                if (op.at("id") == "osc") op["parameters"]["amplitude"] = {0.25};
                replacement.push_back(op);
            }
            for (const auto& changes : {replacement, Json::array()}) {
                const auto bytes = e.preview_plan(e.document().revision, changes);
                r->submit(std::make_unique<PreparedPlan>(decode_plan(bytes)));
                const auto audio = render(*r, 128, 1)[0];
                const auto peak = *std::max_element(audio.begin(), audio.end());
                CHECK(changes.empty() ? (peak > 0.08 && peak < 0.11) : peak > 0.2);
                r->collect();
            }
            note.data = 0x80 | (69 << 8);
            r->enqueue(note);
            CHECK(std::abs(render(*r, 2048, 1)[0].back()) < 1e-8);
        });
        test("C ABI control, plan installation and rendering", [] {
            auto* handle = sqr_create(48000, 0, 0);
            CHECK(handle);
            auto req = request("transaction", {{"operations", basic()}}).dump();
            CHECK(sqr_submit(handle, "test", req.c_str()));
            CHECK(sqr_poll(handle, "test"));
            auto size = sqr_plan_size(handle);
            auto data = sqr_export_plan(handle);
            CHECK(size && data);
            void* renderer = sqr_render_create(0);
            CHECK(sqr_render_install(renderer, data, size));
            float output[256]{};
            guard_audio = true;
            sqr_render_process(renderer, output, 2, 128);
            guard_audio = false;
            CHECK(audio_allocations == 0);
            CHECK(std::abs(output[20]) > 0.01f);
            sqr_render_destroy(renderer);
            sqr_destroy(handle);
        });
        test("sequencer and sample asset", [] {
            Engine e;
            auto ops = instrument();
            ops.push_back(node("seq", "sequencer", Json::object(), "root",
                               {{"notes", {69, -1, 72, 76}}, {"beatsPerStep", 0.25}}));
            ops.push_back(wire("seq-wire", "seq", "out", "synth", "midi"));
            edit(e, ops);
            call(e, "transport", {{"action", "play"}});
            auto audio = render(*e.renderer(), 1024, 1)[0];
            CHECK(std::abs(audio[20]) > 0.01);
            call(e, "asset.put", {{"id", "impulse"}, {"samples", {1.0, 0.5, 0.0}}});
        });
        test("device disconnect cancels future notes", [] {
            auto d = document(instrument());
            auto r = renderer(d);
            Event on;
            on.source = source(d, "keyboard");
            on.frame = 100;
            on.data = 0x90 | (69 << 8) | (100 << 16);
            r->enqueue(on);
            Event offline;
            offline.kind = EventKind::source_offline;
            offline.source = on.source;
            offline.frame = 20;
            r->enqueue(offline);
            auto audio = render(*r, 256, 1);
            for (float x : audio[0])
                CHECK(x == 0);
        });
        test("scheduled parameters are transient and sample timed", [] {
            Engine e;
            edit(e, Json::array({node("value", "constant", {{"value", {1}}}), node("out", "audio.output"),
                                 wire("a", "value", "out", "out", "in")}));
            const auto snapshot = e.document().json();
            call(e, "parameter.schedule",
                 {{"nodeId", "value"}, {"portId", "value"}, {"values", {0}}, {"frame", "16"}});
            auto audio = render(*e.renderer(), 32, 1);
            for (int i = 0; i < 16; ++i)
                CHECK(audio[0][i] == 1);
            CHECK(audio[0][16] < 1);
            CHECK(snapshot == e.document().json());
            edit(e, Json::array({{{"op", "node.rename"}, {"id", "value"}, {"name", "keep automation"}}}));
            render(*e.renderer(), 1024);
            e.service();
            audio = render(*e.renderer(), 1024, 1);
            CHECK(audio[0].back() < 1e-5);
        });
        test("tempo is persisted and replicated", [] {
            Engine master({48000, false, false}), slave({48000, false, true});
            slave.connect_upstream();
            pump(master, slave);
            edit(master, Json::array({{{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {137}}}}));
            pump(master, slave);
            CHECK(slave.document().nodes.at("master").parameters.at("bpm")[0] == 137);
            CHECK(compile(master.document()).tempo == 137);
        });
        test("instrument external signal ports", [] {
            auto ops = instrument();
            ops.push_back(node("external", "constant", {{"value", {0.25}}}));
            ops.push_back(node("mod", "group.input", Json::object(), "synth", {{"port", "level"}}));
            ops.push_back(wire("ext-a", "external", "out", "synth", "level"));
            ops.push_back(wire("ext-b", "mod", "out", "osc", "amplitude"));
            auto d = document(ops);
            auto r = renderer(d);
            Event on;
            on.source = source(d, "keyboard");
            on.data = 0x90 | (69 << 8) | (100 << 16);
            r->enqueue(on);
            auto audio = render(*r, 100, 1)[0];
            CHECK(std::abs(audio[27]) > 0.24f);
        });
        test("sample playback and asset immutability", [] {
            Engine e;
            call(e, "asset.put", {{"id", "impulse"}, {"samples", {1, 0.5, 0}}});
            call(e, "asset.put", {{"id", "impulse"}, {"samples", {0, 1}}}, "test", false);
            edit(e, Json::array({node("sample", "sample", {{"gate", {1}}}, "root", {{"asset", "impulse"}}),
                                 node("out", "audio.output"), wire("a", "sample", "out", "out", "in")}));
            auto audio = render(*e.renderer(), 4, 1)[0];
            CHECK(audio[0] == 1 && audio[1] == 0.5f && audio[2] == 0 && audio[3] == 0);
        });
        test("audio input C ABI and channel mapping", [] {
            auto d = document(
                Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 2}}),
                             node("map", "channel.map", Json::object(), "root", {{"channels", {1, 0}}}),
                             node("out", "audio.output"), wire("a", "input", "out", "map", "in"),
                             wire("b", "map", "out", "out", "in")}));
            auto bytes = encode_plan(compile(d));
            auto* r = sqr_render_create(0);
            CHECK(sqr_render_install(r, bytes.data(), uint32_t(bytes.size())));
            float input[] = {1, 2, 3, 10, 20, 30}, output[6]{};
            guard_audio = true;
            sqr_render_process_io(r, input, 2, output, 2, 3);
            guard_audio = false;
            CHECK(output[0] == 10 && output[2] == 30 && output[3] == 1 && output[5] == 3);
            CHECK(audio_allocations == 0);
            sqr_render_destroy(r);
        });
        test("independent engines and sample rates", [] {
            auto d = document(basic());
            auto a = std::make_unique<Renderer>(), b = std::make_unique<Renderer>();
            auto spec = compile(d, 44100);
            a->submit(std::make_unique<PreparedPlan>(spec));
            b->submit(std::make_unique<PreparedPlan>(spec));
            CHECK(render(*a, 100) == render(*b, 100));
            auto other = compile(d, 96000);
            a->submit(std::make_unique<PreparedPlan>(other));
            CHECK(render(*a, 128) != render(*b, 128));
        });
        test("unknown connected types survive state replication", [] {
            auto d = document(basic());
            d.nodes.at("osc").type = "future.oscillator.v2";
            d.nodes.at("osc").parameters["futureParameter"] = {123};
            Engine slave({48000, true, true});
            slave.receive_upstream({{"v", 1},
                                    {"kind", "event"},
                                    {"event", "state.snapshot"},
                                    {"subscriptionId", "future"},
                                    {"epoch", "test"},
                                    {"sequence", "1"},
                                    {"document", d.json()}});
            CHECK(slave.synchronized());
            CHECK(slave.document().json() == d.json());
            Json message;
            CHECK(slave.poll("@runtime", message));
            CHECK(message.at("event") == "runtime.error");
        });
        test("rendering followers can supply missing assets locally", [] {
            Engine master({48000, false, false}), slave({48000, true, true});
            call(master, "asset.put", {{"id", "impulse"}, {"samples", {1, 0.5, 0}}});
            edit(master,
                 Json::array({node("sample", "sample", {{"gate", {1}}}, "root", {{"asset", "impulse"}}),
                              node("out", "audio.output"), wire("a", "sample", "out", "out", "in")}));
            slave.connect_upstream();
            pump(master, slave);
            CHECK(master.document().json() == slave.document().json());
            call(slave, "asset.put", {{"id", "impulse"}, {"samples", {1, 0.5, 0}}});
            Json pending;
            CHECK(!slave.poll_upstream(pending));
            auto audio = render(*slave.renderer(), 3, 1)[0];
            CHECK(audio[0] == 1 && audio[1] == 0.5f && audio[2] == 0);
            auto* c_slave = sqr_create(48000, 0, 1);
            CHECK(sqr_connect_upstream(c_slave));
            CHECK(sqr_disconnect_upstream(c_slave));
            CHECK(!sqr_poll_upstream(c_slave));
            sqr_destroy(c_slave);
        });
        test("MIDI output overflow has an independent reset signal", [] {
            auto d = document(Json::array(
                {node("in", "midi.input"), node("out", "midi.output"), wire("a", "in", "out", "out", "in")}));
            auto r = renderer(d);
            Event event;
            event.source = source(d, "in");
            event.data = 0x90 | (60 << 8) | (100 << 16);
            for (unsigned batch = 0; batch < 17; ++batch) {
                for (unsigned i = 0; i < 256; ++i)
                    CHECK(r->enqueue(event));
                render(*r, 1);
            }
            CHECK(r->poll_output_panic());
            CHECK(!r->poll_output_panic());
            while (r->poll_midi(event)) {
            }
            render(*r, 1);
            bool reset = false;
            while (r->poll_midi(event))
                reset |= ((event.data >> 8) & 127) == 120;
            CHECK(reset);
        });
        monitor_tests();
        std::cout << passed
                  << " behavior tests passed; audio callback allocations/frees: " << audio_allocations
                  << '\n';
        return 0;
    } catch (...) {
        return 1;
    }
}
