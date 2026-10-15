#include "sqrctl/engine.hpp"
#include <cmath>
#include <iostream>
#include <cstdlib>
#include <new>
#include <source_location>
using namespace sqrctl;
namespace { thread_local bool audio{}; size_t allocations{}; }
void* operator new(size_t size) { if (audio) ++allocations; if (auto p = std::malloc(size ? size : 1)) return p; throw std::bad_alloc(); }
void operator delete(void* p) noexcept { if (audio && p) ++allocations; std::free(p); }
void* operator new[](size_t size) { return ::operator new(size); }
void operator delete[](void* p) noexcept { ::operator delete(p); }
void operator delete(void* p, size_t) noexcept { ::operator delete(p); }
void operator delete[](void* p, size_t) noexcept { ::operator delete(p); }
void check(bool ok, const char* message) { if (!ok) throw std::runtime_error(message); }
Json ask(Engine& engine, const std::string& method, Json params = Json::object(), bool ok = true) {
    static unsigned count{}; auto id = std::to_string(++count);
    engine.submit("test", {{"v", 1}, {"kind", "request"}, {"requestId", id}, {"method", method}, {"params", params}});
    Json response;
    while (engine.poll("test", response)) if (response.value("requestId", std::string()) == id) {
        if (response.at("ok") != ok) throw std::runtime_error(response.dump());
        return ok ? response.at("result") : response.at("error");
    }
    throw std::runtime_error("Missing response");
}
Json node(std::string id, std::string type, Json data = Json::object(), Json params = Json::object()) {
    return {{"op", "node.create"}, {"id", id}, {"type", type}, {"parent", "root"}, {"data", data}, {"parameters", params}};
}
Json wire(std::string id, std::string from, std::string to, std::string input) {
    return {{"op", "connect"}, {"id", id}, {"from", from}, {"output", "out"}, {"to", to}, {"input", input}};
}
void edit(Engine& e, Json operations, bool ok = true) { ask(e, "transaction", {{"operations", operations}}, ok); }
std::vector<float> render(Engine& e, uint32_t frames) {
    std::vector<float> left(frames), right(frames); float* out[]{left.data(), right.data()};
    audio = true; e.renderer()->process(nullptr, 0, out, 2, frames); audio = false;
    check(left == right, "Stereo output mismatch"); e.service(); return left;
}
void near(float actual, float expected, std::source_location location = std::source_location::current()) {
    if (!(std::abs(actual - expected) < .00001f)) throw std::runtime_error(
        "Unexpected plugin sample at line " + std::to_string(location.line()) + ": " + std::to_string(actual) + " != " + std::to_string(expected));
}
int main() try {
    Engine e;
    check(ask(e, "hello").at("plugins").at("vst3"), "VST3 capability missing");
    auto catalog = ask(e, "vst3.list"); std::string effect, synth; unsigned fixtures = 0;
    for (const auto& item : catalog.at("plugins")) {
        const bool bundle = item.at("module").get<std::string>().find("Contents") != std::string::npos;
        if (item.at("name") == "SQRCTL Test Gain") { ++fixtures; if (!bundle) effect = item.at("id"); }
        if (item.at("name") == "SQRCTL Test Instrument") { ++fixtures; if (bundle) synth = item.at("id"); }
    }
    if (effect.empty() || synth.empty()) throw std::runtime_error("Fixture classes were not discovered: " + catalog.dump());
    check(fixtures == 4, "Single-file and bundled plugin discovery mismatch");
    const auto description = ask(e, "vst3.describe", {{"id", effect}});
    check(description.at("controls")[0].at("name") == "Gain", "Parameter discovery failed");
    Json data{{"plugin", effect}, {"controls", description.at("controls")}, {"stateHex", description.at("stateHex")}};
    edit(e, Json::array({node("constant", "constant", Json::object(), {{"value", {1.f}}}), node("plugin", "vst3", data),
                        wire("input", "constant", "plugin", "in"), wire("output", "plugin", "master", "audio")}));
    near(render(e, 137).back(), .5f);
    edit(e, Json::array({{{"op", "parameter.set"}, {"nodeId", "plugin"}, {"portId", "p7"}, {"values", {.25f}}}}));
    near(render(e, 4096).back(), .25f); // Engine parameters use the normal smoothing ramp.
    auto snapshot = ask(e, "snapshot");
    bool refused = false; try { (void)e.plan_bytes(); } catch (const Error&) { refused = true; }
    check(refused, "Native plan incorrectly exported");
    auto before = ask(e, "snapshot");
    edit(e, Json::array({node("bad", "vst3", {{"plugin", "C:/arbitrary.dll"}})}), false);
    check(before == ask(e, "snapshot"), "Failed plugin load changed document");
    edit(e, Json::array({{{"op", "node.data"}, {"id", "plugin"}, {"data", {{"plugin", effect}, {"controls", {{{"id", 999u}, {"default", 0}}}}}}}}), false);
    near(render(e, 19).back(), .25f);
    Engine restored;
    ask(restored, "document.load", {{"document", snapshot}});
    near(render(restored, 97).back(), .25f);
    Engine notes;
    auto synthInfo = ask(notes, "vst3.describe", {{"id", synth}});
    edit(notes, Json::array({node("midi", "midi.input"), node("plugin", "vst3", {{"plugin", synth}, {"controls", synthInfo.at("controls")}}),
                            wire("midiwire", "midi", "plugin", "midi"), wire("output", "plugin", "master", "audio")}));
    const auto& midiNode = notes.document().nodes.at("midi");
    const auto source = stable_key("midi:" + std::to_string(midiNode.incarnation));
    Event on; on.source = source; on.frame = 7; on.data = 0x90 | (60 << 8) | (127 << 16);
    Event off = on; off.frame = 51; off.data = 0x80 | (60 << 8);
    notes.renderer()->enqueue(on); notes.renderer()->enqueue(off);
    auto samples = render(notes, 91);
    for (size_t i = 0; i < samples.size(); ++i) near(samples[i], i >= 7 && i < 51 ? .5f : 0.f);
    on.frame = notes.renderer()->frame(); notes.renderer()->enqueue(on); near(render(notes, 5).back(), .5f);
    edit(notes, Json::array({node("unrelated", "constant")})); near(render(notes, 5).back(), .5f);
    Event cc = on; cc.frame = notes.renderer()->frame(); cc.data = 0xb0 | (1 << 8) | (127 << 16);
    notes.renderer()->enqueue(cc); near(render(notes, 65).back(), 1.f);
    notes.renderer()->panic(); near(render(notes, 3).back(), 0);
    on.frame = notes.renderer()->frame(); notes.renderer()->enqueue(on); near(render(notes, 5).back(), 1.f);
    edit(notes, Json::array({{{"op", "disconnect"}, {"id", "midiwire"}}})); near(render(notes, 33).back(), 0);
    edit(notes, Json::array({{{"op", "node.delete"}, {"id", "plugin"}}})); near(render(notes, 3).back(), 0);
    Engine control({48000, false});
    ask(control, "vst3.list", {}, false);
    ask(control, "document.load", {{"document", snapshot}}, false);
    check(allocations == 0, "Host allocated or freed in audio callback");
    std::cout << "VST3 DLL discovery, audio, sample-timed MIDI, CC mapping, panic, state, rollback, lifetime and allocation checks passed\n";
    return 0;
} catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
