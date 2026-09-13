#include "native_midi.hpp"
#ifdef SQRCTL_HAS_RTMIDI
#include "RtMidi.h"
#endif

namespace sqrctl {
#ifdef SQRCTL_HAS_RTMIDI
namespace {
struct Port final : MidiPort {
    SpscQueue<uint32_t, 1024> messages;
    std::atomic<bool> lost{};
    std::unique_ptr<RtMidiIn> input;
    std::unique_ptr<RtMidiOut> output;
    ~Port() override {
        input.reset();
        try {
            silence();
        } catch (...) {
        }
    }
    static void receive(double, std::vector<unsigned char>* bytes, void* user) {
        if (bytes->empty() || bytes->size() > 3 || (*bytes)[0] < 0x80 || (*bytes)[0] == 0xf0 ||
            (*bytes)[0] == 0xf7)
            return;
        uint32_t packed = 0;
        for (unsigned i = 0; i < bytes->size(); ++i) {
            if (i && (*bytes)[i] > 127)
                return;
            packed |= uint32_t((*bytes)[i]) << (i * 8);
        }
        auto& self = *static_cast<Port*>(user);
        if (!self.messages.push(packed))
            self.lost = true;
    }
    bool read(uint32_t& data) override {
        return messages.pop(data);
    }
    bool overflow() override {
        return lost.exchange(false);
    }
    void send(uint32_t data) override {
        if (!output)
            return;
        unsigned char bytes[] = {static_cast<unsigned char>(data),
                                 static_cast<unsigned char>((data >> 8) & 127),
                                 static_cast<unsigned char>((data >> 16) & 127)};
        auto status = bytes[0];
        size_t length = status >= 0xf8 || status == 0xf6                              ? 1
                        : status == 0xf2                                              ? 3
                        : status == 0xf1 || status == 0xf3 || (status & 0xe0) == 0xc0 ? 2
                                                                                      : 3;
        output->sendMessage(bytes, length);
    }
    void silence() override {
        if (output)
            for (uint32_t c = 0; c < 16; ++c) {
                send(0xb0 | c | (64 << 8));
                send(0xb0 | c | (120 << 8));
            }
    }
};
struct Backend final : MidiBackend {
    std::unique_ptr<RtMidiIn> inputs;
    std::unique_ptr<RtMidiOut> outputs;
    void init() {
        if (!inputs)
            inputs = std::make_unique<RtMidiIn>(RtMidi::UNSPECIFIED, "SQRCTL device discovery");
        if (!outputs)
            outputs = std::make_unique<RtMidiOut>(RtMidi::UNSPECIFIED, "SQRCTL device discovery");
    }
    static std::string key(const std::string& direction, const std::string& name, unsigned occurrence) {
        return "native:" + direction + ":" + std::to_string(stable_key(name)) + ":" +
               std::to_string(occurrence);
    }
    Json devices() override {
        init();
        Json result = Json::array();
        for (auto direction : {std::string("input"), std::string("output")}) {
            RtMidi& api =
                direction == "input" ? static_cast<RtMidi&>(*inputs) : static_cast<RtMidi&>(*outputs);
            std::map<std::string, unsigned> occurrences;
            for (unsigned i = 0; i < api.getPortCount(); ++i) {
                const auto name = api.getPortName(i);
                result.push_back({{"id", key(direction, name, occurrences[name]++)},
                                  {"name", name},
                                  {"direction", direction},
                                  {"provider", "native"}});
            }
        }
        return result;
    }
    std::unique_ptr<MidiPort> open(const std::string& id, const std::string& direction) override {
        auto port = std::make_unique<Port>();
        if (direction == "input")
            port->input = std::make_unique<RtMidiIn>(RtMidi::UNSPECIFIED, "SQRCTL MIDI input");
        else
            port->output = std::make_unique<RtMidiOut>(RtMidi::UNSPECIFIED, "SQRCTL MIDI output");
        RtMidi& api = port->input ? static_cast<RtMidi&>(*port->input) : static_cast<RtMidi&>(*port->output);
        std::map<std::string, unsigned> occurrences;
        for (unsigned i = 0; i < api.getPortCount(); ++i) {
            const auto name = api.getPortName(i);
            if (key(direction, name, occurrences[name]++) != id)
                continue;
            if (port->input) {
                port->input->ignoreTypes(true, false, false);
                port->input->setCallback(&Port::receive, port.get());
            }
            api.openPort(i, "SQRCTL");
            if (!api.isPortOpen())
                throw Error("device_busy", "Cannot open native MIDI device");
            return port;
        }
        throw Error("invalid_device", "Native MIDI device disappeared while opening it");
    }
};
} // namespace
bool native_midi_compiled() {
    return true;
}
std::unique_ptr<MidiBackend> make_midi_backend() {
    return std::make_unique<Backend>();
}
#else
bool native_midi_compiled() {
    return false;
}
std::unique_ptr<MidiBackend> make_midi_backend() {
    return {};
}
#endif
} // namespace sqrctl
