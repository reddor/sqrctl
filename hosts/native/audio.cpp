#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MA_NO_ENGINE
#include "audio.hpp"
#include "miniaudio.h"
#include <algorithm>
#include <iostream>
#ifdef _WIN32
#include <mmsystem.h>
#include <windows.h>
#endif
using namespace sqrctl;
struct NativeHost::Impl {
    Engine& engine;
    ma_device device{};
    ma_context context{};
    bool context_ready{};
    bool started{};
    uint64_t request_counter{};
    std::array<std::array<float, 512>, 2> in{}, out{};
#ifdef _WIN32
    struct Input {
        HMIDIIN handle{};
        SpscQueue<uint32_t, 1024> messages;
        std::string node;
        uint64_t sequence{};
        std::atomic<bool> overflow{};
    };
    struct Output {
        HMIDIOUT handle{};
        std::string node;
        bool available{true};
    };
    std::vector<std::unique_ptr<Input>> inputs;
    std::vector<Output> outputs;
    static void CALLBACK midi_callback(HMIDIIN, UINT message, DWORD_PTR user, DWORD_PTR data, DWORD_PTR) {
        if (message == MIM_DATA) {
            auto& input = *reinterpret_cast<Input*>(user);
            if (!input.messages.push(uint32_t(data)))
                input.overflow = true;
        }
    }
#endif
    explicit Impl(Engine& e) : engine(e) {}
    Json request(std::string method, Json params) {
        auto id = "hardware-" + std::to_string(++request_counter);
        engine.submit(
            "native-hardware",
            {{"v", 1}, {"kind", "request"}, {"requestId", id}, {"method", method}, {"params", params}});
        Json response;
        while (engine.poll("native-hardware", response)) {
            if (response.value("kind", std::string()) == "response" && response.at("requestId") == id) {
                if (!response.at("ok"))
                    throw std::runtime_error(response.at("error").dump());
                return response.at("result");
            }
            deliver(response);
        }
        throw std::runtime_error("No device registration response");
    }
    void deliver(const Json& message) {
#ifdef _WIN32
        if (message.value("event", std::string()) == "resync_required" ||
            message.value("event", std::string()) == "midi.panic") {
            for (const auto& output : outputs)
                midiOutReset(output.handle);
        }
        if (message.value("event", std::string()) == "midi.output")
            for (const auto& output : outputs)
                if (message.at("nodeId") == output.node)
                    midiOutShortMsg(output.handle, message.at("data").get<DWORD>());
#else
        (void)message;
#endif
    }
    static void audio_callback(ma_device* device, void* output, const void* input, ma_uint32 frames) {
        auto& self = *static_cast<Impl*>(device->pUserData);
        auto* dst = static_cast<float*>(output);
        const auto* src = static_cast<const float*>(input);
        for (uint32_t pos = 0; pos < frames;) {
            uint32_t n = std::min(512u, frames - pos);
            for (uint32_t i = 0; i < n; ++i)
                for (uint32_t c = 0; c < 2; ++c)
                    self.in[c][i] = src ? src[(pos + i) * 2 + c] : 0;
            const float* ins[] = {self.in[0].data(), self.in[1].data()};
            float* outs[] = {self.out[0].data(), self.out[1].data()};
            self.engine.renderer()->process(ins, 2, outs, 2, n);
            if (dst)
                for (uint32_t i = 0; i < n; ++i)
                    for (uint32_t c = 0; c < 2; ++c)
                        dst[(pos + i) * 2 + c] = self.out[c][i];
            pos += n;
        }
    }
};
NativeHost::NativeHost(Engine& engine) : impl_(std::make_unique<Impl>(engine)) {}
NativeHost::~NativeHost() {
    if (impl_->started)
        ma_device_uninit(&impl_->device);
    if (impl_->context_ready)
        ma_context_uninit(&impl_->context);
#ifdef _WIN32
    for (auto& input : impl_->inputs) {
        midiInStop(input->handle);
        midiInReset(input->handle);
        midiInClose(input->handle);
    }
    for (auto& output : impl_->outputs) {
        midiOutReset(output.handle);
        midiOutClose(output.handle);
    }
#endif
}
void NativeHost::start_audio(bool capture, int input_index, int output_index) {
    auto& s = *impl_;
    if (!s.engine.renderer())
        throw std::runtime_error("Audio host requires renderer");
    if (ma_context_init(nullptr, 0, nullptr, &s.context) != MA_SUCCESS)
        throw std::runtime_error("Cannot initialize audio context");
    s.context_ready = true;
    ma_device_info *playback = nullptr, *recording = nullptr;
    ma_uint32 playback_count = 0, recording_count = 0;
    if (ma_context_get_devices(&s.context, &playback, &playback_count, &recording, &recording_count) !=
        MA_SUCCESS)
        throw std::runtime_error("Cannot enumerate audio devices");
    if (input_index < -1 || output_index < -1 ||
        (input_index >= 0 && unsigned(input_index) >= recording_count) ||
        (output_index >= 0 && unsigned(output_index) >= playback_count))
        throw std::runtime_error("Audio device index out of range");
    auto config = ma_device_config_init(capture ? ma_device_type_duplex : ma_device_type_playback);
    config.playback.format = ma_format_f32;
    config.playback.channels = 2;
    if (output_index >= 0)
        config.playback.pDeviceID = &playback[output_index].id;
    if (capture) {
        config.capture.format = ma_format_f32;
        config.capture.channels = 2;
        if (input_index >= 0)
            config.capture.pDeviceID = &recording[input_index].id;
    }
    config.sampleRate = 48000;
    config.periodSizeInFrames = 256;
    config.dataCallback = &Impl::audio_callback;
    config.pUserData = &s;
    if (ma_device_init(&s.context, &config, &s.device) != MA_SUCCESS)
        throw std::runtime_error("Cannot initialize audio device");
    if (ma_device_start(&s.device) != MA_SUCCESS) {
        ma_device_uninit(&s.device);
        throw std::runtime_error("Cannot start audio device");
    }
    s.started = true;
}
void NativeHost::midi_input(unsigned index) {
#ifdef _WIN32
    if (index >= midiInGetNumDevs())
        throw std::runtime_error("Invalid MIDI input index");
    auto input = std::make_unique<Impl::Input>();
    MIDIINCAPSA caps{};
    midiInGetDevCapsA(index, &caps, sizeof(caps));
    if (midiInOpen(&input->handle, index, reinterpret_cast<DWORD_PTR>(&Impl::midi_callback),
                   reinterpret_cast<DWORD_PTR>(input.get()), CALLBACK_FUNCTION) != MMSYSERR_NOERROR)
        throw std::runtime_error("Cannot open MIDI input");
    try {
        auto result = impl_->request("device.register", {{"deviceKey", "winmm-in-" + std::to_string(index)},
                                                         {"direction", "input"},
                                                         {"name", caps.szPname}});
        input->node = result.at("nodeId");
        if (midiInStart(input->handle) != MMSYSERR_NOERROR)
            throw std::runtime_error("Cannot start MIDI input");
    } catch (...) {
        midiInClose(input->handle);
        throw;
    }
    impl_->inputs.push_back(std::move(input));
#else
    (void)index;
    throw std::runtime_error("Physical MIDI adapter is currently implemented for Windows only");
#endif
}
void NativeHost::midi_output(unsigned index) {
#ifdef _WIN32
    if (index >= midiOutGetNumDevs())
        throw std::runtime_error("Invalid MIDI output index");
    HMIDIOUT handle{};
    if (midiOutOpen(&handle, index, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR)
        throw std::runtime_error("Cannot open MIDI output");
    MIDIOUTCAPSA caps{};
    midiOutGetDevCapsA(index, &caps, sizeof(caps));
    try {
        auto result = impl_->request("device.register", {{"deviceKey", "winmm-out-" + std::to_string(index)},
                                                         {"direction", "output"},
                                                         {"name", caps.szPname}});
        impl_->outputs.push_back({handle, result.at("nodeId")});
    } catch (...) {
        midiOutClose(handle);
        throw;
    }
#else
    (void)index;
    throw std::runtime_error("Physical MIDI adapter is currently implemented for Windows only");
#endif
}
void NativeHost::service() {
    auto& s = *impl_;
#ifdef _WIN32
    for (auto& output : s.outputs) {
        const auto& nodes = s.engine.document().nodes;
        bool available = nodes.contains(output.node) &&
                         nodes.at(output.node).data.value("available", false) &&
                         nodes.at(output.node).data.value("owner", std::string()) == "native-hardware";
        if (output.available && !available)
            midiOutReset(output.handle);
        output.available = available;
    }
    for (auto& input : s.inputs) {
        if (input->overflow.exchange(false))
            s.engine.renderer()->panic();
        Json events = Json::array();
        uint32_t message;
        while (events.size() < 128 && input->messages.pop(message))
            events.push_back({{"data", message}});
        const auto& nodes = s.engine.document().nodes;
        if (!events.empty() && nodes.contains(input->node) &&
            nodes.at(input->node).data.value("available", false) &&
            nodes.at(input->node).data.value("owner", std::string()) == "native-hardware") {
            try {
                s.request("midi.send", {{"nodeId", input->node},
                                        {"sequence", std::to_string(++input->sequence)},
                                        {"events", events}});
            } catch (const std::exception& error) {
                s.engine.renderer()->panic();
                std::cerr << "MIDI input: " << error.what() << '\n';
            }
        }
    }
#endif
    s.engine.service();
    Json message;
    while (s.engine.poll("native-hardware", message))
        s.deliver(message);
}
Json NativeHost::devices() {
    Json result = {{"audio", Json::array()}, {"midiInputs", Json::array()}, {"midiOutputs", Json::array()}};
    ma_context context{};
    if (ma_context_init(nullptr, 0, nullptr, &context) == MA_SUCCESS) {
        ma_device_info* playback;
        ma_device_info* capture;
        ma_uint32 countP, countC;
        if (ma_context_get_devices(&context, &playback, &countP, &capture, &countC) == MA_SUCCESS) {
            for (ma_uint32 i = 0; i < countP; ++i)
                result["audio"].push_back({{"direction", "output"},
                                           {"index", i},
                                           {"name", playback[i].name},
                                           {"default", playback[i].isDefault != 0}});
            for (ma_uint32 i = 0; i < countC; ++i)
                result["audio"].push_back({{"direction", "input"},
                                           {"index", i},
                                           {"name", capture[i].name},
                                           {"default", capture[i].isDefault != 0}});
        }
        ma_context_uninit(&context);
    }
#ifdef _WIN32
    for (UINT i = 0; i < midiInGetNumDevs(); ++i) {
        MIDIINCAPSA caps{};
        midiInGetDevCapsA(i, &caps, sizeof(caps));
        result["midiInputs"].push_back({{"index", i}, {"name", caps.szPname}});
    }
    for (UINT i = 0; i < midiOutGetNumDevs(); ++i) {
        MIDIOUTCAPSA caps{};
        midiOutGetDevCapsA(i, &caps, sizeof(caps));
        result["midiOutputs"].push_back({{"index", i}, {"name", caps.szPname}});
    }
#endif
    return result;
}
