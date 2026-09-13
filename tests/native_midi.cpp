#include "native_midi.hpp"
#include <iostream>
using namespace sqrctl;
#define CHECK(x)                                                                                             \
    do {                                                                                                     \
        if (!(x))                                                                                            \
            throw std::runtime_error(#x);                                                                    \
    } while (false)
struct PortState {
    std::deque<uint32_t> input;
    std::vector<uint32_t> output;
    int silenced{}, closed{};
    bool lost{};
};
struct TestPort : MidiPort {
    std::shared_ptr<PortState> state;
    explicit TestPort(std::shared_ptr<PortState> s) : state(std::move(s)) {}
    ~TestPort() override {
        state->closed++;
    }
    bool read(uint32_t& data) override {
        if (state->input.empty())
            return false;
        data = state->input.front();
        state->input.pop_front();
        return true;
    }
    bool overflow() override {
        return std::exchange(state->lost, false);
    }
    void send(uint32_t data) override {
        state->output.push_back(data);
    }
    void silence() override {
        state->silenced++;
    }
};
struct TestBackend : MidiBackend {
    std::map<std::string, std::shared_ptr<PortState>> ports;
    bool fail{};
    Json devices() override {
        return Json::array({{{"id", "in"}, {"name", "Test input"}, {"direction", "input"}},
                            {{"id", "out"}, {"name", "Test output"}, {"direction", "output"}},
                            {{"id", "other"}, {"name", "Other input"}, {"direction", "input"}}});
    }
    std::unique_ptr<MidiPort> open(const std::string& id, const std::string&) override {
        if (fail)
            throw std::runtime_error("Device unavailable");
        ports[id] = std::make_shared<PortState>();
        return std::make_unique<TestPort>(ports[id]);
    }
};
int main() {
    try {
        Engine engine;
        unsigned serial = 0, accepted = 0;
        auto request = [&](const std::string& session, const std::string& method, const Json& params) {
            const auto id = "test-" + std::to_string(++serial);
            engine.submit(
                session,
                {{"v", 1}, {"kind", "request"}, {"requestId", id}, {"method", method}, {"params", params}});
            Json response;
            while (engine.poll(session, response))
                if (response.value("requestId", std::string()) == id) {
                    if (!response.at("ok"))
                        throw Error(response.at("error").at("code"), response.at("error").at("message"));
                    if (method == "midi.send")
                        accepted += response.at("result").at("accepted").get<unsigned>();
                    return response.at("result");
                }
            throw std::runtime_error("No response");
        };
        request(
            "page", "transaction",
            {{"operations", Json::array({{{"op", "node.create"}, {"id", "keys"}, {"type", "midi.input"}},
                                         {{"op", "node.create"}, {"id", "keys2"}, {"type", "midi.input"}},
                                         {{"op", "node.create"}, {"id", "out"}, {"type", "midi.output"}}})}});
        auto backend = std::make_unique<TestBackend>();
        auto* fake = backend.get();
        NativeMidi midi(std::move(backend), request, [](const auto&, const auto&) {});
        Json binding = {
            {"nodeId", "keys"}, {"deviceKey", "in"}, {"direction", "input"}, {"provider", "native"}};
        midi.bind("page", binding);
        auto input = fake->ports.at("in");
        input->input.push_back(0x643c90);
        midi.service();
        CHECK(accepted == 1);
        bool denied = false;
        try {
            midi.bind("second", binding);
        } catch (const Error& e) {
            denied = e.code == "ownership";
        }
        CHECK(denied && input->closed == 0);
        fake->fail = true;
        auto replacement = binding;
        replacement["deviceKey"] = "other";
        try {
            midi.bind("page", replacement);
        } catch (...) {
        }
        CHECK(input->closed == 0);
        fake->fail = false;
        binding["takeOver"] = true;
        midi.bind("second", binding);
        CHECK(input->silenced == 1);
        midi.disconnect("page");
        CHECK(input->closed == 0);
        input->input.push_back(0x003c80);
        midi.service();
        CHECK(accepted == 2);
        auto duplicate = binding;
        duplicate["nodeId"] = "keys2";
        denied = false;
        try {
            midi.bind("second", duplicate);
        } catch (const Error& e) {
            denied = e.code == "device_busy";
        }
        CHECK(denied);
        midi.bind("second", {{"nodeId", "out"}, {"deviceKey", "out"}, {"direction", "output"}});
        auto output = fake->ports.at("out");
        midi.deliver("page", {{"event", "midi.output"}, {"nodeId", "out"}, {"data", 0x643c90}});
        CHECK(output->output.empty());
        midi.deliver("second", {{"event", "midi.output"}, {"nodeId", "out"}, {"data", 0x643c90}});
        CHECK(output->output.size() == 1);
        midi.deliver("second", {{"event", "midi.panic"}});
        CHECK(output->silenced == 1);
        request("second", "device.unregister", {{"nodeId", "out"}});
        midi.reconcile(engine.document().json());
        CHECK(output->closed == 1);
        input->lost = true;
        midi.service();
        CHECK(input->closed == 1);
        CHECK(!midi.active());
        CHECK(!engine.document().nodes.at("keys").data.at("available").get<bool>());
        binding["takeOver"] = false;
        midi.bind("second", binding);
        input = fake->ports.at("in");
        auto doc = engine.document().json();
        request("second", "document.load", {{"document", doc}});
        midi.reconcile(engine.document().json());
        CHECK(input->closed == 1);
        CHECK(!midi.active());
        std::cout << "Native MIDI: input/output, takeover, failed replacement, duplicate device, panic, "
                     "overflow and document reload passed\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
