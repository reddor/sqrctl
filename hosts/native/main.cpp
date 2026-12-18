#include "audio.hpp"
#include "osc.hpp"
#include "sample_store.hpp"
#include <atomic>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iostream>
#include <mutex>
#include <thread>
using namespace sqrctl;
namespace {
void u16(std::ostream& f, uint16_t v) {
    f.put(char(v));
    f.put(char(v >> 8));
}
void u32(std::ostream& f, uint32_t v) {
    for (int i = 0; i < 4; ++i)
        f.put(char(v >> (8 * i)));
}
Json ask(Engine& e, std::string method, Json params, const std::string& session = "cli") {
    static unsigned id = 0;
    std::string request = "cli-" + std::to_string(++id);
    e.submit(session,
             {{"v", 1}, {"kind", "request"}, {"requestId", request}, {"method", method}, {"params", params}});
    Json result;
    while (e.poll(session, result))
        if (result.value("kind", std::string()) == "response" && result.at("requestId") == request) {
            if (!result.at("ok"))
                throw std::runtime_error(result.at("error").dump());
            return result.at("result");
        }
    throw std::runtime_error("Missing response");
}
void render_file(Engine& engine, const std::string& path, double seconds, uint32_t sr, uint32_t channels) {
    if (!std::isfinite(seconds) || seconds <= 0 || seconds > 3600 || channels < 1 || channels > 32)
        throw std::runtime_error("Invalid render duration or channel count");
    uint64_t frames = uint64_t(seconds * sr), bytes = frames * channels * 4;
    if (bytes > UINT32_MAX - 36)
        throw std::runtime_error("WAV exceeds RIFF size limit");
    std::ofstream file(path, std::ios::binary);
    if (!file)
        throw std::runtime_error("Cannot create WAV output");
    file.write("RIFF", 4);
    u32(file, uint32_t(bytes) + 36);
    file.write("WAVEfmt ", 8);
    u32(file, 16);
    u16(file, 3);
    u16(file, uint16_t(channels));
    u32(file, sr);
    u32(file, sr * channels * 4);
    u16(file, uint16_t(channels * 4));
    u16(file, 32);
    file.write("data", 4);
    u32(file, uint32_t(bytes));
    std::vector<std::vector<float>> samples(channels, std::vector<float>(512));
    std::vector<float*> pointers;
    for (auto& s : samples)
        pointers.push_back(s.data());
    ask(engine, "transport", {{"action", "play"}});
    for (uint64_t pos = 0; pos < frames;) {
        auto count = uint32_t(std::min<uint64_t>(512, frames - pos));
        engine.renderer()->process(nullptr, 0, pointers.data(), channels, count);
        for (uint32_t i = 0; i < count; ++i)
            for (uint32_t c = 0; c < channels; ++c)
                file.write(reinterpret_cast<const char*>(&samples[c][i]), 4);
        pos += count;
        engine.service();
        Json discard;
        while (engine.poll("@runtime", discard)) {
        };
    }
    if (!file)
        throw std::runtime_error("WAV write failed");
}
} // namespace
int main(int argc, char** argv) {
    try {
        std::string patch, render;
        std::vector<std::string> sample_files;
        std::string sample_dir;
        int osc_port = -1;
        std::string osc_bind = "127.0.0.1";
        bool osc_bind_set = false;
        double seconds = 1, run_seconds = 0;
        bool live = false, capture = false, dump = false, list = false, list_vst3 = false;
        uint32_t sr = 48000, channels = 2;
        int audio_input = -1, audio_output = -1;
        std::vector<unsigned> midi_in, midi_out;
        for (int i = 1; i < argc; ++i) {
            std::string arg = argv[i];
            auto next = [&]() {
                if (++i >= argc)
                    throw std::runtime_error("Missing option value");
                return std::string(argv[i]);
            };
            if (arg == "--patch")
                patch = next();
            else if (arg == "--sample")
                sample_files.push_back(next());
            else if (arg == "--sample-dir")
                sample_dir = next();
            else if (arg == "--osc-port")
                osc_port = osc::parse_port(next());
            else if (arg == "--osc-bind") {
                osc_bind = next();
                osc_bind_set = true;
            } else if (arg == "--render")
                render = next();
            else if (arg == "--seconds")
                seconds = std::stod(next());
            else if (arg == "--run-seconds")
                run_seconds = std::stod(next());
            else if (arg == "--sample-rate")
                sr = uint32_t(std::stoul(next()));
            else if (arg == "--channels")
                channels = uint32_t(std::stoul(next()));
            else if (arg == "--audio-in") {
                audio_input = std::stoi(next());
                capture = true;
            } else if (arg == "--audio-out")
                audio_output = std::stoi(next());
            else if (arg == "--midi-in")
                midi_in.push_back(unsigned(std::stoul(next())));
            else if (arg == "--midi-out")
                midi_out.push_back(unsigned(std::stoul(next())));
            else if (arg == "--live")
                live = true;
            else if (arg == "--capture")
                capture = true;
            else if (arg == "--dump")
                dump = true;
            else if (arg == "--devices")
                list = true;
            else if (arg == "--vst3-list")
                list_vst3 = true;
            else if (arg == "--help") {
                std::cout
                    << "sqrctl [--sample audio.wav] [--patch file.json] [--render out.wav --seconds N --sample-rate 48000 "
                       "--channels 2]\n       [--live [--capture] [--audio-in N] [--audio-out N] "
                       "[--midi-in N] [--midi-out N] "
                       "[--run-seconds N]] [--devices] [--vst3-list] [--dump]\nWithout --render/--dump, "
                       "accept one JSON request per stdin line; emit JSON responses/events.\n"
                       "  --sample loads one WAV by content ID before the patch (repeatable, IDs on stderr).\n"
                       "  --sample-dir DIR stores imported WAVs and resolves patch references on load.\n"
                       "  [--osc-port N [--osc-bind IPv4]] enables OSC UDP control (default 127.0.0.1).\n";
                return 0;
            } else
                throw std::runtime_error("Unknown option: " + arg);
        }
        if (osc_bind_set && osc_port < 0)
            throw std::runtime_error("--osc-bind requires --osc-port");
        if (osc_port >= 0 && (!render.empty() || dump || list || list_vst3))
            throw std::runtime_error("OSC requires an interactive or --run-seconds host session");
        if (list) {
            std::cout << NativeHost::devices().dump(2) << '\n';
            return 0;
        }
        if (live && sr != 48000)
            throw std::runtime_error("Native live host currently uses 48000 Hz");
        if (live && !render.empty())
            throw std::runtime_error("Choose live playback or offline rendering");
        if ((!midi_in.empty() || !midi_out.empty()) && !live)
            throw std::runtime_error(
                "Physical MIDI requires --live; virtual MIDI is available through the bus");
        if (!std::isfinite(run_seconds) || run_seconds < 0 || run_seconds > 3600)
            throw std::runtime_error("Invalid --run-seconds");
        Engine engine({float(sr), live || !render.empty() || list_vst3, false});
        if (list_vst3) {
            std::cout << ask(engine, "vst3.list", Json::object()).dump(2) << '\n';
            return 0;
        }
        SampleStore store(sample_dir);
        std::set<std::string> imported;
        for (const auto& path : sample_files) {
            auto sample = read_sample_file(path);
            const auto info = sample.info;
            if (!sample_dir.empty() && imported.insert(info.id).second) store.store(sample);
            engine.register_sample(std::move(sample));
            std::cerr << Json{{"id", info.id}, {"rate", info.rate}, {"channels", info.channels},
                              {"frames", info.frames}, {"bytes", info.bytes()}}.dump() << '\n';
        }
        if (!patch.empty()) {
            std::ifstream file(patch);
            if (!file)
                throw std::runtime_error("Cannot open patch");
            Json content = Json::parse(file);
            if (!sample_dir.empty()) {
                Document candidate;
                if (content.contains("format")) candidate = Document::from_json(content);
                else candidate.apply(content.at("operations"), "cli");
                for (const auto& id : candidate.sample_dependencies())
                    if (SampleInfo::valid_id(id) && !imported.contains(id))
                        engine.register_sample(store.resolve(id));
            }
            if (content.contains("format"))
                ask(engine, "document.load", {{"document", content}});
            else
                ask(engine, "transaction", {{"operations", content.at("operations")}});
        }
        NativeHost host(engine);
        for (auto index : midi_in)
            host.midi_input(index);
        for (auto index : midi_out)
            host.midi_output(index);
        if (dump) {
            std::cout << engine.document().json().dump(2) << '\n';
            return 0;
        }
        if (!render.empty()) {
            render_file(engine, render, seconds, sr, channels);
            std::cerr << "Rendered " << render << '\n';
            return 0;
        }
        if (live) engine.attach_osc_output(osc::make_output_host());
        if (live)
            host.start_audio(capture, audio_input, audio_output);
        std::unique_ptr<osc::Receiver> osc_receiver;
        if (osc_port >= 0) {
            osc_receiver = std::make_unique<osc::Receiver>(
                osc_bind, uint16_t(osc_port), live,
                [&](const auto& method, const auto& params) { ask(engine, method, params, "@osc"); });
            std::cerr << "OSC listening on udp://" << osc_bind << ':' << osc_receiver->port() << std::endl;
        }
        if (run_seconds > 0) {
            const auto end = std::chrono::steady_clock::now() + std::chrono::duration<double>(run_seconds);
            while (std::chrono::steady_clock::now() < end) {
                if (osc_receiver)
                    osc_receiver->poll();
                host.service();
                std::this_thread::sleep_for(std::chrono::milliseconds(2));
            }
            return 0;
        }
        std::mutex mutex;
        std::deque<std::string> lines;
        std::atomic<bool> done = false;
        std::thread reader([&] {
            std::string line;
            while (std::getline(std::cin, line)) {
                std::lock_guard lock(mutex);
                if (lines.size() < 256)
                    lines.push_back(std::move(line));
                else
                    std::cerr << "Input queue full; retry request\n";
            }
            done = true;
        });
        while (true) {
            std::deque<std::string> pending;
            {
                std::lock_guard lock(mutex);
                pending.swap(lines);
            }
            for (const auto& line : pending)
                engine.submit_text("cli", line);
            if (osc_receiver)
                osc_receiver->poll();
            host.service();
            Json response;
            while (engine.poll("cli", response))
                std::cout << response.dump() << '\n';
            while (engine.poll("@runtime", response)) {
            }
            std::cout.flush();
            if (done) {
                std::lock_guard lock(mutex);
                if (lines.empty())
                    break;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
        reader.join();
        return 0;
    } catch (const std::exception& e) {
        std::cerr << "sqrctl: " << e.what() << '\n';
        return 1;
    }
}
