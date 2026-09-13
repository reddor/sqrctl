// Local audio I/O for the SQRCTL server, backed by miniaudio.
//
// Ported from the native host's audio path (hosts/native/audio.cpp), but it
// speaks only to the C API and adds capture (input), multiple input devices,
// and multiple output devices. The native host already does full duplex through
// `renderer->process(ins, 2, outs, 2, n)`; the C API just lacked the input+output
// variant, so `sqr_process_io` is the faithful port of that callback.
//
// Topology (see serveraudio.h for the rationale):
//   * One "clock" device renders (the single audio consumer). It may capture its
//     own input, play the output, and/or just pace the render.
//   * Additional capture devices are satellites: they only write into the shared
//     input buffer.
//   * Additional playback devices are satellites: they only read the shared
//     output buffer and play it (output fan-out to several devices).
//   * Shared buffers are mutex-guarded because several device callbacks run on
//     separate miniaudio threads.
//
// miniaudio delivers an *interleaved* buffer; the renderer is *planar*, so each
// callback de-interleaves its input into the shared planar buffer and interleaves
// the rendered planar output back into its device buffer.
#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MA_NO_ENGINE
#include "serveraudio.h"
#include "sqrctl/c_api.h"
#include "sqrctl/render.hpp"
#include "miniaudio.h"
#include <mutex>
#include <stdexcept>
#include <vector>

struct ServerAudio::Impl {
    void* engine{};
    float sample_rate{};
    uint32_t period{};
    uint32_t in_channels{}; // total captured channels (clock's + satellites').
    uint32_t out_channels{}; // 2 if the clock plays, else 0.

    ma_context context{};
    bool context_ready{};

    // Shared buffers, laid out planar with stride `period`. miniaudio fires the
    // data callback with a consistent frame count (noFixedSizedCallback = false,
    // the default), so frames == period and the layout matches sqr_process_io's
    // `buffer + c*frames` exactly.
    std::mutex lock;
    std::vector<float> in; // in_channels * period.
    std::vector<float> out; // out_channels * period.

    struct Dev {
        Impl* impl{};
        ma_device device{};
        bool started{};
        bool is_clock{};   // drives the render
        bool captures{};   // writes its input into shared in
        bool plays{};      // reads shared out into its output
        uint32_t in_base{}; // channel offset of this device's capture (0 for the clock)
    };
    std::vector<Dev> devs;

    explicit Impl(void* e, float sr) : engine(e), sample_rate(sr) {}

    // One callback for every device; the Dev flags say what to do.
    static void callback(ma_device* device, void* output, const void* input, ma_uint32 frames) {
        auto& d = *static_cast<Dev*>(device->pUserData);
        auto& s = *d.impl;
        // Defensively cap at the period the buffers are laid out for (the
        // consistent-frame guarantee makes this a no-op in practice).
        if (frames > s.period)
            frames = s.period;
        std::lock_guard<std::mutex> lock(s.lock);
        // 1. Capture: de-interleave this device's input into the shared buffer.
        if (d.captures && input) {
            const auto* src = static_cast<const float*>(input);
            for (uint32_t i = 0; i < frames; ++i) {
                s.in[(d.in_base + 0) * s.period + i] = src[2 * i + 0];
                s.in[(d.in_base + 1) * s.period + i] = src[2 * i + 1];
            }
        }
        // 2. Clock: render the engine's output from the shared input.
        if (d.is_clock) {
            const float* inp = s.in_channels ? s.in.data() : nullptr;
            float* outp = s.out_channels ? s.out.data() : nullptr;
            sqr_process_io(s.engine, inp, s.in_channels, outp, s.out_channels, frames);
        }
        // 3. Play: interleave the shared output into this device's buffer.
        if (d.plays && output) {
            auto* dst = static_cast<float*>(output);
            for (uint32_t i = 0; i < frames; ++i) {
                dst[2 * i + 0] = s.out[0 * s.period + i];
                dst[2 * i + 1] = s.out[1 * s.period + i];
            }
        }
    }
};

ServerAudio::ServerAudio(void* engine, float sample_rate)
: impl_(std::make_unique<Impl>(engine, sample_rate)), engine_(engine), sample_rate_(sample_rate) {}

ServerAudio::~ServerAudio() {
    stop();
}

void ServerAudio::start(const Config& config) {
    auto& s = *impl_;
    if (s.devs.size() != 0)
        return; // already started
    if (!s.engine)
        throw std::runtime_error("Audio requires a rendered engine (create the engine with render = 1)");
    if (config.capture.size() > sqrctl::max_channels / 2)
        throw std::runtime_error("Capture exceeds the engine's input channel limit");
    s.period = config.period ? config.period : 256;

    // Playback device indices (fan-out). If live and none were given, play the
    // system default; if not live, there is no playback at all.
    std::vector<int> play = config.playback;
    if (config.live && play.empty())
        play.push_back(-1);
    bool in_have = !config.capture.empty();
    bool out_have = !play.empty();

    // Validate indices (a value < 0 means "use the system default").
    if (config.capture.empty() && !out_have)
        throw std::runtime_error("Audio requires at least a playback or a capture device");

    if (ma_context_init(nullptr, 0, nullptr, &s.context) != MA_SUCCESS)
        throw std::runtime_error("Cannot initialize audio context");
    s.context_ready = true;
    ma_device_info* playback = nullptr;
    ma_uint32 playback_count = 0;
    ma_device_info* recording = nullptr;
    ma_uint32 recording_count = 0;
    if (ma_context_get_devices(&s.context, &playback, &playback_count, &recording, &recording_count) != MA_SUCCESS)
        throw std::runtime_error("Cannot enumerate audio devices");
    for (int idx : config.capture)
        if (idx >= 0 && unsigned(idx) >= recording_count)
            throw std::runtime_error("Capture device index out of range");
    for (int idx : play)
        if (idx >= 0 && unsigned(idx) >= playback_count)
            throw std::runtime_error("Playback device index out of range");
    auto pick = [&](const ma_device_info* list, ma_uint32 count, int index, bool have) -> const ma_device_id* {
        // Returns a pointer to the chosen device id, or nullptr (system default).
        if (!have || index < 0 || unsigned(index) >= count)
            return nullptr;
        return &list[index].id;
    };

    // Topology: the clock renders. It is the first capture device (if any) and
    // the first playback device (if any); extra capture/playback devices are
    // satellites. The clock may be duplex, capture-only, or playback-only.
    bool clock_captures = in_have;
    bool clock_plays = out_have;
    s.in_channels = 2 * config.capture.size();
    s.out_channels = out_have ? 2 : 0;
    s.in.resize(s.in_channels * s.period);
    s.out.resize(s.out_channels * s.period);

    // Reserve before any emplace so every Dev address (used as pUserData) stays
    // valid: 1 clock + (capture.size() - 1) capture satellites +
    // (play.size() - 1) playback satellites.
    size_t total = 1;
    if (in_have)
        total += config.capture.size() - 1;
    if (out_have)
        total += play.size() - 1;
    s.devs.reserve(total);

    // The clock device: capture-only, playback-only, or duplex.
    {
        auto& dev = s.devs.emplace_back();
        dev.impl = &s;
        dev.is_clock = true;
        dev.captures = clock_captures;
        dev.plays = clock_plays;
        dev.in_base = 0;
        auto type = clock_captures && clock_plays ? ma_device_type_duplex
                                                 : clock_captures ? ma_device_type_capture
                                                                  : ma_device_type_playback;
        auto cfg = ma_device_config_init(type);
        cfg.sampleRate = uint32_t(s.sample_rate);
        cfg.periodSizeInFrames = s.period;
        cfg.playback.format = ma_format_f32;
        cfg.playback.channels = 2;
        cfg.capture.format = ma_format_f32;
        cfg.capture.channels = 2;
        cfg.playback.pDeviceID = pick(playback, playback_count, out_have ? play[0] : -1, out_have);
        cfg.capture.pDeviceID = pick(recording, recording_count, in_have ? config.capture[0] : -1, in_have);
        cfg.dataCallback = &Impl::callback;
        cfg.pUserData = &dev;
        if (ma_device_init(&s.context, &cfg, &dev.device) != MA_SUCCESS)
            throw std::runtime_error("Cannot initialize the clock audio device");
        if (ma_device_start(&dev.device) != MA_SUCCESS) {
            ma_device_uninit(&dev.device);
            throw std::runtime_error("Cannot start the clock audio device");
        }
        dev.started = true;
    }
    // Capture satellites (every capture device after the clock's).
    for (size_t k = 1; k < config.capture.size(); ++k) {
        auto& dev = s.devs.emplace_back();
        dev.impl = &s;
        dev.captures = true;
        dev.plays = false;
        dev.in_base = 2 * k;
        auto cfg = ma_device_config_init(ma_device_type_capture);
        cfg.sampleRate = uint32_t(s.sample_rate);
        cfg.periodSizeInFrames = s.period;
        cfg.capture.format = ma_format_f32;
        cfg.capture.channels = 2;
        cfg.capture.pDeviceID = pick(recording, recording_count, config.capture[k], true);
        cfg.dataCallback = &Impl::callback;
        cfg.pUserData = &dev;
        if (ma_device_init(&s.context, &cfg, &dev.device) != MA_SUCCESS)
            throw std::runtime_error("Cannot initialize a capture device");
        if (ma_device_start(&dev.device) != MA_SUCCESS) {
            ma_device_uninit(&dev.device);
            throw std::runtime_error("Cannot start a capture device");
        }
        dev.started = true;
    }
    // Playback satellites (every playback device after the clock's): they read
    // the shared output and play it, so the same render fans out to several
    // devices.
    for (size_t k = 1; k < play.size(); ++k) {
        auto& dev = s.devs.emplace_back();
        dev.impl = &s;
        dev.captures = false;
        dev.plays = true;
        auto cfg = ma_device_config_init(ma_device_type_playback);
        cfg.sampleRate = uint32_t(s.sample_rate);
        cfg.periodSizeInFrames = s.period;
        cfg.playback.format = ma_format_f32;
        cfg.playback.channels = 2;
        cfg.playback.pDeviceID = pick(playback, playback_count, play[k], true);
        cfg.dataCallback = &Impl::callback;
        cfg.pUserData = &dev;
        if (ma_device_init(&s.context, &cfg, &dev.device) != MA_SUCCESS)
            throw std::runtime_error("Cannot initialize a playback device");
        if (ma_device_start(&dev.device) != MA_SUCCESS) {
            ma_device_uninit(&dev.device);
            throw std::runtime_error("Cannot start a playback device");
        }
        dev.started = true;
    }
}

void ServerAudio::stop() {
    auto& s = *impl_;
    for (auto& d : s.devs)
        if (d.started) {
            ma_device_uninit(&d.device);
            d.started = false;
        }
    s.devs.clear();
    if (s.context_ready) {
        ma_context_uninit(&s.context);
        s.context_ready = false;
    }
}

std::string ServerAudio::list_devices() {
    std::string result = "{\"audio\":[";
    auto esc = [](const std::string& v) {
        std::string out;
        for (char c : v) {
            switch (c) {
            case '"':
                out += "\\\"";
                break;
            case '\\':
                out += "\\\\";
                break;
            case '\n':
                out += "\\n";
                break;
            case '\r':
                out += "\\r";
                break;
            case '\t':
                out += "\\t";
                break;
            default:
                out += c;
                break;
            }
        }
        return out;
    };
    ma_context context{};
    bool first = true;
    if (ma_context_init(nullptr, 0, nullptr, &context) == MA_SUCCESS) {
        ma_device_info* playback = nullptr;
        ma_device_info* recording = nullptr;
        ma_uint32 playback_count = 0;
        ma_uint32 recording_count = 0;
        if (ma_context_get_devices(&context, &playback, &playback_count, &recording, &recording_count) == MA_SUCCESS) {
            for (ma_uint32 i = 0; i < playback_count; ++i) {
                if (!first)
                    result += ",";
                first = false;
                result += "{\"direction\":\"output\",\"index\":" + std::to_string(i) + ",\"name\":\"" +
                    esc(playback[i].name) +
                    "\",\"default\":" + std::string(playback[i].isDefault != 0 ? "true" : "false") + "}";
            }
            for (ma_uint32 i = 0; i < recording_count; ++i) {
                if (!first)
                    result += ",";
                first = false;
                result += "{\"direction\":\"input\",\"index\":" + std::to_string(i) + ",\"name\":\"" +
                    esc(recording[i].name) +
                    "\",\"default\":" + std::string(recording[i].isDefault != 0 ? "true" : "false") + "}";
            }
        }
        ma_context_uninit(&context);
    }
    result += "]}";
    return result;
}
