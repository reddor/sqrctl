#include "osc.hpp"
#include <bit>
#include <iostream>
#include <random>

using namespace sqrctl;
using Bytes = std::vector<uint8_t>;
namespace {
void check(bool condition) {
    if (!condition)
        throw std::runtime_error("OSC test failed");
}
void u32(Bytes& bytes, uint32_t value) {
    for (int shift = 24; shift >= 0; shift -= 8)
        bytes.push_back(uint8_t(value >> shift));
}
void string(Bytes& bytes, const std::string& value) {
    bytes.insert(bytes.end(), value.begin(), value.end());
    bytes.push_back(0);
    while (bytes.size() % 4)
        bytes.push_back(0);
}
Bytes message(const std::string& address, const std::string& tags = ",", const Bytes& args = {}) {
    Bytes bytes;
    string(bytes, address);
    string(bytes, tags);
    bytes.insert(bytes.end(), args.begin(), args.end());
    return bytes;
}
Bytes numeric(const std::string& address, float value) {
    Bytes args;
    u32(args, std::bit_cast<uint32_t>(value));
    return message(address, ",f", args);
}
Bytes bundle(const std::vector<Bytes>& messages, uint64_t time = 1) {
    Bytes bytes;
    string(bytes, "#bundle");
    u32(bytes, uint32_t(time >> 32));
    u32(bytes, uint32_t(time));
    for (const auto& child : messages) {
        u32(bytes, uint32_t(child.size()));
        bytes.insert(bytes.end(), child.begin(), child.end());
    }
    return bytes;
}
void rejected(const Bytes& bytes, bool live = true) {
    bool failed = false;
    try {
        osc::decode(bytes, live);
    } catch (const Error&) {
        failed = true;
    }
    check(failed);
}
Json call(Engine& engine, const std::string& method, const Json& params = Json::object(), bool ok = true) {
    static unsigned id = 0;
    const auto request = std::to_string(++id);
    engine.submit(
        "osc-test",
        {{"v", 1}, {"kind", "request"}, {"requestId", request}, {"method", method}, {"params", params}});
    Json reply;
    while (engine.poll("osc-test", reply))
        if (reply.value("requestId", "") == request) {
            if (reply.at("ok") != ok)
                throw std::runtime_error("Unexpected " + method + " response: " + reply.dump());
            return reply.value("result", Json());
        }
    throw std::runtime_error("Missing engine response");
}
void dispatch(Engine& engine, const Bytes& bytes) {
    for (const auto& request : osc::decode(bytes, true))
        call(engine, request.method, request.params);
}
void run() {
    const auto tempo = numeric("/sqrctl/tempo", 135.5f);
    auto requests = osc::decode(tempo, false);
    check(requests.size() == 1 && requests[0].method == "transaction");
    check(requests[0].params["operations"][0]["values"] == Json::array({135.5}));
    check(requests[0].params["operations"][0]["nodeId"] == "master");

    Bytes args;
    string(args, "node/with/slashes");
    string(args, "frequency");
    u32(args, uint32_t(-5));
    u32(args, std::bit_cast<uint32_t>(220.25f));
    const auto bits = std::bit_cast<uint64_t>(440.5);
    u32(args, uint32_t(bits >> 32));
    u32(args, uint32_t(bits));
    requests = osc::decode(message("/sqrctl/parameter", ",ssifd", args), false);
    const auto op = requests[0].params["operations"][0];
    check(op["nodeId"] == "node/with/slashes" && op["values"] == Json::array({-5, 220.25, 440.5}));
    requests = osc::decode(message("/sqrctl/param/master/bpm", ",i", {0, 0, 0, 140}), false);
    check(requests[0].params["operations"][0]["portId"] == "bpm");
    check(osc::decode(message("/sqrctl/transport/play", ",F"), false).empty());
    check(osc::decode(numeric("/sqrctl/transport/stop", 0), false).empty());
    check(osc::decode(message("/sqrctl/transport/play", ",T"), true)[0].method == "transport");
    rejected(message("/sqrctl/transport/play"), false);
    rejected(numeric("/sqrctl/transport/seek", -1));
    rejected(message("/sqrctl/transport/seek"));
    rejected(message("/sqrctl/transport/unknown"));

    requests = osc::decode(bundle({tempo, bundle({tempo}), message("/sqrctl/transport/play"), tempo}), true);
    check(requests.size() == 3 && requests[0].params["operations"].size() == 2);
    check(requests[1].method == "transport" && requests[2].method == "transaction");
    check(osc::decode(bundle({}), false).empty());
    rejected(bundle({tempo}, 0));
    rejected(bundle({tempo}, uint64_t(4000000000) << 32));
    auto nested = tempo;
    for (unsigned i = 0; i < 9; ++i)
        nested = bundle({nested});
    rejected(nested);
    nested = bundle({});
    for (unsigned i = 0; i < 8; ++i)
        nested = bundle({nested});
    rejected(nested);
    rejected(bundle(std::vector<Bytes>(65, tempo)));
    check(osc::decode(bundle(std::vector<Bytes>(64, tempo)), false)[0].params["operations"].size() == 64);
    rejected(bundle({tempo, message("/unknown")}));
    rejected(bundle({tempo, message("/sqrctl/transport/play")}), false);

    for (size_t i = 0; i < tempo.size(); ++i)
        rejected(Bytes(tempo.begin(), tempo.begin() + i));
    auto malformed = tempo;
    malformed.push_back(0);
    rejected(malformed);
    malformed = tempo;
    malformed.insert(malformed.end(), 4, 0);
    rejected(malformed);
    malformed = tempo;
    malformed[14] = 1; // Nonzero address padding.
    rejected(malformed);
    rejected(Bytes(osc::max_packet_bytes + 4, 0));
    rejected(message("/sqrctl/*", ",f", {0, 0, 0, 0}));
    rejected(message("/sqrctl/param/node\n/value", ",T"));
    rejected(message("/sqrctl/tempo", ",b", {0, 0, 0, 0}));
    rejected(message("/sqrctl/tempo", "f", {0, 0, 0, 0}));
    rejected(message("/sqrctl/tempo"));
    rejected(message("/sqrctl/param//bpm", ",T"));
    rejected(message("/sqrctl/param/master/bpm/extra", ",T"));
    rejected(message("/sqrctl/parameter", ",iii", Bytes(12, 0)));
    rejected(numeric("/sqrctl/tempo", std::numeric_limits<float>::infinity()));
    rejected(numeric("/sqrctl/tempo", std::numeric_limits<float>::quiet_NaN()));
    rejected(message("/sqrctl/tempo", ",d", {0x7f, 0xef, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff}));
    rejected(message("/sqrctl/param/master/bpm", "," + std::string(33, 'T')));
    auto broken_bundle = bundle({tempo});
    broken_bundle[16] = 0x7f;
    rejected(broken_bundle);

    for (const auto* text : {"-1", "65536", "9000x", "", "+1", " 1"}) {
        bool failed = false;
        try {
            osc::parse_port(text);
        } catch (const Error&) {
            failed = true;
        }
        check(failed);
    }
    check(osc::parse_port("0") == 0 && osc::parse_port("65535") == 65535);

    Engine engine;
    dispatch(engine, tempo);
    check(engine.document().nodes.at("master").parameters.at("bpm") == Json::array({135.5}));
    const auto before = engine.document().json();
    requests =
        osc::decode(bundle({numeric("/sqrctl/tempo", 140), numeric("/sqrctl/param/missing/value", 1)}), true);
    call(engine, requests[0].method, requests[0].params, false);
    check(engine.document().json() == before); // One transaction rolls back the entire parameter bundle.
    dispatch(engine, message("/sqrctl/transport/play"));
    float left[32]{}, right[32]{};
    float* output[] = {left, right};
    engine.renderer()->process(nullptr, 0, output, 2, 32);
    check(call(engine, "status").at("playing") == true);
    dispatch(engine, message("/sqrctl/transport/stop"));
    engine.renderer()->process(nullptr, 0, output, 2, 32);
    check(call(engine, "status").at("playing") == false);
    dispatch(engine, numeric("/sqrctl/transport/seek", 8));
    dispatch(engine, message("/sqrctl/transport/panic"));

    // Deterministic hostile wire input must always terminate safely.
    std::mt19937 random(42);
    for (unsigned i = 0; i < 5000; ++i) {
        Bytes bytes(random() % 512);
        for (auto& byte : bytes)
            byte = uint8_t(random());
        try {
            osc::decode(bytes, true);
        } catch (const Error&) {
        }
    }
}
} // namespace
int main(int argc, char** argv) {
    try {
        if (argc == 3 && std::string(argv[1]) == "--output-fixture") {
            Engine engine;
            engine.attach_osc_output(osc::make_output_host());
            const auto port = osc::parse_port(argv[2]);
            Json data = {{"host", "127.0.0.1"}, {"port", port}, {"address", "/fixture"}, {"enabled", true}};
            call(engine, "transaction",
                 {{"operations", Json::array({{{"op", "node.create"},
                                               {"id", "send"},
                                               {"type", "osc.output"},
                                               {"data", data},
                                               {"parameters", {{"value", {1.25, -2.5}}}}}})}});
            std::string line;
            while (std::getline(std::cin, line)) {
                const auto command = Json::parse(line);
                if (command.contains("render")) {
                    const auto count = command.at("render").get<uint32_t>();
                    engine.renderer()->process(nullptr, 0, nullptr, 0, count);
                }
                if (command.contains("operations"))
                    call(engine, "transaction", {{"operations", command["operations"]}});
                if (command.contains("data")) {
                    data.update(command["data"]);
                    call(engine, "transaction",
                         {{"operations",
                           Json::array({{{"op", "node.data"}, {"id", "send"}, {"data", data}}})}});
                }
                if (command.contains("value"))
                    call(engine, "transaction",
                         {{"operations", Json::array({{{"op", "parameter.set"},
                                                       {"nodeId", "send"},
                                                       {"portId", "value"},
                                                       {"values", command["value"]}}})}});
                if (command.contains("trigger"))
                    call(engine, "transaction",
                         {{"operations", Json::array({{{"op", "parameter.set"},
                                                       {"nodeId", "send"},
                                                       {"portId", "trigger"},
                                                       {"values", {command["trigger"]}}}})}});
                if (command.value("delete", false))
                    call(engine, "transaction",
                         {{"operations", Json::array({{{"op", "node.delete"}, {"id", "send"}}})}});
                if (command.value("service", true))
                    engine.service();
                std::cout << call(engine, "osc.output.status").dump() << std::endl;
            }
            return 0;
        }
        run();
        std::cout << "OSC decoding, validation, transactions and native transport passed\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
