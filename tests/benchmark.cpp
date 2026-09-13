#include "sqrctl/engine.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iostream>

using namespace sqrctl;
using Clock = std::chrono::steady_clock;
int main(int argc, char** argv) {
    try {
        bool share_work = true, modulated = false;
        std::vector<char*> arguments{argv[0]};
        for (int i = 1; i < argc; ++i)
            if (std::string(argv[i]) == "--reference")
                share_work = false;
            else if (std::string(argv[i]) == "--modulated")
                modulated = true;
            else
                arguments.push_back(argv[i]);
        argc = int(arguments.size());
        argv = arguments.data();
        const bool track = argc > 1 && std::string(argv[1]) == "--patch";
        if (track && modulated)
            throw std::runtime_error("--modulated is only available for the held-voice fixture");
        if (track && argc < 3)
            throw std::runtime_error("Expected --patch path [seconds]");
        const unsigned instruments = !track && argc > 1 ? unsigned(std::stoul(argv[1])) : 16;
        const unsigned voices = !track && argc > 2 ? unsigned(std::stoul(argv[2])) : 8;
        const double seconds = argc > 3 ? std::stod(argv[3]) : track ? 32 : 2;
        if (!instruments || instruments > 32 || !voices || voices > 32 || !std::isfinite(seconds) ||
            seconds <= 0 || seconds > 60)
            throw std::runtime_error("Usage: sqrctl_benchmark [instruments 1..32] [voices 1..32] [seconds "
                                     "0..60], or --patch path [seconds]");
        Document d;
        if (track) {
            std::ifstream file(argv[2]);
            if (!file)
                throw std::runtime_error("Cannot open benchmark patch");
            Json patch;
            file >> patch;
            if (patch.contains("format"))
                d = Document::from_json(patch);
            else
                d.apply(patch.at("operations"), "bench");
        }
        auto node = [&](std::string id, std::string type, std::string parent,
                        Json parameters = Json::object(), Json data = Json::object()) {
            d.apply(Json::array({{{"op", "node.create"},
                                  {"id", id},
                                  {"type", type},
                                  {"parent", parent},
                                  {"parameters", parameters},
                                  {"data", data}}}),
                    "bench");
        };
        auto wire = [&](std::string from, std::string output, std::string to, std::string input) {
            d.apply(
                Json::array(
                    {{{"op", "connect"}, {"from", from}, {"output", output}, {"to", to}, {"input", input}}}),
                "bench");
        };
        if (!track)
            node("out", "audio.output", "root");
        if (modulated)
            node("lfo", "oscillator", "root", {{"frequency", {1.3}}, {"amplitude", {1}}});
        for (unsigned i = 0; !track && i < instruments; ++i) {
            const auto p = "i" + std::to_string(i);
            node(p, "instrument", "root", Json::object(), {{"voices", voices}});
            node(p + "-midi", "midi.input", "root");
            node(p + "-note", "note", p);
            node(p + "-a", "oscillator", p, {{"amplitude", {0.015, 0.014}}});
            node(p + "-b", "oscillator", p, {{"amplitude", {0.013, 0.015}}});
            node(p + "-tune", "gain", p, {{"gain", {1.003}}});
            if (modulated) {
                node(p + "-input", "group.input", p, Json::object(), {{"port", "brightness"}});
                node(p + "-depth", "gain", p, {{"gain", {400}}});
                node(p + "-offset", "constant", p, {{"value", {1500}}});
                node(p + "-filter", "filter.svf", p, {{"q", {1.2}}});
                wire("lfo", "out", p, "brightness");
                wire(p + "-input", "out", p + "-depth", "in");
                wire(p + "-depth", "out", p + "-filter", "cutoff");
                wire(p + "-offset", "out", p + "-filter", "cutoff");
            } else
                node(p + "-filter", "filter", p, {{"cutoff", {1800}}});
            node(p + "-env", "envelope", p, {{"attack", {0.01}}, {"release", {0.1}}});
            node(p + "-gain", "gain", p);
            node(p + "-send", "group.output", p, Json::object(), {{"port", "audio"}});
            wire(p + "-midi", "out", p, "midi");
            wire(p + "-note", "pitch", p + "-a", "frequency");
            wire(p + "-note", "pitch", p + "-tune", "in");
            wire(p + "-tune", "out", p + "-b", "frequency");
            wire(p + "-a", "out", p + "-filter", "in");
            wire(p + "-b", "out", p + "-filter", "in");
            wire(p + "-note", "gate", p + "-env", "gate");
            wire(p + "-filter", "out", p + "-gain", "in");
            wire(p + "-env", "out", p + "-gain", "gain");
            wire(p + "-gain", "out", p + "-send", "in");
            wire(p, "audio", "out", "in");
        }
        const auto start = Clock::now();
        auto spec = compile(d);
        auto diagnostics = describe_plan(spec, share_work);
        auto renderer = std::make_unique<Renderer>(false);
        renderer->submit(std::make_unique<PreparedPlan>(std::move(spec), share_work));
        const double prepare_ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        for (unsigned i = 0; !track && i < instruments; ++i)
            for (unsigned v = 0; v < voices; ++v) {
                const auto id = "i" + std::to_string(i) + "-midi";
                Event e;
                e.source = stable_key(id + ":" + std::to_string(d.nodes.at(id).incarnation));
                e.data = 0x90 | ((36 + (v * 7 + i * 3) % 48) << 8) | (100 << 16);
                if (!renderer->enqueue(e))
                    throw std::runtime_error("Benchmark admission capacity");
            }
        float left[128]{}, right[128]{};
        float* output[] = {left, right};
        for (unsigned i = 0; i < 64; ++i)
            renderer->process(nullptr, 0, output, 2, 128);
        if (track) {
            Event play;
            play.kind = EventKind::play;
            if (!renderer->enqueue(play))
                throw std::runtime_error("Cannot start benchmark transport");
        }
        const uint64_t frames = uint64_t(seconds * 48000);
        if (!frames)
            throw std::runtime_error("Benchmark duration must span at least one frame");
        std::vector<double> times;
        times.reserve(size_t(frames / 128 + 1));
        double sum = 0, checksum = 0;
        for (uint64_t pos = 0; pos < frames;) {
            auto n = uint32_t(std::min<uint64_t>(128, frames - pos));
            const auto before = Clock::now();
            renderer->process(nullptr, 0, output, 2, n);
            const double us = std::chrono::duration<double, std::micro>(Clock::now() - before).count();
            times.push_back(us);
            sum += us;
            for (uint32_t j = 0; j < n; ++j)
                checksum += std::abs(left[j]) + std::abs(right[j]);
            pos += n;
        }
        std::sort(times.begin(), times.end());
        if (!std::isfinite(checksum) || checksum == 0 || renderer->dropped_events())
            throw std::runtime_error("Invalid benchmark render");
        std::cout << Json({{"instruments", diagnostics.at("instruments")},
                           {"voicesPerInstrument", track ? Json() : Json(voices)},
                           {"activeVoices", track ? Json() : Json(instruments * voices)},
                           {"fixture", track       ? std::string(argv[2])
                                       : modulated ? "modulated-voices"
                                                   : "held-voices"},
                           {"shareWork", share_work},
                           {"frames", frames},
                           {"sampleRate", 48000},
                           {"callbackFrames", 128},
                           {"prepareMs", prepare_ms},
                           {"renderMs", sum / 1000},
                           {"realtimePercent", sum / (double(frames) / 48000 * 1e6) * 100},
                           {"meanCallbackUs", sum / times.size()},
                           {"p99CallbackUs", times[size_t((times.size() - 1) * 0.99)]},
                           {"maxCallbackUs", times.back()},
                           {"checksum", checksum},
                           {"plan", diagnostics}})
                         .dump()
                  << '\n';
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
